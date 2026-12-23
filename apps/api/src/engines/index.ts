import type { Config } from "../config.ts";
import { MockLocalEngineAdapter } from "./mock.ts";
import { Trellis2CloudAdapter } from "./trellis2.ts";
import type { EngineAdapter } from "./types.ts";

export function createEngine(config: Config): EngineAdapter {
  switch (config.ENGINE_PROVIDER) {
    case "mock":
      return new MockLocalEngineAdapter({ modelsDir: config.MODELS_DIR, durationMs: config.MOCK_JOB_DURATION_MS });
    case "trellis2":
      return new Trellis2CloudAdapter({
        endpointUrl: config.TRELLIS2_ENDPOINT_URL,
        apiKey: config.TRELLIS2_API_KEY,
        timeoutMs: config.TRELLIS2_TIMEOUT_MS,
      });
  }
}
