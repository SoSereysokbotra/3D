// End-to-end check over real HTTP.
//   npm run smoke                                      starts a private mock API, tests it, stops it
//   npm run smoke -- --url http://localhost:4100 \
//     --engine trellis2 --image photo.jpg --timeout 600    tests a running API
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { CONSENT_POLICY } from "../apps/web/src/lib/consent-policy.ts";

const { values: args } = parseArgs({
  options: {
    url: { type: "string" },
    engine: { type: "string", default: "mock" },
    image: { type: "string" },
    timeout: { type: "string", default: "30" },
  },
});

const TINY_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function photo() {
  const bytes = args.image ? readFileSync(args.image) : Buffer.from(TINY_PNG, "base64");
  return {
    fileName: args.image ? path.basename(args.image) : "smoke.png",
    mimeType: bytes[0] === 0xff ? "image/jpeg" : "image/png",
    sizeBytes: bytes.length,
    dataBase64: bytes.toString("base64"),
  };
}

let failures = 0;
function check(name, passed, detail = "") {
  if (!passed) failures++;
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${passed || detail === "" ? "" : `\n      got: ${JSON.stringify(detail)}`}`);
  return passed;
}

async function call(base, method, route, body) {
  const response = await fetch(base + route, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

async function run(base) {
  const health = await call(base, "GET", "/health");
  check(`GET /health returns 200 with engine "${args.engine}"`, health.status === 200 && health.body.engine === args.engine, health);
  if (!check("the engine is configured", health.body.engineReady === true, health.body.engineMessage)) return;

  const avatars = await call(base, "GET", "/api/avatars");
  const garments = await call(base, "GET", "/api/garments");
  check("GET /api/avatars lists avatars", avatars.status === 200 && avatars.body.length > 0, avatars);
  check("GET /api/garments lists garments", garments.status === 200 && garments.body.length > 0, garments);

  const image = photo();
  const noToken = await call(base, "POST", "/api/avatars/generate", { image });
  check("generate without consentToken returns 403", noToken.status === 403, noToken);
  const badToken = await call(base, "POST", "/api/avatars/generate", { consentToken: "cst_forged", image });
  check("generate with a forged consentToken returns 403", badToken.status === 403, badToken);

  const refused = await call(base, "POST", "/api/consent", {
    consentGranted: false,
    timestamp: new Date().toISOString(),
    policyVersion: CONSENT_POLICY.version,
  });
  check("consentGranted: false is rejected", refused.status === 400, refused);
  const consent = await call(base, "POST", "/api/consent", {
    consentGranted: true,
    timestamp: new Date().toISOString(),
    policyVersion: CONSENT_POLICY.version,
  });
  if (!check("consent to the web app's policy version returns a token", consent.status === 201 && !!consent.body.consentToken, consent)) return;
  const { consentToken, userId } = consent.body;

  const started = await call(base, "POST", "/api/avatars/generate", { consentToken, image });
  if (!check('generate with a valid token returns "queued"', started.status === 202 && started.body.status === "queued", started)) return;

  const jobRoute = `/api/avatars/jobs/${started.body.jobId}`;
  const seen = ["queued"];
  const deadline = Date.now() + Number(args.timeout) * 1000;
  let job;
  do {
    await sleep(100);
    job = (await call(base, "GET", jobRoute)).body;
    if (job.status !== seen.at(-1)) seen.push(job.status);
  } while ((job.status === "queued" || job.status === "processing") && Date.now() < deadline);
  check("job goes queued, processing, completed", seen.join() === "queued,processing,completed", { seen, error: job.error });

  if (job.glbPath) {
    const model = await fetch(base + job.glbPath);
    const magic = Buffer.from(await model.arrayBuffer()).subarray(0, 4).toString("latin1");
    check("the job's .glb downloads and is a glTF binary", model.status === 200 && magic === "glTF", { path: job.glbPath, status: model.status });
  }

  const deleted = await call(base, "DELETE", `/api/users/${userId}/scan-data`);
  check("DELETE scan-data removes the photo and job", deleted.status === 200 && deleted.body.deleted.photos === 1 && deleted.body.deleted.jobs === 1, deleted);
  check("the deleted job returns 404", (await call(base, "GET", jobRoute)).status === 404);
  const reused = await call(base, "POST", "/api/avatars/generate", { consentToken, image });
  check("the token no longer works after deletion", reused.status === 403, reused);
}

async function freePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function withPrivateApi(test) {
  const dataDir = mkdtempSync(path.join(tmpdir(), "avatar-smoke-"));
  const port = await freePort();
  const api = spawn(process.execPath, [path.resolve(import.meta.dirname, "../apps/api/src/index.ts")], {
    env: {
      ...process.env,
      API_HOST: "127.0.0.1",
      API_PORT: String(port),
      DATA_DIR: dataDir,
      ENGINE_PROVIDER: "mock",
      MOCK_JOB_DURATION_MS: "1500",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  for (const stream of [api.stdout, api.stderr]) stream.on("data", (chunk) => (log += chunk));
  const exited = new Promise((resolve) => api.once("exit", resolve));
  try {
    const base = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + 15_000;
    while (!(await fetch(`${base}/health`).then((r) => r.ok, () => false))) {
      if (api.exitCode !== null || Date.now() > deadline) throw new Error(`The API did not start:\n${log}`);
      await sleep(100);
    }
    await test(base);
  } finally {
    api.kill();
    await exited;
    rmSync(dataDir, { recursive: true, force: true });
  }
}

await (args.url ? run(args.url.replace(/\/$/, "")) : withPrivateApi(run));
console.log(failures ? `\n${failures} check(s) failed` : "\nAll checks passed");
process.exitCode = failures ? 1 : 0;
