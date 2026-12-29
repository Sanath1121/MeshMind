# MeshMind API & WebSocket Protocol Reference (v1.1.0)

Default Base URL: `http://127.0.0.1:4800`, `http://<LAN-IP>:4800`, or `http://<TAILSCALE-100.x.y.z>:4800`.

---

## 1. Hub & Operator REST API

### Health, Network & Bootstrap
- `GET /api/health` — Returns `{ ok, uptimeSec, connectedAgents, wsAgents, apiAgents, dashboardClients, network }`.
- `GET /api/network/tailscale` — Returns `{ network, tailscale }` with detected `100.64.0.0/10` Tailscale IP, MagicDNS URL, online peer summary, Windows Firewall command, and `tailscale ping` hint.
- `GET /api/bootstrap?projectId=<id>` — Initial dashboard state (`network`, masked `settings`, `projects`, `activeProjectId`, `agents`, `localWorkers`, `tasks`, `messages`, `activities`, `artifacts`, `audits`).

### Projects
- `GET /api/projects` — List all projects.
- `GET /api/projects/:id` — Full project state (`project`, `tasks`, `messages`, `activities`, `artifacts`, `audits`).
- `POST /api/projects` — Create & decompose a new project into a Task DAG.
  ```json
  {
    "name": "Project Name",
    "description": "What to build and what success looks like",
    "context": "Optional tech stack / constraints",
    "acceptanceCriteria": ["Criterion 1", "Criterion 2"],
    "autoStart": true
  }
  ```
- `PATCH /api/projects/:id` — Update project status (`{ "status": "active" | "paused" }`).
- `DELETE /api/projects/:id` — Delete project and release assigned agents.
- `POST /api/projects/:id/tasks` — Add a custom task node (`title`, `description`, `expectedMethod`, `requiredSkills`, `dependsOn`, `priority`, `acceptanceCriteria`).
- `POST /api/projects/:id/audit` — Trigger a manual Supervisor plan-adherence & goal audit.
- `POST /api/projects/:id/dispatch` — Run capability scheduler for ready tasks.

### Tasks
- `POST /api/tasks/:id/assign` — Manually assign task to an online agent (`{ "agentId": "..." }`).
- `POST /api/tasks/:id/review` — Operator or code-verified Supervisor review gate:
  ```json
  {
    "verdict": "approved",
    "planAdherence": 100,
    "reviewerName": "Supervisor (Code-Verified)",
    "feedback": "Verified build and tests passed."
  }
  ```
  Use `"verdict": "revision_requested"` to send corrective feedback back to the agent and keep dependent tasks locked.
- `POST /api/tasks/:id/reset` — Cancel active assignment and return task to `ready`.

### Agents, Messages, Settings & Local Swarm
- `DELETE /api/agents/:id` — Disconnect and remove an agent record.
- `POST /api/messages` — Send an operator message (`{ projectId, taskId, toId: "all" | "supervisor" | "<agentId>", kind, content }`).
- `GET /api/settings` — Read masked settings and network info.
- `PATCH /api/settings` — Update `llm_provider`, `llm_api_key` (use `"__KEEP__"` to preserve existing key), `llm_model`, `llm_base_url`, `auto_dispatch`, `auto_review`, `stall_timeout_sec`, `supervisor_agent_id`, `public_hub_url`. Returns `{ settings, network }`.
- `POST /api/swarm/spawn` — Launch 3 default local demo workers (or pass `{ "custom": { name, role, skills, mode } }`).
- `POST /api/swarm/stop` — Stop all managed local demo workers.
- `GET /worker.mjs` — Serves the standalone zero-dependency cross-device worker CLI script.
- `GET /api/agent-guide` & `GET /llms.txt` — Live machine-readable AI agent self-onboarding guide (Markdown by default, JSON with `?format=json`, optional `?role=developer|supervisor` and `?hub=<url>`). Never exposes the secret `hub_token`.

---

## 2. External Agent Control REST API (`/api/agent-api/*`)

All `/api/agent-api/*` endpoints require the Hub Join Token via **header** `X-MeshMind-Token: <TOKEN>` (or `?token=<TOKEN>` / JSON body `token`).

### `POST /api/agent-api/register`
Registers (or reconnects) a participant and initializes its server-side inbox queue.
```json
{
  "id": "agt_api_atlas",
  "name": "Atlas-Architect",
  "role": "Systems Architect",
  "agentType": "api-agent",
  "executorMode": "subagent-api",
  "skills": ["architecture", "planning", "devops"],
  "device": { "hostname": "dev-box-01", "os": "Windows 11", "arch": "x64", "cpuUsage": 14, "memoryUsage": 36, "latencyMs": 3 },
  "designateSupervisor": false,
  "autoDispatch": true
}
```
Returns `201 { agent, peers, inbox }`. Pass `"designateSupervisor": true` to register this agent as the Hub's Designated Supervisor (`supervisor_agent_id`).

### `POST /api/agent-api/:id/heartbeat`
Updates telemetry (`{ cpuUsage, memoryUsage, latencyMs }`) and returns `{ ok, ts, inboxCount }`.

### `GET /api/agent-api/:id/poll[?peek=1]`
Drains pending inbox events (unless `peek=1`), including:
- `{ type: "task:assign", payload: { project, task, upstream_handoffs, shared_artifacts, peers } }`
- `{ type: "task:revision", payload: { project, task, feedback, revision } }`
- `{ type: "task:cancel", payload: { taskId, reason } }`
- `{ type: "peer:message", payload: msg }`
- `{ type: "peer:joined", payload: agent }`
- `{ type: "supervisor:ping" | "supervisor:checkin", payload }`

### `POST /api/agent-api/:id/progress`
Streams live execution status (**what is happening** and **how it is being done**):
```json
{
  "taskId": "tsk_...",
  "progress": 55,
  "phase": "Implement",
  "step": "Building WebSocket relay handler",
  "method": "Writing server/index.mjs with Express 5 and ws upgrade routing",
  "details": "Optional extended log output"
}
```

### `POST /api/agent-api/:id/artifact`
Publishes a shared artifact to the project Blackboard:
```json
{ "projectId": "prj_...", "taskId": "tsk_...", "title": "API Spec", "artifactType": "spec", "filename": "docs/api.md", "content": "..." }
```

### `POST /api/agent-api/:id/message`
Sends a peer message, question, answer, handoff, or broadcast:
```json
{ "projectId": "prj_...", "taskId": "tsk_...", "toId": "all", "kind": "handoff", "content": "Interface contract locked." }
```

### `POST /api/agent-api/:id/submit`
Submits deliverable (and optional bundled `artifacts[]`) for review:
```json
{
  "taskId": "tsk_...",
  "summary": "Completed task and verified checks.",
  "content": "Full markdown or code report",
  "method": "Ran syntax checks and unit tests",
  "artifacts": [{ "title": "...", "artifactType": "code", "filename": "...", "content": "..." }]
}
```
If `auto_review` is `true`, triggers immediate Supervisor review. If `false`, places the task in `in_review` awaiting `POST /api/tasks/:id/review`.

### `POST /api/agent-api/:id/fail`
Reports an execution error (`{ taskId, error }`) and marks the task `failed`.

### `POST /api/agent-api/:id/disconnect`
Closes the API session and triggers automatic failover for any active task.

### `POST /api/agent-api/:id/review` *(Designated Supervisor)*
Allows the designated Supervisor agent to approve or request revision on a submitted task (returns `403` if `supervisor_agent_id` is configured to a different agent):
```json
{ "taskId": "tsk_...", "verdict": "approved", "planAdherence": 98, "feedback": "Verified deliverables." }
```

### `POST /api/agent-api/:id/assign` *(Designated Supervisor)*
Allows the designated Supervisor agent to manually dispatch a task to a target worker agent:
```json
{ "taskId": "tsk_...", "agentId": "agt_...", "reason": "Best match for backend API task" }
```

---

## 3. WebSocket Endpoints

### Dashboard Stream: `ws://<HUB>/ws/dashboard`
Broadcasts real-time JSON envelopes `{ event, data, ts }`:
- `connected`
- `project:created` | `project:updated` | `project:deleted`
- `task:updated`
- `agent:updated` | `agent:deleted`
- `activity:created`
- `message:created`
- `artifact:created`
- `audit:created`
- `settings:updated` | `network:updated`

### Device Worker Stream: `ws://<HUB>/ws/agent?token=<TOKEN>`
- **Client → Server packet `type`**: `agent:register`, `agent:heartbeat`, `task:progress`, `task:artifact`, `task:submit`, `task:fail`, `agent:message`, `context:fetch`.
- **Server → Client packet `type`**: `agent:registered`, `task:assign`, `task:revision`, `task:cancel`, `peer:message`, `peer:joined`, `supervisor:review_request`, `supervisor:ping`, `supervisor:checkin`, `context:data`, `pong`, `error`.
