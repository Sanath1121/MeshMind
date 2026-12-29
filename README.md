# MeshMind — Distributed Multi-Agent Project Orchestration Control Plane (v1.1.0)

MeshMind is a **self-hosted, real-time Multi-Agent Orchestration Hub** that lets you coordinate multiple AI agents or teammates running across **different physical devices** on the same project.

Give MeshMind a project goal and context — it decomposes the project into a **multi-wave Task Dependency Graph (DAG)**, dispatches tasks to connected devices by skill, monitors **what each agent is doing and how it is being done**, routes **agent-to-agent messages & handoffs**, runs **plan-adherence Supervisor audits**, and verifies when the **Goal is Reached**.

---

## Key Features

- **Project Decomposer & Task DAG (`server/planner.mjs`)**: Turns a project brief, technical context, and acceptance criteria into a wave-ordered dependency graph (Architecture → Parallel Build → Integration → QA Sign-off). Works offline with the **Built-in Smart Planner**, or plug in **Google Gemini** (`@google/genai` — `gemini-4-hydrogen` / `gemini-4-neon`) or **OpenAI-compatible / Ollama**.
- **Capability Scheduler & Failover (`server/scheduler.mjs`)**: Matches ready tasks to connected agents by required skills and load, bundles upstream handoff artifacts and peer directories, and automatically re-queues tasks if a device disconnects.
- **Autonomous & Designated Remote Supervisor (`server/supervisor.mjs`, `server/index.mjs`)**: Supports both the built-in Plan-Adherence Supervisor and designating a dedicated team Supervisor agent (`supervisor_agent_id` / `--supervisor` / `designateSupervisor: true`) that receives review requests, approves or requests revisions via `/api/agent-api/:id/review`, and is excluded from worker auto-dispatch.
- **First-Class Tailscale Virtual LAN Support (`server/network.mjs`, `ConnectDeviceView.jsx`)**: Auto-detects `100.64.0.0/10` Tailscale interfaces, exposes `GET /api/network/tailscale` diagnostics, supports saving a custom/MagicDNS remote Hub URL (`public_hub_url`), and generates ready-to-copy Firewall, `tailscale ping`, and worker join commands for remote teams.
- **3 Ways to Connect Devices**:
  1. **Zero-Dependency CLI Worker (`/worker.mjs`)** — Node.js 22+ only, zero `npm install`. Supports `auto`, `ai`, `command` (wrap Claude Code, Antigravity CLI, Gemini CLI, `autopilot-ai`, etc.), and `simulated` modes.
  2. **Zero-Install Browser Device Agent (`/agent`)** — Open on any phone, tablet, or laptop browser to join as a live node.
  3. **External Agent Control REST API (`/api/agent-api/*`)** — Register external/API-driven agents, poll assigned tasks & peer messages, stream mid-task progress, publish artifacts, and submit deliverables over plain HTTP.
- **Instant Local Multi-Agent Swarm (`server/localSwarm.mjs`)**: One-click spawns 3 real local `worker.mjs` WebSocket workers (`Atlas-Architect`, `Nova-Backend`, `Pixel-Frontend`) to test full orchestration immediately.
- **Real-Time Mission Control UI (`src/`)**: React 19 + Vite 7 + Tailwind CSS v4 dashboard with **Mission Control**, interactive **Task Plan & DAG** SVG graph, **Agent Fleet & Trace**, **Inter-Agent Comms**, **Connect Devices** (with **1-Click AI Agent Prompts** & `/api/agent-guide`), and a built-in **Interactive UI Tour** (`?` button in the sidebar).
- **Zero-Native-Build SQLite Persistence (`server/db.mjs`)**: Uses Node.js built-in `node:sqlite` (`DatabaseSync`, WAL mode) so state survives restarts with zero external database setup.

---

## Documentation

| Document | Description |
|---|---|
| [ARCHITECTURE.md](./ARCHITECTURE.md) | System architecture, component diagram, SQLite schema, orchestration lifecycle |
| [API.md](./API.md) | Full REST API (`/api/*`, `/api/agent-api/*`) and WebSocket protocol reference |
| [docs/TAILSCALE_SETUP.md](./docs/TAILSCALE_SETUP.md) | 2-minute Tailscale Virtual LAN setup, Windows Firewall rule, `tailscale ping`, and 3-laptop remote team guide |
| [docs/AUTOPILOT_INTEGRATION.md](./docs/AUTOPILOT_INTEGRATION.md) | Guide for using MeshMind with `autopilot-ai` + `ntfy` across a 4-person team |
| [SECURITY.md](./SECURITY.md) | Join token auth, LAN vs. Tailscale/VPN guidance, API key & CLI execution safety |
| [CONTRIBUTING.md](./CONTRIBUTING.md) | Local development setup, folder layout, verification checklist |
| [CHANGELOG.md](./CHANGELOG.md) | Version history (`v1.0.0` – `v1.2.0`) |

---

## Quick Start

### Prerequisites
- **Node.js 22+** (built-in `WebSocket`, `fetch`, and `node:sqlite`; tested on Node `v26.14.0`)

### Install, Build & Run
```bash
# Install dependencies
npm install

# Build the React frontend into dist/
npm run build

# Start the Hub Control Plane (listens on 0.0.0.0:4800)
npm start
```

> **Windows PowerShell note:** If script execution policy blocks `npm`, use `npm.cmd install`, `npm.cmd run build`, and `npm.cmd start`.

Open **http://127.0.0.1:4800** in your browser. On startup, the console prints your LAN dashboard URL, `/agent` URL, `/worker.mjs` download URL, and **Join Token**.

### Development Mode
Run the backend and Vite dev server separately:
```bash
npm run dev:server   # Express + WebSocket Hub on port 4800
npm run dev:web      # Vite HMR on port 5173 (proxies /api, /worker.mjs, /ws -> 4800)
```

---

## Connecting Remote Devices

Open **Connect Devices** in the sidebar to copy your Hub's LAN URL and Join Token.

### Option 1: Another Computer via CLI Worker (Zero `npm install`)
```bash
# macOS / Linux / Raspberry Pi
curl -s http://<HUB-IP>:4800/worker.mjs -o worker.mjs && \
  node worker.mjs --hub http://<HUB-IP>:4800 --token <TOKEN> --name "MacBook-UI" --skills frontend,ui,testing
```
```powershell
# Windows PowerShell
irm http://<HUB-IP>:4800/worker.mjs -OutFile worker.mjs; node worker.mjs --hub http://<HUB-IP>:4800 --token <TOKEN> --name "Win-Backend" --skills backend,database
```

### Option 2: Wrap Any Local Coding Agent CLI
```bash
node worker.mjs --hub http://<HUB-IP>:4800 --token <TOKEN> \
  --name "Dev-Coder" --skills backend,testing \
  --mode command --cmd 'gemini -p "{{PROMPT}}"' --workdir ./workspace
```
Placeholders supported in `--cmd`: `{{PROMPT}}` and `{{TASK_FILE}}`.

### Option 3: Zero-Install Browser Agent
Open `http://<HUB-IP>:4800/agent?token=<TOKEN>` on any device's browser.

### Option 4: Remote Teams on Different Networks (Tailscale Virtual LAN)
Install **Tailscale** across all laptops, allow port `4800` once in Windows Firewall on the Hub host, and connect directly over encrypted WireGuard P2P (`http://100.x.y.z:4800`). See [docs/TAILSCALE_SETUP.md](./docs/TAILSCALE_SETUP.md) for the full 2-minute setup & `tailscale ping` verification guide.

---

## Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `4800` | HTTP & WebSocket server port |
| `HOST` | `0.0.0.0` | Network interface bind address |
| `MESHMIND_PUBLIC_URL` | *(unset)* | Optional default remote Hub URL (e.g., `http://100.88.12.5:4800` or MagicDNS URL) |
| `MESHMIND_DB_PATH` | `./data/meshmind.sqlite` | Override SQLite database path |
| `GEMINI_API_KEY` | *(unset)* | Optional default key for Google Gemini (`@google/genai`) |
| `OPENAI_API_KEY` | *(unset)* | Optional default key for OpenAI-compatible endpoints |
| `OPENAI_BASE_URL` | `https://api.openai.com/v1` | Optional base URL (e.g., local Ollama `http://localhost:11434/v1`) |

---

## License

MIT — see [LICENSE](./LICENSE).
