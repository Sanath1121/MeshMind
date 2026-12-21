# MeshMind Architecture (v1.0.0)

MeshMind uses a **Hub-and-Spoke Distributed Control Plane** architecture so autonomous agents, local coding CLIs, browsers, and REST-controlled subagents on separate machines can collaborate on a single project in real time.

---

## High-Level System Diagram

```text
                                 ┌─────────────────────────────────────────┐
  Dashboard Browser(s)           │          MeshMind Hub Server            │
  React 19 + Tailwind v4 ◄─────► │     Express 5 + ws + node:sqlite        │
  (REST + /ws/dashboard)         │             Port 4800 (0.0.0.0)         │
                                 │                                         │
                                 │  • Planner     (server/planner.mjs)     │
                                 │  • Scheduler   (server/scheduler.mjs)   │
                                 │  • Supervisor  (server/supervisor.mjs)  │
                                 │  • LLM Router  (server/llm.mjs)         │
                                 │  • Local Swarm (server/localSwarm.mjs)  │
                                 │  • Network IP  (server/network.mjs)     │
                                 └──────▲───────────▲───────────▲──────────┘
                                        │           │           │
                 ┌──────────────────────┘           │           └──────────────────────┐
                 │ /ws/agent (WebSocket)            │ /ws/agent (WebSocket)            │ /api/agent-api/* (REST)
                 ▼                                  ▼                                  ▼
   ┌──────────────────────────┐      ┌──────────────────────────┐      ┌──────────────────────────────┐
   │  CLI Worker (worker.mjs) │      │ Browser Agent (/agent)   │      │ External API / Subagents     │
   │  Zero-dependency Node 22+│      │ Any phone/tablet/laptop  │      │ Single-agent API gateways,   │
   │  • auto / ai / command / │      │ interactive task runner  │      │ autopilot-ai notify bridges  │
   │    simulated modes       │      │ & peer comms panel       │      │ & custom HTTP orchestrators  │
   └──────────────────────────┘      └──────────────────────────┘      └──────────────────────────────┘
```

---

## Repository Structure

```text
meshmind/
├── server/
│   ├── db.mjs              # Built-in node:sqlite (WAL), schema, migrations, CRUD helpers
│   ├── index.mjs           # Express 5 + ws upgrade router, REST API, Agent API, watchdog
│   ├── llm.mjs             # Unified JSON schema generation (Gemini / OpenAI / Built-in)
│   ├── localSwarm.mjs      # Child-process manager for 3 local demo WebSocket workers
│   ├── network.mjs         # LAN IPv4 discovery (prioritizes 192.168.*, 10.*, 172.16-31.*)
│   ├── planner.mjs         # Project brief -> multi-wave Task DAG decomposition
│   ├── scheduler.mjs       # Capability/load matching, dependency unlock, failover dispatch
│   └── supervisor.mjs      # Plan-adherence auditing, revision loops, Goal Reached verifier
├── worker/
│   └── worker.mjs          # Standalone zero-dependency cross-device worker CLI
├── src/
│   ├── api.js              # Fetch wrapper, WS URL builders, formatters, status styles
│   ├── App.jsx             # Root router (/ vs /agent) & live /ws/dashboard state store
│   ├── index.css           # Tailwind CSS v4 styles
│   ├── main.jsx            # React 19 entry point
│   └── components/
│       ├── Sidebar.jsx            # Navigation, project list, Hub status footer
│       ├── MissionOverview.jsx    # KPI strip, live agent cards (what & how), goal checklist
│       ├── TaskPlanView.jsx       # Interactive SVG DAG, task inspector, manual overrides
│       ├── AgentsView.jsx         # Fleet telemetry, execution trace, direct messaging
│       ├── CommsView.jsx          # Inter-agent message bus, handoffs, operator composer
│       ├── ConnectDeviceView.jsx  # LAN info, token, CLI snippets, browser & swarm launcher
│       ├── BrowserAgentPage.jsx   # Zero-install /agent pairing & execution UI
│       ├── NewProjectModal.jsx    # Project intake & starter templates
│       └── SettingsModal.jsx      # AI provider, auto-dispatch, auto-review, stall timeout
├── docs/
│   └── AUTOPILOT_INTEGRATION.md   # Pairing MeshMind with autopilot-ai + ntfy
├── package.json
├── vite.config.js
└── index.html
```

---

## Core Orchestration Lifecycle

1. **Plan (`POST /api/projects`)**
   - `planner.mjs` decomposes the project brief into 5–7 wave-ordered tasks (`T1`, `T2`, ...) with `required_skills`, `depends_on_codes`, `expected_method`, and project `acceptance_criteria`.
   - Uses Gemini (`@google/genai` Interactions API) or an OpenAI-compatible endpoint if configured; falls back cleanly to the deterministic Built-in Smart Planner.
2. **Schedule & Dispatch (`scheduler.mjs`)**
   - Root tasks start in `ready`; dependent tasks wait in `pending`.
   - Idle connected agents (either WebSocket `/ws/agent` or REST `/api/agent-api/*`) are scored by skill match, generalist capability, tasks completed, and latency.
   - Assignments deliver upstream deliverable summaries, shared Blackboard artifacts, and the live peer directory.
3. **Execute & Communicate**
   - Agents stream live progress steps (`phase`, `summary`, `method`, `progress`) and hardware telemetry (`cpu`, `ram`, `latency`).
   - Direct messages, peer questions/answers, and broadcasts flow through the Hub message bus to both target agents and the live dashboard.
4. **Verify & Hand Off (`supervisor.mjs` / `POST /api/tasks/:id/review`)**
   - **Auto-Review mode (`auto_review: true`)**: Supervisor checks deliverable completeness and criteria alignment, either approving (`100%`) or requesting revisions (`revision_requested`) routed straight back to the owning agent.
   - **Code-Verified Gate (`auto_review: false`)**: Submissions pause in `in_review` so a human or external lead agent can run real builds/tests and approve or reject via `POST /api/tasks/:id/review`.
   - Approvals automatically publish a **handoff message** to downstream tasks, unlock newly satisfied dependencies, and trigger the next dispatch wave.
5. **Goal Evaluation**
   - Every task review, anomaly, or manual audit recomputes each acceptance criterion and the project **Plan Adherence Score (0–100%)**.
   - A project is marked **Goal Reached** (`completed`) only when every task is `approved` and all acceptance criteria are `met`.
6. **Failover & Watchdog**
   - If a WebSocket worker disconnects mid-task (or an API agent disconnects via `/api/agent-api/:id/disconnect`), its active task returns to `ready` and is automatically re-dispatched to another healthy device.
   - A 20-second watchdog pings stale agents and emits Supervisor check-ins for stalled `in_progress` tasks exceeding `stall_timeout_sec`.

---

## SQLite Schema (`data/meshmind.sqlite`)

Enabled with `PRAGMA journal_mode = WAL;` and `PRAGMA foreign_keys = ON;`.

| Table | Purpose |
|---|---|
| `settings` | Key/value config (`hub_token`, `llm_provider`, `llm_api_key`, `llm_model`, `llm_base_url`, `auto_dispatch`, `auto_review`, `stall_timeout_sec`) |
| `projects` | Project metadata, `acceptance_criteria` JSON, `plan_adherence_score`, `goal_reached`, `goal_verdict`, `goal_report` |
| `tasks` | Task DAG nodes, `depends_on` IDs JSON, `required_skills` JSON, `expected_method`, live `current_step`/`current_method`, deliverables, Supervisor verdict |
| `agents` | Registered devices/agents (`ws` CLI, `browser`, `local-demo`, `api-agent`), OS/IP/CPU/RAM/latency, live action & method |
| `activities` | Append-only chronological execution trace (what happened, how it was done, phase, progress, details) |
| `messages` | Inter-agent, Supervisor, handoff, alert, and human operator message bus |
| `artifacts` | Shared project Blackboard (`spec`, `code`, `report`, `config`, `note`) |
| `audits` | Historical Supervisor plan-adherence & goal audit snapshots |

---

## Design Decisions

- **Express 5 + `{ dotfiles: 'allow' }`**: Handles SPA fallback cleanly with `/{*splat}` and serves `/worker.mjs` and `dist/` even when the project resides inside dot-prefixed directories (e.g., `~/.gemini/...`).
- **Node Built-in `node:sqlite`**: Zero native C++ compilation requirements across Windows, macOS, and Linux.
- **Zero-Dependency `worker.mjs`**: Any remote laptop with Node.js 22+ downloads a single file straight from `/worker.mjs` and joins without cloning the repo or running `npm install`.
- **Dual Transport (WebSocket + REST Agent API)**: Long-lived workers use `/ws/agent`, while stateless or gateway-mediated external agents use `/api/agent-api/*` with an in-memory per-agent inbox queue.
