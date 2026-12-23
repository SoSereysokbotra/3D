# B2B 3D Avatar & Virtual Try-On Platform

Consent → photo → 3D avatar → outfit try-on, in the browser. Runs locally at $0 with a mock engine: no AI model is installed.

- [docs/PROJECT_PLAN.md](docs/PROJECT_PLAN.md): architecture, roadmap, risks
- [public/models/README.md](public/models/README.md): adding avatars and garments
- [pipelines/trellis2-lora/README.md](pipelines/trellis2-lora/README.md): connecting the real model

## Start

Needs Node.js 22.18 or newer. The commands are the same in PowerShell and WSL2, but run `npm install` separately in each: the two cannot share `node_modules`.

```
npm install
npm run dev
```

Open http://localhost:3100. The API runs at http://localhost:4100.

Settings are optional. To change any, copy `.env.example` to `.env` and restart.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Both apps. `dev:api` and `dev:web` start one. |
| `npm run verify` | Type-checks, tests, lint, smoke test and production build, in parallel |
| `npm run smoke` | End-to-end API check against a temporary private server |
| `npm run samples` | Recreates missing placeholder models |
| `docker compose up --build` | Both apps in containers. Stop `npm run dev` first, because the ports are the same. |

Local photos and the database are in `apps/api/data` (git-ignored).

**Do not expose the API to the internet yet.** It has no login, and the consent text is a placeholder awaiting legal review.
