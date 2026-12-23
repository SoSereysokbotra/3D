// The only module that talks to the API.
import type {
  Avatar,
  ConsentResponse,
  DeleteScanDataResponse,
  ErrorResponse,
  Garment,
  GenerateRequest,
  GenerateResponse,
  HealthResponse,
  Job,
} from "@contract";
import { CONSENT_POLICY } from "./consent-policy";

const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/$/, "");

/** Same limit as MAX_IMAGE_BYTES in the API contract. */
export const MAX_PHOTO_BYTES = 10 * 1024 * 1024;

const POLL_INTERVAL_MS = 700;
const MAX_FAILED_POLLS = 4;

export class ApiError extends Error {
  /** HTTP status, or 0 when the API could not be reached. */
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(method: string, path: string, options: { body?: object; signal?: AbortSignal } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(API_URL + path, {
      method,
      headers: options.body ? { "content-type": "application/json" } : undefined,
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new ApiError(0, `Could not reach the API at ${API_URL}. Check that it is running.`);
  }
  const payload: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message = (payload as ErrorResponse | null)?.error?.message;
    throw new ApiError(response.status, message ?? `The API answered with HTTP ${response.status}.`);
  }
  return payload as T;
}

export const assetUrl = (path: string) => API_URL + path;

export const getHealth = (signal?: AbortSignal) => request<HealthResponse>("GET", "/health", { signal });
export const getAvatars = (signal?: AbortSignal) => request<Avatar[]>("GET", "/api/avatars", { signal });
export const getGarments = (signal?: AbortSignal) => request<Garment[]>("GET", "/api/garments", { signal });

/** Call only after the user ticked the consent box. */
export const giveConsent = (userId: string | null, signal?: AbortSignal) =>
  request<ConsentResponse>("POST", "/api/consent", {
    signal,
    body: {
      consentGranted: true,
      timestamp: new Date().toISOString(),
      policyVersion: CONSENT_POLICY.version,
      ...(userId && { userId }),
    },
  });

export async function startGeneration(consentToken: string, photo: File, signal?: AbortSignal): Promise<GenerateResponse> {
  const body: GenerateRequest = {
    consentToken,
    image: {
      fileName: photo.name,
      mimeType: photo.type as GenerateRequest["image"]["mimeType"],
      sizeBytes: photo.size,
      dataBase64: await toBase64(photo),
    },
  };
  return request("POST", "/api/avatars/generate", { body, signal });
}

/** Polls until the job completes. Rejects when it fails or the API stays unreachable. */
export async function waitForJob(jobId: string, onUpdate: (job: Job) => void, signal: AbortSignal): Promise<Job> {
  let failedPolls = 0;
  for (;;) {
    try {
      const job = await request<Job>("GET", `/api/avatars/jobs/${jobId}`, { signal });
      failedPolls = 0;
      onUpdate(job);
      if (job.status === "completed") return job;
      if (job.status === "failed") throw new ApiError(200, job.error ?? "Avatar generation failed.");
    } catch (error) {
      const temporary = error instanceof ApiError && (error.status === 0 || error.status >= 500);
      if (!temporary || ++failedPolls >= MAX_FAILED_POLLS) throw error;
    }
    await delay(POLL_INTERVAL_MS, signal);
  }
}

export const deleteScanData = (userId: string) =>
  request<DeleteScanDataResponse>("DELETE", `/api/users/${userId}/scan-data`);

function delay(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, ms);
    if (signal.aborted) abort();
    else signal.addEventListener("abort", abort, { once: true });
  });
}

function toBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(new Error("The photo could not be read."));
    reader.readAsDataURL(file);
  });
}
