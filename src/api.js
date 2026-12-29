export async function apiFetch(path, options = {}) {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
    body: options.body && typeof options.body !== 'string' ? JSON.stringify(options.body) : options.body
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export function getDashboardWsUrl() {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/dashboard`;
}

export function normalizeClientHubUrl(rawUrl, defaultPort = 4800) {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  const hasScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(trimmed);
  try {
    const parsed = new URL(hasScheme ? trimmed : `http://${trimmed}`);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    if (!hasScheme && !parsed.port && defaultPort) {
      parsed.port = String(defaultPort);
    }
    const pathname = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
    return `${parsed.protocol}//${parsed.host}${pathname}`;
  } catch {
    return '';
  }
}

export function getAgentWsUrl(token, hubUrl = '') {
  const trimmed = String(hubUrl || '').trim();
  if (trimmed) {
    const normalized = normalizeClientHubUrl(trimmed);
    if (!normalized) {
      throw new Error(`Invalid Hub URL "${trimmed}". Use http://100.x.y.z:4800 or a bare Tailscale/LAN IP.`);
    }
    const wsBase = normalized.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:');
    return `${wsBase}/ws/agent?token=${encodeURIComponent(token || '')}`;
  }
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws/agent?token=${encodeURIComponent(token || '')}`;
}

export async function copyToClipboard(text) {
  if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy execCommand fallback (plain HTTP LAN/Tailscale origins)
    }
  }
  const textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.top = '-9999px';
  textarea.style.left = '-9999px';
  document.body.appendChild(textarea);
  textarea.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } finally {
    document.body.removeChild(textarea);
  }
  if (!ok) {
    throw new Error('Clipboard copy blocked by browser — select and copy manually');
  }
  return true;
}

export function formatTime(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function timeAgo(iso) {
  if (!iso) return 'never';
  const diff = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diff < 5) return 'just now';
  if (diff < 60) return `${diff}s ago`;
  if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
  return `${Math.floor(diff / 3600)}h ago`;
}

export const STATUS_STYLES = {
  pending: 'bg-slate-800/80 text-slate-400 border-slate-700/70',
  ready: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  assigned: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35',
  in_progress: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40',
  in_review: 'bg-violet-500/15 text-violet-300 border-violet-500/40',
  revision_requested: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  approved: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  failed: 'bg-rose-500/15 text-rose-300 border-rose-500/40',
  online: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
  working: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40',
  reviewing: 'bg-violet-500/15 text-violet-300 border-violet-500/40',
  blocked: 'bg-amber-500/15 text-amber-300 border-amber-500/40',
  offline: 'bg-slate-800/80 text-slate-500 border-slate-700/60'
};
