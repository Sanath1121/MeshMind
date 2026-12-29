import os from 'node:os';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

function parseIpv4(ip) {
  if (typeof ip !== 'string') return null;
  const parts = ip.trim().split('.');
  if (parts.length !== 4) return null;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return null;
  return nums;
}

/**
 * Checks whether an IPv4 address falls in the RFC 6598 CGNAT range (100.64.0.0/10)
 * used by Tailscale (100.64.0.0 – 100.127.255.255).
 */
export function isTailscaleIp(ip) {
  const nums = parseIpv4(ip);
  if (!nums) return false;
  return nums[0] === 100 && nums[1] >= 64 && nums[1] <= 127;
}

export function isPrivateLanIp(ip) {
  const nums = parseIpv4(ip);
  if (!nums) return false;
  if (nums[0] === 192 && nums[1] === 168) return true;
  if (nums[0] === 10) return true;
  return nums[0] === 172 && nums[1] >= 16 && nums[1] <= 31;
}

export function classifyInterface(name, address) {
  if (isTailscaleIp(address) || /tailscale/i.test(String(name || ''))) {
    return 'tailscale';
  }
  if (isPrivateLanIp(address)) {
    return 'lan';
  }
  return 'other';
}

/**
 * Normalizes a user-supplied Hub URL or bare Tailscale/LAN IP into a clean http(s) origin.
 * Examples:
 *   "100.88.12.5"               -> "http://100.88.12.5:4800"
 *   "100.88.12.5:4800"          -> "http://100.88.12.5:4800"
 *   "http://100.88.12.5:4800/"  -> "http://100.88.12.5:4800"
 *   "https://hub.example.ts.net"-> "https://hub.example.ts.net"
 *   ""                          -> ""
 */
export function normalizeHubUrl(rawUrl, defaultPort = 4800) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';

  const hasScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(trimmed);
  let candidate = hasScheme ? trimmed : `http://${trimmed}`;

  let parsed;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error(`Invalid Hub URL: "${trimmed}"`);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Hub URL must use http:// or https:// (got "${parsed.protocol}")`);
  }
  if (!parsed.hostname) {
    throw new Error(`Invalid Hub URL hostname: "${trimmed}"`);
  }

  // If user typed a bare IP or hostname without scheme or explicit port, default to Hub port
  if (!hasScheme && !parsed.port && defaultPort) {
    parsed.port = String(defaultPort);
  }

  const pathname = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
  return `${parsed.protocol}//${parsed.host}${pathname}`;
}

export function getFirewallCommand(port = 4800) {
  return `New-NetFirewallRule -DisplayName "MeshMind Hub ${port}" -Direction Inbound -Protocol TCP -LocalPort ${port} -Action Allow`;
}

export function getNetworkEndpoints(port = 4800, options = {}) {
  const interfacesMap = options.networkInterfaces || os.networkInterfaces();
  const detected = [];

  for (const [name, addrs] of Object.entries(interfacesMap)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal) {
        const kind = classifyInterface(name, addr.address);
        detected.push({
          interface: name,
          address: addr.address,
          kind,
          url: `http://${addr.address}:${port}`,
          wsUrl: `ws://${addr.address}:${port}/ws/agent`
        });
      }
    }
  }

  const rank = (item) => {
    if (item.kind === 'tailscale') return 0;
    if (item.address.startsWith('192.168.')) return 1;
    if (item.address.startsWith('10.')) return 2;
    if (/^172\.(1[6-9]|2\d|3[0-1])\./.test(item.address)) return 3;
    return 4;
  };
  detected.sort((a, b) => rank(a) - rank(b));

  const tailscaleEntry = detected.find((d) => d.kind === 'tailscale') || null;
  const lanEntry =
    detected.find((d) => d.kind === 'lan') ||
    detected.find((d) => d.kind !== 'tailscale') ||
    tailscaleEntry ||
    null;

  let customHubUrl = '';
  if (options.customHubUrl) {
    try {
      customHubUrl = normalizeHubUrl(options.customHubUrl, port);
    } catch {
      customHubUrl = '';
    }
  }

  const primaryLanUrl = lanEntry?.url || `http://127.0.0.1:${port}`;
  const tailscaleIp = tailscaleEntry?.address || null;
  const tailscaleUrl = tailscaleEntry?.url || null;
  const tailscaleWsUrl = tailscaleEntry?.wsUrl || null;
  const recommendedRemoteUrl = customHubUrl || tailscaleUrl || primaryLanUrl;

  return {
    hostname: os.hostname(),
    platform: `${os.platform()} ${os.release()}`,
    port,
    localUrl: `http://127.0.0.1:${port}`,
    primaryLanUrl,
    tailscaleDetected: Boolean(tailscaleIp),
    tailscaleIp,
    tailscaleUrl,
    tailscaleWsUrl,
    customHubUrl,
    recommendedRemoteUrl,
    firewallCommand: getFirewallCommand(port),
    interfaces: detected
  };
}

function resolveTailscaleBinary() {
  if (process.platform === 'win32') {
    const winDefault = 'C:\\Program Files\\Tailscale\\tailscale.exe';
    if (fs.existsSync(winDefault)) return winDefault;
  }
  return 'tailscale';
}

async function runTailscaleCli(args, timeout, execFn) {
  try {
    return await execFn('tailscale', args, { timeout, windowsHide: true });
  } catch (err) {
    if (err && err.code === 'ENOENT' && execFn === execFileAsync) {
      const altBin = resolveTailscaleBinary();
      if (altBin !== 'tailscale') {
        return await execFn(altBin, args, { timeout, windowsHide: true });
      }
    }
    throw err;
  }
}

/**
 * Probes local Tailscale CLI (`tailscale status --json` / `tailscale ip -4`) without throwing.
 * Falls back gracefully to OS network interface detection if CLI is not on PATH.
 */
export async function getTailscaleStatus(port = 4800, options = {}) {
  const execFn = options.execFile || execFileAsync;
  const net = getNetworkEndpoints(port, options);
  const result = {
    cliInstalled: false,
    running: false,
    backendState: net.tailscaleDetected ? 'Detected via OS interface' : 'Not detected',
    tailscaleIp: net.tailscaleIp,
    tailscaleUrl: net.tailscaleUrl,
    magicDnsName: null,
    magicDnsUrl: null,
    onlinePeers: 0,
    peers: [],
    pingHint: net.tailscaleIp ? `tailscale ping ${net.tailscaleIp}` : 'tailscale ping <HOST-TAILSCALE-IP>',
    firewallCommand: getFirewallCommand(port)
  };

  try {
    const { stdout } = await runTailscaleCli(['status', '--json'], 2500, execFn);
    const parsed = JSON.parse(stdout || '{}');
    result.cliInstalled = true;
    result.backendState = parsed.BackendState || 'Unknown';
    result.running = result.backendState === 'Running';

    const selfIps = [
      ...(Array.isArray(parsed.TailscaleIPs) ? parsed.TailscaleIPs : []),
      ...(Array.isArray(parsed.Self?.TailscaleIPs) ? parsed.Self.TailscaleIPs : [])
    ];
    const ipv4 = selfIps.find((ip) => isTailscaleIp(ip)) || net.tailscaleIp;
    if (ipv4) {
      result.tailscaleIp = ipv4;
      result.tailscaleUrl = `http://${ipv4}:${port}`;
      result.pingHint = `tailscale ping ${ipv4}`;
    }

    const dnsName = String(parsed.Self?.DNSName || '').replace(/\.$/, '');
    if (dnsName) {
      result.magicDnsName = dnsName;
      result.magicDnsUrl = `http://${dnsName}:${port}`;
    }

    const peerMap = parsed.Peer && typeof parsed.Peer === 'object' ? Object.values(parsed.Peer) : [];
    result.peers = peerMap.slice(0, 12).map((p) => ({
      hostname: p.HostName || '',
      dnsName: String(p.DNSName || '').replace(/\.$/, ''),
      ip: (Array.isArray(p.TailscaleIPs) ? p.TailscaleIPs : []).find((ip) => isTailscaleIp(ip)) || '',
      online: Boolean(p.Online),
      direct: Boolean(p.CurAddr),
      relay: p.Relay || ''
    }));
    result.onlinePeers = peerMap.filter((p) => p.Online).length;
    return result;
  } catch {
    // Fallback: try `tailscale ip -4` in case status --json is restricted
    try {
      const { stdout } = await runTailscaleCli(['ip', '-4'], 2000, execFn);
      const ipv4 = String(stdout || '')
        .split(/\r?\n/)
        .map((s) => s.trim())
        .find((ip) => isTailscaleIp(ip));
      result.cliInstalled = true;
      if (ipv4) {
        result.running = true;
        result.backendState = 'Running';
        result.tailscaleIp = ipv4;
        result.tailscaleUrl = `http://${ipv4}:${port}`;
        result.pingHint = `tailscale ping ${ipv4}`;
      }
    } catch {
      // Tailscale CLI not installed or stopped; interface fallback already populated
    }
    return result;
  }
}
