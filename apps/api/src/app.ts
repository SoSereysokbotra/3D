import { createReadStream, mkdirSync } from "node:fs";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import Fastify, { type FastifyServerOptions } from "fastify";
import { z } from "zod";
import { loadCatalog, MODELS_URL_PREFIX } from "./catalog.ts";
import type { Config } from "./config.ts";
import {
  consentRequestSchema,
  generateRequestSchema,
  MAX_IMAGE_BYTES,
  userIdSchema,
  type ConsentResponse,
  type DeleteScanDataResponse,
  type ErrorResponse,
  type GenerateRequest,
  type GenerateResponse,
  type HealthResponse,
} from "./contract.ts";
import { createEngine } from "./engines/index.ts";
import type { EngineAdapter } from "./engines/types.ts";
import { generatedModelPath, JobRunner } from "./jobs.ts";
import { Store } from "./store.ts";

class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const result = schema.safeParse(value);
  if (!result.success) throw new ApiError(400, "invalid_request", z.prettifyError(result.error));
  return result.data;
}

const MAX_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;

const SIGNATURES = {
  "image/jpeg": Buffer.from([0xff, 0xd8, 0xff]),
  "image/png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
};

/** Decodes the photo and checks that it is what its metadata claims. */
function decodePhoto(image: GenerateRequest["image"]): Buffer | null {
  if (image.dataBase64 === undefined) return null;
  const bytes = Buffer.from(image.dataBase64, "base64");
  if (bytes.length !== image.sizeBytes) {
    throw new ApiError(400, "invalid_image", "image.sizeBytes does not match the uploaded data.");
  }
  const signature = SIGNATURES[image.mimeType];
  if (!bytes.subarray(0, signature.length).equals(signature)) {
    throw new ApiError(400, "invalid_image", `The file is not a valid ${image.mimeType} image.`);
  }
  return bytes;
}

export async function buildApp(
  config: Config,
  options: { logger?: FastifyServerOptions["logger"]; engine?: EngineAdapter } = {},
) {
  const app = Fastify({ logger: options.logger ?? false });
  const engine = options.engine ?? createEngine(config);
  const store = new Store(config.DATA_DIR);
  const jobs = new JobRunner(store, engine, app.log);
  app.addHook("onClose", async () => {
    await jobs.close();
    store.close();
  });

  await app.register(cors, { origin: config.WEB_ORIGIN, methods: ["GET", "POST", "DELETE"] });

  mkdirSync(config.MODELS_DIR, { recursive: true });
  await app.register(fastifyStatic, {
    root: config.MODELS_DIR,
    prefix: MODELS_URL_PREFIX,
    index: false,
    allowedPath: (file) => /\.(glb|png|jpg|webp|svg)$/.test(file),
  });

  app.setErrorHandler((error, request, reply) => {
    if (error instanceof ApiError) {
      return reply.status(error.status).send({ error: { code: error.code, message: error.message } } satisfies ErrorResponse);
    }
    // Fastify's own request errors: malformed JSON, body too large and so on.
    const { statusCode, code, message } = error as { statusCode?: number; code?: string; message: string };
    if (statusCode && statusCode >= 400 && statusCode < 500) {
      return reply.status(statusCode).send({ error: { code: code ?? "bad_request", message } } satisfies ErrorResponse);
    }
    request.log.error(error);
    return reply
      .status(500)
      .send({ error: { code: "internal_error", message: "Something went wrong on the server." } } satisfies ErrorResponse);
  });
  app.setNotFoundHandler((_request, reply) =>
    reply.status(404).send({ error: { code: "not_found", message: "Not found." } } satisfies ErrorResponse),
  );

  app.get("/health", (): HealthResponse => {
    const problem = engine.configurationProblem();
    return { status: "ok", engine: engine.name, engineReady: problem === null, engineMessage: problem };
  });

  app.get("/api/avatars", async () => (await loadCatalog(config.MODELS_DIR)).avatars);
  app.get("/api/garments", async () => (await loadCatalog(config.MODELS_DIR)).garments);

  app.post("/api/consent", async (request, reply) => {
    const body = parse(consentRequestSchema, request.body);
    if (body.policyVersion !== config.CONSENT_POLICY_VERSION) {
      throw new ApiError(409, "policy_version_mismatch", "The consent policy has changed. Reload the page and read it again.");
    }
    if (Math.abs(Date.now() - Date.parse(body.timestamp)) > MAX_CLOCK_SKEW_MS) {
      throw new ApiError(400, "invalid_timestamp", "timestamp must be the current time. Check the device clock.");
    }
    const consent = store.recordConsent({ ...body, ttlMinutes: config.CONSENT_TOKEN_TTL_MINUTES });
    return reply.status(201).send({ ...consent, policyVersion: body.policyVersion } satisfies ConsentResponse);
  });

  app.post(
    "/api/avatars/generate",
    // Base64 is a third larger than the photo; the rest is room for metadata.
    { bodyLimit: Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 16 * 1024 },
    async (request, reply) => {
      // Consent comes before anything else about the request is looked at.
      const token = (request.body as { consentToken?: unknown } | null | undefined)?.consentToken;
      const userId = typeof token === "string" ? store.userForToken(token, config.CONSENT_POLICY_VERSION) : null;
      if (!userId) throw new ApiError(403, "consent_required", "A valid consentToken is required. Give consent first.");

      const { image } = parse(generateRequestSchema, request.body);
      const problem = engine.configurationProblem();
      if (problem) throw new ApiError(503, "engine_not_configured", problem);
      const bytes = decodePhoto(image);
      if (engine.requiresPhoto && !bytes) {
        throw new ApiError(400, "image_data_required", "The active engine needs the photo itself in image.dataBase64.");
      }

      // No awaits between the consent check and enqueue: a data deletion cannot slip in between.
      const jobId = store.createJob(userId, engine.name, image, bytes);
      jobs.enqueue({ id: jobId, mimeType: image.mimeType, hasPhoto: bytes !== null });
      return reply.status(202).send({ jobId, status: "queued" } satisfies GenerateResponse);
    },
  );

  const findJob = (jobId: string) => {
    const job = store.getJob(jobId);
    if (!job) throw new ApiError(404, "job_not_found", "This job does not exist or was deleted.");
    return job;
  };

  app.get<{ Params: { jobId: string } }>("/api/avatars/jobs/:jobId", async (request, reply) => {
    reply.header("cache-control", "no-store");
    return findJob(request.params.jobId);
  });

  app.get<{ Params: { jobId: string } }>("/api/avatars/jobs/:jobId/model.glb", async (request, reply) => {
    const job = findJob(request.params.jobId);
    if (job.glbPath !== generatedModelPath(job.jobId)) {
      throw new ApiError(404, "model_not_found", "This job has no generated model.");
    }
    // no-store: a deleted avatar must not live on in browser or proxy caches.
    return reply.type("model/gltf-binary").header("cache-control", "no-store").send(createReadStream(store.modelFile(job.jobId)));
  });

  app.delete<{ Params: { id: string } }>("/api/users/:id/scan-data", async (request): Promise<DeleteScanDataResponse> => {
    const userId = parse(userIdSchema, request.params.id);
    // Revoke first, so no new job can start while the old ones are being removed.
    const consentsRevoked = store.revokeConsents(userId);
    const jobIds = store.jobIdsForUser(userId);
    await jobs.cancel(jobIds);
    return { userId, deleted: await store.deleteJobs(jobIds), consentsRevoked };
  });

  return app;
}
