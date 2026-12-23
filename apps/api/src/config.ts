import path from "node:path";
import { z } from "zod";
import { engineNameSchema } from "./contract.ts";

export const repoRoot = path.resolve(import.meta.dirname, "../../..");

const positiveInt = z.coerce.number().int().positive();

const envSchema = z.object({
  API_HOST: z.string().default("127.0.0.1"),
  API_PORT: z.coerce.number().int().min(0).max(65535).default(4100),
  WEB_ORIGIN: z
    .string()
    .default("http://localhost:3100,http://127.0.0.1:3100")
    .transform((value) => value.split(",").map((origin) => origin.trim()).filter(Boolean)),
  DATA_DIR: z.string().default(path.join(repoRoot, "apps/api/data")),
  MODELS_DIR: z.string().default(path.join(repoRoot, "public/models")),
  CONSENT_POLICY_VERSION: z.string().default("2026-12-draft"),
  CONSENT_TOKEN_TTL_MINUTES: positiveInt.default(30),
  ENGINE_PROVIDER: engineNameSchema.default("mock"),
  MOCK_JOB_DURATION_MS: positiveInt.default(6000),
  TRELLIS2_ENDPOINT_URL: z.url({ protocol: /^https?$/ }).optional(),
  TRELLIS2_API_KEY: z.string().optional(),
  // Node's fetch gives up on response headers after 300 s, so stay below that.
  TRELLIS2_TIMEOUT_MS: positiveInt.max(290_000).default(240_000),
});

export type Config = z.infer<typeof envSchema>;

export function loadConfig(env: Record<string, string | undefined>): Config {
  // A blank line such as "TRELLIS2_API_KEY=" in .env means "not set".
  const present = Object.fromEntries(Object.entries(env).filter(([, value]) => value !== undefined && value.trim() !== ""));
  const result = envSchema.safeParse(present);
  if (!result.success) throw new Error(`Invalid environment configuration:\n${z.prettifyError(result.error)}`);
  return result.data;
}
