# Using MeshMind with `autopilot-ai` and `ntfy`

This guide explains how a small team (e.g., **you + 3 teammates**) can pair **MeshMind** with [`kasaiarashi/autopilot-ai`](https://github.com/kasaiarashi/autopilot-ai) and **`ntfy`** phone notifications.

---

## Why Pair Them?

- **MeshMind** = Shared live **Mission Control** (Task DAG, who is doing what & how, live peer messaging, Supervisor plan adherence, Goal Reached tracker).
- **`autopilot-ai`** = Unattended **local coding runner** on each teammate's computer (runs `claude`, `agy`, `cursor`, etc. in fresh sessions, executes `verify` commands, and merges via Git worktrees / `autopilot board`).
- **`ntfy`** = Lightweight **push notifications** to your phones.

---

## Networking Across 4 People

- **Same Wi-Fi / LAN**: Share the LAN URL shown in MeshMind → **Connect Devices** (e.g., `http://192.168.x.x:4800`) + Join Token.
- **Different homes / networks**: Install **Tailscale** on all 4 laptops and connect via the host's private `100.x.y.z:4800` address.

---

## Pattern 1: Mirror `autopilot` Events into MeshMind (Easiest)

Keep running `autopilot` normally (including `autopilot board init` / `autopilot board work --background` on your Git repo) and keep `ntfy` enabled on each phone.

Use `autopilot`'s built-in `notify-command` hook:
```bash
autopilot config set notify-command "node autopilot-to-meshmind.mjs"
```

Every time `autopilot` fires a notification, it sets `AUTOPILOT_NOTE_FILE` pointing to a JSON file containing `level`, `title`, `lines`, and `developer`. Your bridge script can read that JSON and POST to MeshMind's External Agent Control API:
- `POST /api/agent-api/register` (once per teammate)
- `POST /api/agent-api/:id/progress` (live status updates)
- `POST /api/agent-api/:id/message` (broadcasts / blockers)
- `POST /api/agent-api/:id/submit` (completed tasks)

Include header: `X-MeshMind-Token: <HUB_JOIN_TOKEN>`.

---

## Pattern 2: MeshMind Assigns Tasks → `autopilot` Executes Them

Run MeshMind's zero-dependency worker on each teammate's laptop with `--mode command`:
```bash
node worker.mjs \
  --hub http://<HUB-IP>:4800 \
  --token <TOKEN> \
  --name "Friend-Backend" \
  --skills backend,api,database \
  --mode command \
  --cmd "node run-autopilot-task.mjs {{TASK_FILE}}"
```

The wrapper reads the assigned task JSON from `{{TASK_FILE}}`, queues it in `autopilot`, waits for completion via `autopilot wait <TASK_ID>`, streams stdout back to MeshMind, and lets MeshMind's Supervisor verify the deliverable and unlock downstream tasks for the rest of the team.

---

## Safety Reminders

- `autopilot-ai` runs coding agents unattended with tool permissions auto-approved — always configure meaningful `verify` commands and work in Git worktrees/branches.
- If using the public `ntfy.sh` server, use a long random topic name (or self-host / enable token auth) since public topics are readable by anyone who knows the name.
