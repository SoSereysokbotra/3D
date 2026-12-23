import { existsSync } from "node:fs";
import path from "node:path";
import { buildApp } from "./app.ts";
import { loadConfig, repoRoot } from "./config.ts";

const envFile = path.join(repoRoot, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile); // real environment variables win over the file

const config = loadConfig(process.env);
const app = await buildApp(config, { logger: { level: "info" } });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void app.close().then(() => process.exit(0)));
}
await app.listen({ host: config.API_HOST, port: config.API_PORT });
