import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { EngineName, GenerateRequest, Job, JobStatus } from "./contract.ts";

type JobRow = {
  id: string;
  status: JobStatus;
  progress: number;
  engine: EngineName;
  glb_path: string | null;
  error: string | null;
  created_at: string;
  updated_at: string;
};

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");
const now = () => new Date().toISOString();

const toJob = (row: JobRow): Job => ({
  jobId: row.id,
  status: row.status,
  progress: row.progress,
  engine: row.engine,
  glbPath: row.glb_path,
  error: row.error,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

/** Consent records, jobs, photos and generated models. Everything lives under one private folder. */
export class Store {
  readonly #db: DatabaseSync;
  readonly #filesDir: string;

  constructor(dataDir: string) {
    this.#filesDir = path.join(dataDir, "files");
    mkdirSync(this.#filesDir, { recursive: true });
    this.#db = new DatabaseSync(path.join(dataDir, "app.db"));
    // secure_delete overwrites deleted rows with zeros instead of only unlinking them.
    this.#db.exec(`
      PRAGMA secure_delete = ON;
      CREATE TABLE IF NOT EXISTS consents (
        token_hash TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        policy_version TEXT NOT NULL,
        client_timestamp TEXT NOT NULL,
        received_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        revoked_at TEXT
      );
      CREATE TABLE IF NOT EXISTS jobs (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        status TEXT NOT NULL,
        progress INTEGER NOT NULL,
        engine TEXT NOT NULL,
        image_name TEXT NOT NULL,
        image_mime TEXT NOT NULL,
        image_size INTEGER NOT NULL,
        glb_path TEXT,
        error TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS jobs_user ON jobs (user_id);
    `);
    // The queue lives in memory, so jobs from an earlier process can never finish.
    this.#db
      .prepare("UPDATE jobs SET status = 'failed', error = ?, updated_at = ? WHERE status IN ('queued', 'processing')")
      .run("The server restarted before this job finished. Please try again.", now());
  }

  close() {
    this.#db.close();
  }

  // ---------- Consent ----------

  recordConsent(input: { userId?: string; policyVersion: string; timestamp: string; ttlMinutes: number }) {
    const consentToken = `cst_${randomBytes(32).toString("base64url")}`;
    const userId = input.userId ?? `usr_${randomUUID()}`;
    const expiresAt = new Date(Date.now() + input.ttlMinutes * 60_000).toISOString();
    this.#db
      .prepare(
        `INSERT INTO consents (token_hash, user_id, policy_version, client_timestamp, received_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(hashToken(consentToken), userId, input.policyVersion, input.timestamp, now(), expiresAt);
    return { consentToken, userId, expiresAt };
  }

  /** Returns the consenting user, or null when the token is unknown, expired, revoked or for an old policy. */
  userForToken(token: string, policyVersion: string): string | null {
    const row = this.#db
      .prepare(
        `SELECT user_id FROM consents
         WHERE token_hash = ? AND policy_version = ? AND revoked_at IS NULL AND expires_at > ?`,
      )
      .get(hashToken(token), policyVersion, now()) as { user_id: string } | undefined;
    return row?.user_id ?? null;
  }

  // ---------- Jobs ----------

  createJob(userId: string, engine: EngineName, image: GenerateRequest["image"], bytes: Buffer | null) {
    const id = `job_${randomUUID()}`;
    if (bytes) writeFileSync(this.#photoFile(id), bytes);
    this.#db
      .prepare(
        `INSERT INTO jobs (id, user_id, status, progress, engine, image_name, image_mime, image_size, created_at, updated_at)
         VALUES (?, ?, 'queued', 0, ?, ?, ?, ?, ?, ?)`,
      )
      .run(id, userId, engine, image.fileName, image.mimeType, image.sizeBytes, now(), now());
    return id;
  }

  getJob(id: string): Job | null {
    const row = this.#db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined;
    return row ? toJob(row) : null;
  }

  /** Does nothing if the job was deleted in the meantime. */
  updateJob(id: string, change: { status: JobStatus; progress: number; glbPath?: string; error?: string }) {
    this.#db
      .prepare("UPDATE jobs SET status = ?, progress = ?, glb_path = ?, error = ?, updated_at = ? WHERE id = ?")
      .run(change.status, change.progress, change.glbPath ?? null, change.error ?? null, now(), id);
  }

  // ---------- Private files ----------

  #photoFile = (jobId: string) => path.join(this.#filesDir, `${jobId}.photo`);
  modelFile = (jobId: string) => path.join(this.#filesDir, `${jobId}.glb`);

  readPhoto(jobId: string): Promise<Buffer> {
    return readFile(this.#photoFile(jobId));
  }

  saveModel(jobId: string, glb: Buffer) {
    return writeFile(this.modelFile(jobId), glb);
  }

  // ---------- Privacy ----------

  jobIdsForUser(userId: string): string[] {
    return (this.#db.prepare("SELECT id FROM jobs WHERE user_id = ?").all(userId) as { id: string }[]).map((row) => row.id);
  }

  revokeConsents(userId: string): number {
    return Number(
      this.#db.prepare("UPDATE consents SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL").run(now(), userId).changes,
    );
  }

  /** Deletes files before rows, so a failed file deletion can be retried. */
  async deleteJobs(jobIds: string[]) {
    let photos = 0;
    let generatedModels = 0;
    for (const id of jobIds) {
      if (await removeIfPresent(this.#photoFile(id))) photos++;
      if (await removeIfPresent(this.modelFile(id))) generatedModels++;
      this.#db.prepare("DELETE FROM jobs WHERE id = ?").run(id);
    }
    return { photos, jobs: jobIds.length, generatedModels };
  }
}

async function removeIfPresent(file: string): Promise<boolean> {
  const present = await stat(file).then(
    () => true,
    () => false,
  );
  await rm(file, { force: true });
  return present;
}
