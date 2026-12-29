# Changelog

All notable changes to **MeshMind** are documented in this file.

## [1.2.0] — 2026-12-29

Added interactive human onboarding (**Guided UI Tour**) and zero-friction AI agent onboarding (**`/api/agent-guide`**, **`/llms.txt`**, and **1-Click Copy AI Agent Prompts**).

### Added
- **Interactive 7-Step Guided UI Tour (`src/components/GuidedTour.jsx`, `Sidebar.jsx`, `App.jsx`)**:
  - Auto-launches once on first visit (persisted in `localStorage`) with `Skip`, `Back`, `Next`, step dots, keyboard navigation (`Esc`, `←`, `→`), and a `?` replay button next to Settings in the sidebar.
  - Spotlights real UI anchors and auto-switches tabs across **Projects**, **Mission Control**, **Task Plan & DAG**, **Agent Fleet & Trace**, **Inter-Agent Comms**, **Connect Devices**, and **Settings**.
- **AI Agent Self-Onboarding Endpoints (`GET /api/agent-guide`, `GET /llms.txt`)**:
  - Serves a live Markdown or JSON (`?format=json`) protocol manifest populated with the active Hub URL, designated Supervisor, online peers, and `/api/agent-api/*` instructions (supports `?role=developer|supervisor` and never exposes the raw `hub_token`).
- **1-Click AI Agent Prompts in Connect Devices (`src/components/ConnectDeviceView.jsx`)**:
  - Adds **Copy Developer Agent Prompt**, **Copy Supervisor Agent Prompt**, **Copy `/api/agent-guide` URL**, and live expandable prompt previews synced to your active Tailscale / LAN / Custom URL and Join Token.
- **Automated Tests (`test/meshmind.test.mjs`)**: Added tests verifying `/api/agent-guide`, `/llms.txt`, role filtering, JSON manifest output, and non-leakage of `hub_token`.

## [1.1.0] — 2026-12-29

Added first-class **Tailscale Virtual LAN** remote team support and **Designated Remote Supervisor** orchestration.

### Added
- **Tailscale Virtual LAN Discovery & Diagnostics (`server/network.mjs`, `GET /api/network/tailscale`)**:
  - Automatically detects and classifies Tailscale `100.64.0.0/10` IPv4 interfaces alongside physical LAN interfaces.
  - Adds `GET /api/network/tailscale` to inspect local Tailscale CLI state, MagicDNS hostname, and peer status with graceful fallback.
  - Adds persistent `public_hub_url` setting (`MESHMIND_PUBLIC_URL` env var or UI) with automatic URL/bare-IP normalization (`100.88.12.5` → `http://100.88.12.5:4800`).
- **Tailscale-Ready Connect Devices UI (`src/components/ConnectDeviceView.jsx`)**:
  - Transport switcher for **Tailscale (Remote)**, **Same Wi-Fi / LAN**, and **Custom URL / MagicDNS**.
  - Built-in 1-click copyable Windows Firewall rule (`New-NetFirewallRule` TCP 4800) and `tailscale ping` P2P verification command.
  - Clickable detected `TS` / `LAN` network interfaces, live `Detect Tailscale` probe, and Dev Worker / Supervisor (`--supervisor`) command presets.
- **Designated Remote Supervisor (`server/index.mjs`, `server/scheduler.mjs`, `SettingsModal.jsx`, `AgentsView.jsx`)**:
  - Designate a dedicated Supervisor agent via Settings (`supervisor_agent_id`), CLI (`worker.mjs --supervisor`), or REST (`designateSupervisor: true`).
  - Routes `To: Supervisor` messages, task failure alerts, and `supervisor:review_request` submissions to the designated Supervisor and excludes it from automatic worker dispatch.
  - Adds Supervisor-authorized `POST /api/agent-api/:id/review` and `POST /api/agent-api/:id/assign` endpoints with downstream handoff broadcasting.
- **Worker CLI & Browser Agent Remote Resilience (`worker/worker.mjs`, `BrowserAgentPage.jsx`)**:
  - Normalizes bare Tailscale IPs in `--hub`, adds `--supervisor` flag, pong-based zombie-socket watchdog for Tailscale P2P/DERP transitions, and Tailscale diagnostic hints on connection failures.
  - Supports `?hub=` and editable Hub URL in the Browser Device Agent.
- **Automated Test Suite (`test/meshmind.test.mjs`) & Tailscale Guide (`docs/TAILSCALE_SETUP.md`)**.

## [1.0.0] — 2026-12-21

Initial v1.0.0 release of **MeshMind — Distributed Multi-Agent Project Orchestration Control Plane**.

### Added
- **Control Plane Hub (`server/index.mjs`)**: Express 5 + WebSocket (`ws`) server binding `0.0.0.0:4800` with LAN IP discovery (`server/network.mjs`) and persistent SQLite storage (`node:sqlite`, WAL mode, `server/db.mjs`).
- **Project Decomposer (`server/planner.mjs`)**: Decomposes briefs, technical context, and acceptance criteria into wave-ordered Task DAGs using Google Gemini (`@google/genai`), OpenAI-compatible/Ollama endpoints (`server/llm.mjs`), or the Built-in Smart Planner.
- **Capability Scheduler & Automatic Failover (`server/scheduler.mjs`)**: Skill- and load-aware task dispatch, upstream artifact handoff packaging, and automatic re-queueing when an agent drops offline.
- **Plan-Adherence Supervisor (`server/supervisor.mjs`)**: Automatic and manual (`auto_review: false`) review gates, revision request loops, stall/heartbeat watchdog, Plan Adherence scoring, and Goal Reached verification.
- **Zero-Dependency Cross-Device Worker CLI (`worker/worker.mjs`)**: Served directly from `/worker.mjs`; supports `auto`, `ai`, `command`, and `simulated` execution modes.
- **Zero-Install Browser Device Agent (`/agent`)**: Lets any phone, tablet, or laptop browser join the mesh, run tasks, stream progress, and message peer agents.
- **External Agent Control REST API (`/api/agent-api/*`)**: Token-authenticated HTTP endpoints (`register`, `heartbeat`, `poll`, `progress`, `artifact`, `message`, `submit`, `fail`, `disconnect`) for stateless orchestrators, subagent gateways, and external tool bridges.
- **Local Multi-Agent Swarm (`server/localSwarm.mjs`)**: One-click spawning/stopping of 3 real local WebSocket workers.
- **Mission Control Dashboard (`src/`)**: React 19 + Vite 7 + Tailwind CSS v4 interface with Mission Overview, interactive SVG Task DAG, Agent Fleet & Execution Trace, Inter-Agent Comms Bus, Connect Devices page, and Settings modal.
- **Documentation Suite**: `README.md`, `ARCHITECTURE.md`, `API.md`, `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `LICENSE`, and `docs/AUTOPILOT_INTEGRATION.md`.
