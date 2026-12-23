import type { FastifyBaseLogger } from "fastify";
import type { GenerateRequest } from "./contract.ts";
import { EngineError, type EngineAdapter } from "./engines/types.ts";
import type { Store } from "./store.ts";

type MimeType = GenerateRequest["image"]["mimeType"];
type QueuedJob = { id: string; mimeType: MimeType; hasPhoto: boolean };

export const generatedModelPath = (jobId: string) => `/api/avatars/jobs/${jobId}/model.glb`;

/** Runs generation jobs one at a time, in order. One GPU handles one job at a time too. */
export class JobRunner {
  readonly #store: Store;
  readonly #engine: EngineAdapter;
  readonly #log: FastifyBaseLogger;
  #queue: QueuedJob[] = [];
  #current: { id: string; abort: AbortController; done: Promise<void> } | null = null;
  #closed = false;

  constructor(store: Store, engine: EngineAdapter, log: FastifyBaseLogger) {
    this.#store = store;
    this.#engine = engine;
    this.#log = log;
  }

  enqueue(job: QueuedJob) {
    this.#queue.push(job);
    // Start on a later tick, so the caller can answer "queued" first.
    setImmediate(() => this.#next());
  }

  /** Resolves once none of these jobs is running, so their files can be deleted safely. */
  async cancel(jobIds: string[]) {
    this.#queue = this.#queue.filter((job) => !jobIds.includes(job.id));
    if (this.#current && jobIds.includes(this.#current.id)) {
      this.#current.abort.abort();
      await this.#current.done;
    }
  }

  async close() {
    this.#closed = true;
    this.#queue = [];
    this.#current?.abort.abort();
    await this.#current?.done;
  }

  #next() {
    if (this.#closed || this.#current) return;
    const job = this.#queue.shift();
    if (!job) return;
    const abort = new AbortController();
    const done = this.#run(job, abort.signal).finally(() => {
      this.#current = null;
      this.#next();
    });
    this.#current = { id: job.id, abort, done };
  }

  async #run(job: QueuedJob, signal: AbortSignal) {
    let progress = 0;
    try {
      this.#store.updateJob(job.id, { status: "processing", progress });
      const photo = job.hasPhoto ? { mimeType: job.mimeType, bytes: await this.#store.readPhoto(job.id) } : null;
      const result = await this.#engine.generate(
        { jobId: job.id, photo },
        {
          signal,
          onProgress: (percent) => {
            // 100 is reserved for "completed".
            progress = Math.min(99, Math.round(percent));
            this.#store.updateJob(job.id, { status: "processing", progress });
          },
        },
      );
      signal.throwIfAborted();
      if (result.kind === "generated") await this.#store.saveModel(job.id, result.glb);
      const glbPath = result.kind === "generated" ? generatedModelPath(job.id) : result.glbPath;
      this.#store.updateJob(job.id, { status: "completed", progress: 100, glbPath });
    } catch (error) {
      if (!signal.aborted) this.#log.error({ err: error, jobId: job.id }, "generation job failed");
      const message = signal.aborted
        ? "The job was cancelled."
        : error instanceof EngineError
          ? error.message
          : "Avatar generation failed unexpectedly.";
      this.#store.updateJob(job.id, { status: "failed", progress, error: message });
    }
  }
}
