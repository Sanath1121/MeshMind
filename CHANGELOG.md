# Changelog

All notable changes to **MeshMind** are documented in this file.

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
