# Contributing to MeshMind

Thanks for contributing to MeshMind!

## Local Setup

1. Ensure **Node.js 22+** is installed (for native `node:sqlite`, `WebSocket`, and `fetch`).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start development servers in two terminals:
   ```bash
   npm run dev:server   # Hub backend on http://127.0.0.1:4800
   npm run dev:web      # Vite UI on http://127.0.0.1:5173
   ```

> **Windows PowerShell:** Use `npm.cmd` if execution policy restricts `npm.ps1`.

## Verification Before Opening a PR

1. Syntax-check all backend and worker ESM modules:
   ```bash
   node --check server/index.mjs
   node --check server/db.mjs
   node --check server/planner.mjs
   node --check server/scheduler.mjs
   node --check server/supervisor.mjs
   node --check server/llm.mjs
   node --check server/localSwarm.mjs
   node --check server/network.mjs
   node --check worker/worker.mjs
   ```
2. Build the production frontend:
   ```bash
   npm run build
   ```
3. Confirm no secrets, `data/*.sqlite*` files, `node_modules/`, or `dist/` artifacts are committed.

## Architecture Guidelines

- Keep `worker/worker.mjs` **zero-dependency** (Node.js built-ins + global `fetch` / `WebSocket` only) so remote devices can run it without `npm install`.
- Remember Express 5 conventions in `server/index.mjs`: use `/{*splat}` for SPA fallback and `{ dotfiles: 'allow' }` for static / `sendFile` calls.
- Any new REST or WebSocket event must be documented in [API.md](./API.md).
