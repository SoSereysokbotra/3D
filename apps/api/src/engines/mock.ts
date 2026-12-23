import { setTimeout as sleep } from "node:timers/promises";
import { loadCatalog } from "../catalog.ts";
import { EngineError, type EngineAdapter, type EngineContext, type EngineInput, type EngineResult } from "./types.ts";

const STEPS = 10;

/** Simulates a generation job and returns the first avatar in the catalog. Runs no AI. */
export class MockLocalEngineAdapter implements EngineAdapter {
  readonly name = "mock";
  readonly requiresPhoto = false;
  readonly #options: { modelsDir: string; durationMs: number };

  constructor(options: { modelsDir: string; durationMs: number }) {
    this.#options = options;
  }

  configurationProblem() {
    return null;
  }

  async generate(_input: EngineInput, { signal, onProgress }: EngineContext): Promise<EngineResult> {
    for (let step = 1; step <= STEPS; step++) {
      await sleep(this.#options.durationMs / STEPS, undefined, { signal });
      onProgress((step / STEPS) * 100);
    }
    const { avatars } = await loadCatalog(this.#options.modelsDir);
    // Without any file on disk, still return a path: the viewer shows its fallback figure.
    const sample = avatars.find((avatar) => avatar.available) ?? avatars[0];
    if (!sample) throw new EngineError("public/models/catalog.json lists no avatars.");
    return { kind: "catalog", glbPath: sample.glbPath };
  }
}
