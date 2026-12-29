# Remote Team Setup with Tailscale (Virtual LAN)

Tailscale creates a **direct encrypted WireGuard peer-to-peer tunnel** between team laptops across different homes, college Wi-Fi networks, or mobile hotspots. Once connected, MeshMind behaves as if every laptop is plugged into the same Wi-Fi router:

- **Direct P2P UDP speed:** ~15–40 ms in the same region (LAN-grade).
- **100% native REST & WebSockets:** `http://100.x.y.z:4800` + `ws://100.x.y.z:4800/ws/agent` — no reverse-proxy timeouts or WebSocket limits.
- **Private by default:** Completely invisible to the public internet; only invited Tailscale devices can reach port `4800`.
- **Automatic relay fallback:** If a strict campus Wi-Fi or mobile hotspot blocks direct UDP hole-punching, Tailscale automatically relays via its nearest DERP node (~40–70 ms) so agents stay connected.

---

## Quick Setup (2 Minutes)

### 1. Install Tailscale on All Laptops
Install Tailscale on every teammate's machine from [tailscale.com/download](https://tailscale.com/download) and sign in.

From the **Tailscale Admin Console**, the Hub host (e.g., **Jaswanth**) shares his laptop with each remote teammate (e.g., **Sanath** and **Umesh**), or everyone joins the same tailnet.

### 2. Allow Port 4800 Once on the Hub Host (Windows)
On the Hub laptop, open **PowerShell as Administrator** and run once:

```powershell
New-NetFirewallRule -DisplayName "MeshMind Hub 4800" -Direction Inbound -Protocol TCP -LocalPort 4800 -Action Allow
```

### 3. Start MeshMind Hub & Get the Tailscale IP
On the Hub laptop:

```powershell
npm.cmd run build
npm.cmd start
```

MeshMind automatically detects the host's `100.64.0.0/10` Tailscale IPv4 address and prints it in the startup banner:

```text
Tailscale URL   : http://100.88.12.5:4800 (Direct Virtual LAN)
Join Token      : mm_...
```

You can also find it manually anytime with:

```powershell
tailscale ip -4
```

Share `http://<HOST-TAILSCALE-IP>:4800` and the **Join Token** with your teammates (or copy ready-to-run commands from **Connect Devices → Tailscale (Remote)** in Mission Control).

### 4. Verify Direct P2P Tunnel Speed (Remote Teammates)
On each remote teammate's laptop, verify connectivity and check for direct P2P routing:

```powershell
tailscale ping 100.88.12.5
```

- `via <IP>:<PORT>` = **Direct LAN-grade P2P WireGuard tunnel** (~15–40 ms).
- `via DERP(...)` = **Encrypted relay fallback** (~40–70 ms, automatic on restrictive NAT/Wi-Fi).

---

## Example 3-Laptop / 4-Agent Team Topology

In this setup, **Jaswanth** hosts the Hub and runs a **dedicated Supervisor agent** alongside his own **Dev worker**, while **Sanath** and **Umesh** connect remotely over Tailscale:

| Laptop | Agent Name | Role | Command / Registration |
|---|---|---|---|
| Jaswanth (Hub Host) | `Jaswanth-Supervisor` | Designated Supervisor (reviews deliverables, excluded from worker auto-dispatch) | `node worker/worker.mjs --hub http://127.0.0.1:4800 --token <TOKEN> --name "Jaswanth-Supervisor" --skills "planning,review,architecture,qa" --supervisor` |
| Jaswanth (Hub Host) | `Jaswanth-Dev` | Backend / Architecture Worker | `node worker/worker.mjs --hub http://127.0.0.1:4800 --token <TOKEN> --name "Jaswanth-Dev" --skills "backend,architecture,api"` |
| Sanath (Remote via Tailscale) | `Sanath-Dev` | Frontend / Fullstack Worker | `irm http://100.88.12.5:4800/worker.mjs -OutFile worker.mjs; node worker.mjs --hub 100.88.12.5 --token <TOKEN> --name "Sanath-Dev" --skills "frontend,ui,fullstack"` |
| Umesh (Remote via Tailscale) | `Umesh-Dev` | QA / Testing / Integration Worker | `irm http://100.88.12.5:4800/worker.mjs -OutFile worker.mjs; node worker.mjs --hub 100.88.12.5 --token <TOKEN> --name "Umesh-Dev" --skills "testing,qa,backend"` |

> Tip: `worker.mjs` automatically normalizes bare Tailscale IPs like `--hub 100.88.12.5` to `http://100.88.12.5:4800`. You can also register API-driven agents via `POST /api/agent-api/register` with `"designateSupervisor": true` for the supervisor agent, or pick the **Designated Supervisor Agent** in **Mission Control → Settings**.

---

## Troubleshooting

- **Remote teammate gets connection timeout:**
  1. Confirm `tailscale ping <HOST-TAILSCALE-IP>` responds.
  2. Re-run the Windows Firewall rule in an **Administrator** PowerShell window on the Hub laptop.
  3. Confirm MeshMind is bound to `0.0.0.0:4800` (the default `HOST=0.0.0.0`).
- **Authentication failed (`4001` / `401`):**
  Copy the current `hub_token` from **Mission Control → Connect Devices** or the Hub terminal output.
- **Want a stable name instead of IP?**
  Enable **MagicDNS** in Tailscale Admin Console and save `http://<host>.<tailnet>.ts.net:4800` as the Hub's **Remote / Tailscale Hub URL** in **Connect Devices** or **Settings** (or set `MESHMIND_PUBLIC_URL`).
