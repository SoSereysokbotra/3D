import { z } from "zod";
import { EngineError, type EngineAdapter, type EngineContext, type EngineInput, type EngineResult } from "./types.ts";

// HTTP contract with the GPU server. pipelines/trellis2-lora/README.md documents
// the same contract for whoever builds that server: keep the two in step.

export type Trellis2Request = {
  jobId: string;
  image: { mimeType: "image/jpeg" | "image/png"; dataBase64: string };
  output: { format: "glb"; upAxis: "+Y"; units: "meters"; origin: "between-feet"; heightMeters: number };
};

const responseSchema = z.object({
  jobId: z.string(),
  status: z.literal("succeeded"),
  glbBase64: z.base64(),
});

const ASSUMED_HEIGHT_METERS = 1.75;

export class Trellis2CloudAdapter implements EngineAdapter {
  readonly name = "trellis2";
  readonly requiresPhoto = true;
  readonly #options: { endpointUrl?: string; apiKey?: string; timeoutMs: number };

  constructor(options: { endpointUrl?: string; apiKey?: string; timeoutMs: number }) {
    this.#options = options;
  }

  configurationProblem() {
    const missing = [
      !this.#options.endpointUrl && "TRELLIS2_ENDPOINT_URL",
      !this.#options.apiKey && "TRELLIS2_API_KEY",
    ].filter(Boolean);
    if (missing.length === 0) return null;
    return (
      `ENGINE_PROVIDER is "trellis2" but ${missing.join(" and ")} is not set. ` +
      `Deploy the model first (pipelines/trellis2-lora/README.md), or set ENGINE_PROVIDER=mock.`
    );
  }

  async generate(input: EngineInput, { signal, onProgress }: EngineContext): Promise<EngineResult> {
    const problem = this.configurationProblem();
    if (problem) throw new EngineError(problem);
    if (!input.photo) throw new EngineError("This engine needs the photo itself, not only its metadata.");

    const request: Trellis2Request = {
      jobId: input.jobId,
      image: { mimeType: input.photo.mimeType, dataBase64: input.photo.bytes.toString("base64") },
      output: {
        format: "glb",
        upAxis: "+Y",
        units: "meters",
        origin: "between-feet",
        heightMeters: ASSUMED_HEIGHT_METERS,
      },
    };

    onProgress(10);
    const timeout = AbortSignal.timeout(this.#options.timeoutMs);
    let body: unknown;
    try {
      const response = await fetch(this.#options.endpointUrl!, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${this.#options.apiKey}` },
        body: JSON.stringify(request),
        redirect: "error", // never forward a photo or the key to another host
        signal: AbortSignal.any([signal, timeout]),
      });
      if (!response.ok) throw new EngineError(`The generation server answered with HTTP ${response.status}.`);
      body = await response.json();
    } catch (error) {
      if (error instanceof EngineError || signal.aborted) throw error;
      if (timeout.aborted) throw new EngineError(`The generation server did not answer within ${this.#options.timeoutMs} ms.`);
      throw new EngineError("The generation server could not be reached, or did not return JSON.", { cause: error });
    }

    const parsed = responseSchema.safeParse(body);
    if (!parsed.success || parsed.data.jobId !== input.jobId) {
      throw new EngineError("The generation server's response does not match the contract.");
    }
    const glb = Buffer.from(parsed.data.glbBase64, "base64");
    if (glb.subarray(0, 4).toString("latin1") !== "glTF") {
      throw new EngineError("The generation server returned a file that is not a .glb model.");
    }
    return { kind: "generated", glb };
  }
}
