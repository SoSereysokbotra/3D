import assert from "node:assert/strict";
import { cpSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, test, type TestContext } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { buildApp } from "../src/app.ts";
import { loadConfig } from "../src/config.ts";
import type { Job } from "../src/contract.ts";
import type { EngineAdapter } from "../src/engines/types.ts";

const PNG = Buffer.from("89504e470d0a1a0a00000000", "hex");
const IMAGE = { fileName: "me.png", mimeType: "image/png", sizeBytes: PNG.length, dataBase64: PNG.toString("base64") };
const GLB = Buffer.from("glTF-test-model");

const dirs: string[] = [];
after(() => dirs.forEach((dir) => rmSync(dir, { recursive: true, force: true })));

function tempDir() {
  const dir = mkdtempSync(path.join(tmpdir(), "avatar-api-"));
  dirs.push(dir);
  return dir;
}

async function start(t: TestContext, env: Record<string, string> = {}, engine?: EngineAdapter) {
  const dataDir = env.DATA_DIR ?? tempDir();
  const app = await buildApp(loadConfig({ MOCK_JOB_DURATION_MS: "50", DATA_DIR: dataDir, ...env }), { engine });
  t.after(() => app.close());
  const call = async (method: "GET" | "POST" | "DELETE", url: string, payload?: object) => {
    const response = await app.inject({ method, url, payload });
    return { status: response.statusCode, body: response.json(), response };
  };
  const consent = async (extra: object = {}) =>
    (await call("POST", "/api/consent", {
      consentGranted: true,
      timestamp: new Date().toISOString(),
      policyVersion: "2026-12-draft",
      ...extra,
    })) as { status: number; body: { consentToken: string; userId: string; error?: { code: string } } };
  const finished = async (jobId: string): Promise<Job> => {
    for (let i = 0; i < 200; i++) {
      const { body } = await call("GET", `/api/avatars/jobs/${jobId}`);
      if (body.status === "completed" || body.status === "failed") return body;
      await sleep(20);
    }
    throw new Error("job did not finish");
  };
  const files = () => readdirSync(path.join(dataDir, "files"));
  return { app, call, consent, finished, files, dataDir };
}

/** An engine that waits until told to finish, or until it is aborted. */
function manualEngine() {
  let finish = () => {};
  let started = () => {};
  const running = new Promise<void>((resolve) => (started = resolve));
  const engine: EngineAdapter = {
    name: "trellis2",
    requiresPhoto: true,
    configurationProblem: () => null,
    generate: (_input, { signal }) =>
      new Promise((resolve, reject) => {
        finish = () => resolve({ kind: "generated", glb: GLB });
        signal.addEventListener("abort", () => reject(signal.reason));
        started();
      }),
  };
  return { engine, running, finish: () => finish() };
}

test("health reports the mock engine", async (t) => {
  const { call } = await start(t);
  assert.deepEqual((await call("GET", "/health")).body, { status: "ok", engine: "mock", engineReady: true, engineMessage: null });
});

test("the catalog reports which files are missing", async (t) => {
  const modelsDir = tempDir();
  cpSync(path.resolve(import.meta.dirname, "../../../public/models/catalog.json"), path.join(modelsDir, "catalog.json"));
  const { call } = await start(t, { MODELS_DIR: modelsDir });
  const avatars = (await call("GET", "/api/avatars")).body;
  assert.equal(avatars[0].available, false);
  assert.match(avatars[0].glbPath, /^\/models\/avatars\/.+\.glb$/);
  assert.equal((await call("GET", "/api/garments")).body[0].thumbnailPath, null);
});

test("consent must be granted, current and for the live policy", async (t) => {
  const { consent } = await start(t);
  assert.equal((await consent()).status, 201);
  assert.equal((await consent({ consentGranted: false })).status, 400);
  assert.equal((await consent({ timestamp: "2020-01-01T00:00:00Z" })).body.error?.code, "invalid_timestamp");
  assert.equal((await consent({ policyVersion: "old" })).body.error?.code, "policy_version_mismatch");
});

test("generate returns 403 for every kind of unusable token", async (t) => {
  const { call, consent } = await start(t);
  const tryWith = async (body?: object) => (await call("POST", "/api/avatars/generate", body)).status;
  assert.equal(await tryWith(), 403);
  assert.equal(await tryWith({}), 403);
  assert.equal(await tryWith({ image: IMAGE }), 403);
  assert.equal(await tryWith({ consentToken: null, image: IMAGE }), 403);
  assert.equal(await tryWith({ consentToken: "cst_forged", image: IMAGE }), 403);

  const { consentToken } = (await consent()).body;
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() + 31 * 60_000 });
  assert.equal(await tryWith({ consentToken, image: IMAGE }), 403, "expired token");
  t.mock.timers.reset();
  assert.equal(await tryWith({ consentToken, image: IMAGE }), 202);
});

test("generate rejects images that are not what they claim", async (t) => {
  const { call, consent } = await start(t);
  const { consentToken } = (await consent()).body;
  const tryWith = async (image: object) =>
    (await call("POST", "/api/avatars/generate", { consentToken, image: { ...IMAGE, ...image } })).status;
  assert.equal(await tryWith({ mimeType: "image/gif" }), 400);
  assert.equal(await tryWith({ mimeType: "image/jpeg" }), 400);
  assert.equal(await tryWith({ sizeBytes: 1 }), 400);
  assert.equal(await tryWith({ sizeBytes: 11 * 1024 * 1024 }), 400);
});

test("a mock job completes with the sample avatar, from metadata alone too", async (t) => {
  const { call, consent, finished, files } = await start(t);
  const { consentToken } = (await consent()).body;
  const { dataBase64: _, ...metadataOnly } = IMAGE;
  const { status, body } = await call("POST", "/api/avatars/generate", { consentToken, image: metadataOnly });
  assert.equal(status, 202);
  assert.equal(body.status, "queued");
  const job = await finished(body.jobId);
  assert.equal(job.status, "completed");
  assert.equal(job.progress, 100);
  assert.match(job.glbPath!, /^\/models\/avatars\//);
  assert.deepEqual(files(), []);
});

test("deleting scan data removes files and jobs, and leaves other users alone", async (t) => {
  const { engine, running, finish } = manualEngine();
  const { app, call, consent, finished, files } = await start(t, {}, engine);
  const alice = (await consent()).body;
  const bob = (await consent()).body;
  const generate = async (consentToken: string) =>
    (await call("POST", "/api/avatars/generate", { consentToken, image: IMAGE })).body.jobId as string;

  const aliceJob = await generate(alice.consentToken);
  const bobJob = await generate(bob.consentToken);
  await running;
  finish();
  const model = (await finished(aliceJob)).glbPath!;
  assert.deepEqual((await app.inject(model)).rawPayload, GLB);
  assert.equal(files().length, 3);

  const { body } = await call("DELETE", `/api/users/${alice.userId}/scan-data`);
  assert.deepEqual(body, { userId: alice.userId, deleted: { photos: 1, jobs: 1, generatedModels: 1 }, consentsRevoked: 1 });
  assert.deepEqual(files(), [`${bobJob}.photo`]);
  assert.equal((await call("GET", model)).status, 404);
  assert.equal((await call("GET", `/api/avatars/jobs/${aliceJob}`)).status, 404);
  assert.equal((await call("GET", `/api/avatars/jobs/${bobJob}`)).status, 200);
  assert.equal((await call("POST", "/api/avatars/generate", { consentToken: alice.consentToken, image: IMAGE })).status, 403);
});

test("deleting scan data cancels a running job and leaves nothing behind", async (t) => {
  const { engine, running } = manualEngine();
  const { call, consent, files } = await start(t, {}, engine);
  const { consentToken, userId } = (await consent()).body;
  const { jobId } = (await call("POST", "/api/avatars/generate", { consentToken, image: IMAGE })).body;
  await running;
  assert.equal((await call("DELETE", `/api/users/${userId}/scan-data`)).body.deleted.jobs, 1);
  assert.deepEqual(files(), []);
  assert.equal((await call("GET", `/api/avatars/jobs/${jobId}`)).status, 404);
});

test("jobs interrupted by a restart are marked failed", async (t) => {
  const dataDir = tempDir();
  const { engine, running } = manualEngine();
  const first = await start(t, { DATA_DIR: dataDir }, engine);
  const { consentToken } = (await first.consent()).body;
  const generate = () => first.call("POST", "/api/avatars/generate", { consentToken, image: IMAGE });
  await generate();
  const waiting = (await generate()).body.jobId;
  await running;
  await first.app.close();
  const second = await start(t, { DATA_DIR: dataDir });
  const job = (await second.call("GET", `/api/avatars/jobs/${waiting}`)).body;
  assert.equal(job.status, "failed");
  assert.match(job.error, /restarted/);
});

test("trellis2 without configuration fails clearly and creates no job", async (t) => {
  const { call, consent, files } = await start(t, { ENGINE_PROVIDER: "trellis2", TRELLIS2_API_KEY: "" });
  const health = (await call("GET", "/health")).body;
  assert.equal(health.engine, "trellis2");
  assert.equal(health.engineReady, false);
  const { consentToken } = (await consent()).body;
  const { status, body } = await call("POST", "/api/avatars/generate", { consentToken, image: IMAGE });
  assert.equal(status, 503);
  assert.match(body.error.message, /TRELLIS2_ENDPOINT_URL and TRELLIS2_API_KEY/);
  assert.deepEqual(files(), []);
});

test("trellis2 follows its HTTP contract against a stand-in server", async (t) => {
  let received: { auth?: string; body?: any } = {};
  let respond = (body: any): [number, object] => [200, { jobId: body.jobId, status: "succeeded", glbBase64: GLB.toString("base64") }];
  const server = createServer(async (request: IncomingMessage, response: ServerResponse) => {
    const chunks: Buffer[] = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    received = { auth: request.headers.authorization, body };
    const [status, payload] = respond(body);
    response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(payload));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());

  const { app, call, consent, finished } = await start(t, {
    ENGINE_PROVIDER: "trellis2",
    TRELLIS2_ENDPOINT_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/generate`,
    TRELLIS2_API_KEY: "secret",
  });
  const { consentToken } = (await consent()).body;
  const generate = async (image: object = IMAGE) => call("POST", "/api/avatars/generate", { consentToken, image });

  const ok = await finished((await generate()).body.jobId);
  assert.equal(ok.status, "completed");
  assert.equal(received.auth, "Bearer secret");
  assert.deepEqual(received.body.image, { mimeType: "image/png", dataBase64: IMAGE.dataBase64 });
  assert.deepEqual((await app.inject(ok.glbPath!)).rawPayload, GLB);

  const { dataBase64: _, ...metadataOnly } = IMAGE;
  assert.equal((await generate(metadataOnly)).body.error.code, "image_data_required");

  respond = () => [500, {}];
  assert.match((await finished((await generate()).body.jobId)).error!, /HTTP 500/);
  respond = (body) => [200, { jobId: body.jobId, status: "succeeded", glbBase64: Buffer.from("not a model").toString("base64") }];
  assert.match((await finished((await generate()).body.jobId)).error!, /not a \.glb/);
});

test("invalid configuration stops the server from starting", () => {
  assert.throws(() => loadConfig({ ENGINE_PROVIDER: "gpt" }), /ENGINE_PROVIDER/);
  assert.throws(() => loadConfig({ TRELLIS2_TIMEOUT_MS: "999999" }), /TRELLIS2_TIMEOUT_MS/);
});
