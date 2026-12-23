import type { EngineName } from "../contract.ts";

export type EngineInput = {
  jobId: string;
  /** Null only when `requiresPhoto` is false and the client sent metadata alone. */
  photo: { mimeType: "image/jpeg" | "image/png"; bytes: Buffer } | null;
};

export type EngineContext = {
  /** Aborted when the user deletes their data or the server stops. */
  signal: AbortSignal;
  /** 0 to 100 */
  onProgress: (percent: number) => void;
};

/** Either a file already served from public/models, or a new private model. */
export type EngineResult = { kind: "catalog"; glbPath: string } | { kind: "generated"; glb: Buffer };

export interface EngineAdapter {
  readonly name: EngineName;
  readonly requiresPhoto: boolean;
  /** Null when ready, otherwise what the operator has to fix. */
  configurationProblem(): string | null;
  generate(input: EngineInput, context: EngineContext): Promise<EngineResult>;
}

/** An engine failure whose message is safe to show to the user. */
export class EngineError extends Error {}
