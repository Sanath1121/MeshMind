# Security Policy

## Supported Versions

| Version | Supported |
|---|---|
| `1.0.x` | Yes |

## Security Guidelines for Running MeshMind

MeshMind is designed primarily for **trusted local networks (LAN)** and **private encrypted mesh VPNs (e.g., Tailscale, WireGuard)**.

1. **Do not expose MeshMind directly to the public internet** without placing it behind HTTPS (TLS) and a VPN or reverse-proxy authentication layer.
2. **Protect your Hub Join Token**: `/ws/agent` and `/api/agent-api/*` authenticate using the `hub_token` stored in `data/meshmind.sqlite`. Never commit `data/` or `.env` files to Git (both are excluded in `.gitignore`).
3. **Careful with `--mode command` on `worker.mjs`**: Wrapping an external CLI executes shell commands on the remote device with that user's permissions. Only connect trusted hubs and run agents inside isolated directories, containers, or Git worktrees when running unattended.
4. **API Keys**: Optional Gemini/OpenAI API keys entered in Settings are stored locally in `data/meshmind.sqlite` and masked in `GET /api/settings` and `GET /api/bootstrap` responses.

## Reporting a Vulnerability

If you discover a security issue, please open a private security advisory on GitHub rather than posting exploit details publicly.
