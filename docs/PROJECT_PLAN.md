# Project Plan: B2B 3D Virtual Avatar & Try-On Platform

Status: Phase 0 (this plan) and Phase 1 (infrastructure). No AI model is installed or called in Phase 1.

## 1. Overview and goal

Retail and fashion clients embed a browser experience where a shopper:

1. gives explicit consent,
2. takes or uploads a photo,
3. receives a 3D avatar,
4. tries garments on it in a 360° viewer.

Phase 1 delivers that whole flow running locally at $0, with a mock engine standing in for the AI model. Phase 2 swaps in the real model by changing environment variables.

**Phase 1 is done when** a developer can clone the repo, run two commands, complete consent → photo → job → avatar → outfit switch in a browser, and pass `npm run verify`.

**Not in Phase 1:** user accounts, tenant API keys, billing, cloud deployment, real inference, automatic rigging, cloth simulation.

## 2. Architecture

```mermaid
flowchart TB
  subgraph L1["Layer 1: Frontend (apps/web)"]
    UI["Next.js studio UI"]
    VIEW["Three.js / R3F viewer"]
    SCAN["Consent-first scan modal"]
  end
  subgraph L2["Layer 2: Backend API (apps/api, Fastify + TypeScript)"]
    ROUTES["REST routes + schema validation"]
    GATE["Consent gate"]
    QUEUE["Job runner"]
    DB[("SQLite + private files<br/>apps/api/data")]
    CAT["Catalog<br/>public/models/catalog.json"]
  end
  subgraph L3["Layer 3: Generation engine (EngineAdapter)"]
    MOCK["MockLocalEngineAdapter<br/>now"]
    TREL["Trellis2CloudAdapter<br/>Phase 2"]
  end
  subgraph L4["Layer 4: Rigging & animation (Phase 3)"]
    RIG["Embedded .glb rigs, Mixamo by hand,<br/>or an automated rigger"]
  end
  GPU["Linux GPU server, 24 GB+ VRAM<br/>microsoft/TRELLIS.2-4B"]

  UI --> ROUTES
  SCAN --> GATE
  VIEW -->|".glb files"| ROUTES
  ROUTES --> CAT
  GATE --> QUEUE
  QUEUE --> DB
  QUEUE --> MOCK
  QUEUE -.->|"ENGINE_PROVIDER=trellis2"| TREL
  TREL -.->|"HTTPS"| GPU
  GPU -.-> RIG
```

### Generation flow

```mermaid
sequenceDiagram
  participant B as Browser
  participant A as API
  participant E as Engine adapter
  B->>A: POST /api/consent (consentGranted, timestamp, policyVersion)
  A-->>B: consentToken, userId
  B->>A: POST /api/avatars/generate (consentToken, image)
  Note over A: 403 unless the token is valid, unexpired and not revoked
  A-->>B: 202 jobId, status queued
  A->>E: generate(image)
  loop until completed or failed
    B->>A: GET /api/avatars/jobs/:jobId
    A-->>B: status, progress
  end
  A-->>B: completed, glbPath
  B->>A: DELETE /api/users/:id/scan-data
  Note over A: cancels running jobs, deletes photos,<br/>jobs and generated models, revokes tokens
```

### Decisions

| Decision | Choice | Reason |
|---|---|---|
| Backend language | TypeScript on Fastify | One toolchain, and the web app type-checks against the API's own contract file. Python stays on the GPU server, where the model needs it. |
| Storage | SQLite through Node's built-in `node:sqlite` | Consent records survive restarts, with no database to install. |
| Queue | In-process runner, job state in SQLite | Enough for one API instance. Move to Redis or similar before running several. |
| Model files | Served by the API from `public/models/` | One folder to drop files into. The API can report which files exist. |
| Generated avatars | Served per job, never listed in `GET /api/avatars` | They derive from someone's body. The list endpoint returns only curated samples. |
| User IDs | Random, issued by the API at consent | There is no login yet, so IDs must not be guessable. |
| Ports | Web 3100, API 4100 | 3000 and 4000 are often taken by other projects. |

## 3. What is built now and what is deferred

| Area | Built in Phase 1 | Deferred until GPU testing |
|---|---|---|
| Engine | Adapter interface, `MockLocalEngineAdapter`, `Trellis2CloudAdapter` HTTP client and contract | A server hosting `microsoft/TRELLIS.2-4B` |
| Fine-tuning | Checklist in `pipelines/trellis2-lora/README.md` | Running `preprocess.py` and `finetune.py` from `suvadityamuk/trellis2-finetuning` |
| Dataset | Asset rules in `public/models/README.md` | 100–200 licensed A-pose human `.glb` files |
| Avatars and garments | Procedural placeholder `.glb` files, catalog, viewer | Real garment assets, fitted to real bodies |
| Rigging | `rigType` field in the catalog | Skeletons, skinning, animation |

**Nothing heavy runs on the dev laptop** (RTX 3050, 4 GB VRAM): no weights, PyTorch, CUDA images or model repos. TRELLIS.2 documents a 24 GB minimum and is tested only on Linux.

**How the real engine plugs in:** set `ENGINE_PROVIDER=trellis2`, `TRELLIS2_ENDPOINT_URL` and `TRELLIS2_API_KEY`, then restart the API. The frontend and routes do not change.

## 4. Repository structure

```
.
├── apps/
│   ├── api/                      Backend (Fastify, TypeScript)
│   │   ├── src/
│   │   │   ├── contract.ts       Request/response schemas, shared with the web app as types
│   │   │   ├── config.ts         Environment parsing
│   │   │   ├── app.ts            Routes
│   │   │   ├── index.ts          Entry point
│   │   │   ├── store.ts          SQLite and private files
│   │   │   ├── catalog.ts        Reads public/models/catalog.json
│   │   │   ├── jobs.ts           Job runner
│   │   │   └── engines/          types.ts, mock.ts, trellis2.ts, index.ts
│   │   ├── test/
│   │   └── data/                 Local database and photos (git-ignored)
│   └── web/                      Frontend (Next.js App Router, Tailwind, R3F)
│       └── src/
│           ├── app/
│           ├── components/
│           └── lib/              api.ts (the only API client), outfit.ts, consent-policy.ts and hooks
├── pipelines/trellis2-lora/      GPU install, serving contract, fine-tuning checklist
├── public/models/                catalog.json, avatars/, garments/
├── scripts/                      make-sample-models.mjs, smoke.mjs
├── docs/PROJECT_PLAN.md
├── docker-compose.yml
└── .env.example
```

## 5. Roadmap and test checklists

### Phase 1: infrastructure (now)

- [x] `GET /health` returns 200 with `engine: "mock"`
- [x] `POST /api/avatars/generate` returns 403 with a missing, invalid, expired or revoked token
- [x] The same call with a valid token returns a job that goes `queued` → `processing` → `completed`
- [x] `DELETE /api/users/:id/scan-data` removes photos, jobs and generated models, and cancels running jobs
- [x] `ENGINE_PROVIDER=trellis2` without an endpoint fails with a clear configuration message
- [x] The viewer shows a usable fallback when `.glb` files are missing
- [x] Type-check, lint and production build pass

### Phase 2: real model on a cloud GPU

Prerequisites: Linux, NVIDIA GPU with 24 GB+ VRAM, CUDA Toolkit 12.4, Hugging Face account with DINOv3 access.

- [ ] Install TRELLIS.2 and run its bundled example
- [ ] Wrap it in an HTTPS endpoint that meets the contract in `pipelines/trellis2-lora/README.md`
- [ ] Run `scripts/smoke.mjs` against the API with `--engine trellis2` and a test photo
- [ ] Record latency, GPU cost per avatar, file size and failure rate over at least 20 consented photos
- [ ] **Go/no-go:** is likeness and body shape good enough to dress? (see risk 1)

### Phase 3: scale

- [ ] LoRA fine-tuning on the A-pose dataset, compared with the base model on held-out subjects
- [ ] Automated rigging
- [ ] Tenant authentication, rate limits, audit log, photo retention limits
- [ ] Shared queue and object storage, so the API can run as several instances
- [ ] Live pilots with B2B clients

## 6. Risks to settle early

1. **An image-to-3D mesh is not a dressable body.** TRELLIS.2 reconstructs what the photo shows, normally one mesh with the person's current clothes included, and it has to invent the unseen back. Garments laid over that will intersect. Phase 2 must test this before money goes into fine-tuning. The main alternative is fitting a parametric body model and using generation for the head and texture. Check body-model licences first, because some prohibit commercial use.
2. **No skeleton.** The TRELLIS.2 documentation describes meshes with materials and does not mention rigging. Layer 4 is separate work.
3. **Mixamo is a manual web tool** as far as this plan assumes: no supported API to automate. Use it for samples and choose a scriptable rigger for Phase 3.
4. **LoRA trains geometry only.** The fine-tuning repo adapts the structure and shape stages. Textures, including faces, stay as the base model makes them.
5. **Licences.** TRELLIS.2 and the fine-tuning repo are MIT, but nvdiffrast, nvdiffrec and DINOv3 have their own terms. Get a legal review before commercial use.
6. **Biometric privacy law.** Body and face scans may be regulated (GDPR, Illinois BIPA and others). The Phase 1 consent text is a placeholder and needs a lawyer before real users see it.
7. **No authentication yet.** The API binds to localhost by default. Do not expose it publicly before Phase 3 authentication exists.

## Sources

- [microsoft/TRELLIS.2](https://github.com/microsoft/TRELLIS.2) and its [model card](https://huggingface.co/microsoft/TRELLIS.2-4B)
- [suvadityamuk/trellis2-finetuning](https://github.com/suvadityamuk/trellis2-finetuning)
