// The API contract. The web app imports the types from this file, so a change
// here that breaks the frontend fails its type-check.
import { z } from "zod";

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export const engineNameSchema = z.enum(["mock", "trellis2"]);
export type EngineName = z.infer<typeof engineNameSchema>;

// ---------- Catalog ----------

const catalogId = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "use lowercase letters, digits and hyphens");
const modelFile = (folder: "avatars" | "garments", extensions: string) =>
  z.string().regex(new RegExp(`^${folder}/[A-Za-z0-9_-]+\\.(${extensions})$`), `expected ${folder}/<name>.<${extensions}>`);

const avatarEntry = z.strictObject({
  id: catalogId,
  name: z.string().min(1),
  rigType: z.enum(["none", "mixamo", "embedded"]),
  file: modelFile("avatars", "glb"),
  metadata: z.strictObject({
    pose: z.enum(["a-pose", "t-pose"]),
    heightMeters: z.number().positive().max(3),
    source: z.string().min(1),
    license: z.string().min(1),
  }),
});

const garmentEntry = z.strictObject({
  id: catalogId,
  name: z.string().min(1),
  brand: z.string().min(1),
  category: z.enum(["top", "bottom", "outerwear", "full-body"]),
  file: modelFile("garments", "glb"),
  thumbnail: modelFile("garments", "png|jpg|webp|svg").optional(),
});

export const catalogSchema = z.strictObject({
  avatars: z.array(avatarEntry),
  garments: z.array(garmentEntry),
});

/** Paths are relative to the API origin. `available` is false until the file exists on disk. */
export type Avatar = Omit<z.infer<typeof avatarEntry>, "file"> & { glbPath: string; available: boolean };
export type Garment = Omit<z.infer<typeof garmentEntry>, "file" | "thumbnail"> & {
  glbPath: string;
  thumbnailPath: string | null;
  available: boolean;
};

// ---------- Consent ----------

export const userIdSchema = z.string().regex(/^usr_[0-9a-f-]{36}$/, "invalid user id");

export const consentRequestSchema = z.strictObject({
  consentGranted: z.literal(true, { error: "consent must be explicitly granted" }),
  timestamp: z.iso.datetime({ offset: true }),
  policyVersion: z.string().min(1),
  /** Send the id from an earlier consent to keep one person's scans together. */
  userId: userIdSchema.optional(),
});
export type ConsentRequest = z.infer<typeof consentRequestSchema>;
export type ConsentResponse = { consentToken: string; userId: string; policyVersion: string; expiresAt: string };

// ---------- Generation ----------

export const generateRequestSchema = z.strictObject({
  consentToken: z.string(),
  image: z.strictObject({
    fileName: z.string().min(1).max(255),
    mimeType: z.enum(["image/jpeg", "image/png"]),
    sizeBytes: z.number().int().positive().max(MAX_IMAGE_BYTES),
    /** The photo itself. The mock engine accepts metadata alone; real engines need this. */
    dataBase64: z.base64().optional(),
  }),
});
export type GenerateRequest = z.infer<typeof generateRequestSchema>;
export type GenerateResponse = { jobId: string; status: "queued" };

export type JobStatus = "queued" | "processing" | "completed" | "failed";
export type Job = {
  jobId: string;
  status: JobStatus;
  /** 0 to 100 */
  progress: number;
  engine: EngineName;
  /** Set once the job is completed. */
  glbPath: string | null;
  /** Set once the job has failed. */
  error: string | null;
  createdAt: string;
  updatedAt: string;
};

// ---------- Other responses ----------

export type HealthResponse = { status: "ok"; engine: EngineName; engineReady: boolean; engineMessage: string | null };
export type DeleteScanDataResponse = {
  userId: string;
  deleted: { photos: number; jobs: number; generatedModels: number };
  /** Consent receipts are kept as proof of consent, but can no longer be used. */
  consentsRevoked: number;
};
export type ErrorResponse = { error: { code: string; message: string } };
