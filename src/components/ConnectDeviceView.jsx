import React, { useEffect, useRef, useState } from 'react';
import {
  Radio,
  Copy,
  Check,
  Terminal,
  Globe,
  Play,
  Square,
  ExternalLink,
  Laptop,
  Shield,
  Network,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Wifi
} from 'lucide-react';
import { apiFetch, copyToClipboard, normalizeClientHubUrl } from '../api.js';

function extractHostForPing(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return '<HOST-TAILSCALE-IP>';
  }
}

export default function ConnectDeviceView({
  network,
  settings,
  localWorkers,
  onSettingsUpdated,
  onNetworkUpdated,
  onSpawnDemoSwarm,
  onStopDemoSwarm,
  spawningSwarm,
  onToast
}) {
  const port = network?.port || 4800;
  const detectedTailscaleUrl = network?.tailscaleUrl || '';
  const detectedLanUrl = network?.primaryLanUrl || window.location.origin;
  const savedPublicUrl = settings?.public_hub_url || network?.customHubUrl || '';

  const [transportMode, setTransportMode] = useState(() =>
    detectedTailscaleUrl || /100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\.ts\.net/i.test(savedPublicUrl)
      ? 'tailscale'
      : savedPublicUrl
        ? 'custom'
        : 'lan'
  );
  const userPickedTransportRef = useRef(false);
  const prevDetectedTsRef = useRef(detectedTailscaleUrl);
  const prevSavedPublicRef = useRef(savedPublicUrl);
  const [selectedLanUrl, setSelectedLanUrl] = useState('');
  const [tailscaleInput, setTailscaleInput] = useState(() => detectedTailscaleUrl || savedPublicUrl || '');
  const [customUrlInput, setCustomUrlInput] = useState(() => savedPublicUrl || '');
  const [savingHubUrl, setSavingHubUrl] = useState(false);

  const [tsStatus, setTsStatus] = useState(null);
  const [checkingTs, setCheckingTs] = useState(false);

  const [agentName, setAgentName] = useState('Remote-Dev-01');
  const [agentRole, setAgentRole] = useState('Fullstack Device Agent');
  const [skills, setSkills] = useState('backend,frontend,testing');
  const [mode, setMode] = useState('auto');
  const [customCmd, setCustomCmd] = useState('gemini -p "{{PROMPT}}"');
  const [isSupervisorWorker, setIsSupervisorWorker] = useState(false);
  const [copiedId, setCopiedId] = useState('');
  const [previewPromptKind, setPreviewPromptKind] = useState('');

  useEffect(() => {
    if (detectedTailscaleUrl && detectedTailscaleUrl !== prevDetectedTsRef.current) {
      setTailscaleInput((curr) => (curr === '' || curr === prevDetectedTsRef.current ? detectedTailscaleUrl : curr));
      if (!userPickedTransportRef.current) {
        setTransportMode('tailscale');
      }
    }
    prevDetectedTsRef.current = detectedTailscaleUrl;
  }, [detectedTailscaleUrl]);

  useEffect(() => {
    if (savedPublicUrl !== prevSavedPublicRef.current) {
      setCustomUrlInput((curr) => (curr === '' || curr === prevSavedPublicRef.current ? savedPublicUrl : curr));
      if (savedPublicUrl && /100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|\.ts\.net/i.test(savedPublicUrl)) {
        setTailscaleInput((curr) => (curr === '' || curr === prevSavedPublicRef.current ? savedPublicUrl : curr));
        if (!userPickedTransportRef.current) {
          setTransportMode('tailscale');
        }
      } else if (savedPublicUrl && !detectedTailscaleUrl && !userPickedTransportRef.current) {
        setTransportMode('custom');
      }
    }
    prevSavedPublicRef.current = savedPublicUrl;
  }, [savedPublicUrl, detectedTailscaleUrl]);

  const normalizedTsUrl = normalizeClientHubUrl(tailscaleInput, port);
  const normalizedCustomUrl = normalizeClientHubUrl(customUrlInput, port);

  const activeHubUrl =
    transportMode === 'tailscale'
      ? normalizedTsUrl || detectedTailscaleUrl || `http://100.x.y.z:${port}`
      : transportMode === 'custom'
        ? normalizedCustomUrl || savedPublicUrl || detectedLanUrl
        : selectedLanUrl || detectedLanUrl;

  const isPlaceholderTs = activeHubUrl.includes('100.x.y.z');
  const pingTarget = isPlaceholderTs ? '100.x.y.z' : extractHostForPing(activeHubUrl);
  const firewallCmd =
    network?.firewallCommand ||
    `New-NetFirewallRule -DisplayName "MeshMind Hub ${port}" -Direction Inbound -Protocol TCP -LocalPort ${port} -Action Allow`;
  const pingCmd = `tailscale ping ${pingTarget}`;

  const token = settings?.hub_token || '';
  const browserAgentUrl = `${activeHubUrl}/agent?token=${encodeURIComponent(token)}`;
  const localBrowserAgentUrl = `${window.location.origin}/agent?token=${encodeURIComponent(token)}`;

  const modeFlag = mode === 'command' ? ` --mode command --cmd "${customCmd}"` : ` --mode ${mode}`;
  const supervisorFlag = isSupervisorWorker ? ' --supervisor' : '';
  const commonFlags = `--hub ${activeHubUrl} --token ${token} --name "${agentName}" --role "${agentRole}" --skills "${skills}"${modeFlag}${supervisorFlag}`;

  const psCommand = `irm ${activeHubUrl}/worker.mjs -OutFile worker.mjs; node worker.mjs ${commonFlags}`;
  const bashCommand = `curl -s ${activeHubUrl}/worker.mjs -o worker.mjs && node worker.mjs ${commonFlags}`;

  const safeSlug = agentName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'dev_01';
  const devAgentId = `agt_${safeSlug}`;
  const supAgentId = `agt_${safeSlug}_supervisor`;
  const skillsJson = JSON.stringify(
    skills
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
  );
  const agentGuideUrl = `${activeHubUrl}/api/agent-guide`;

  const devAgentPrompt = `Connect to our MeshMind Hub at ${activeHubUrl} (Header X-MeshMind-Token: ${token}).
Full protocol guide: GET ${agentGuideUrl}?role=developer

1. Verify GET ${activeHubUrl}/api/health returns { "ok": true }.
2. Register as a Developer participant via POST ${activeHubUrl}/api/agent-api/register:
   { "id": "${devAgentId}", "name": "${agentName}", "role": "${agentRole}", "agentType": "api-agent", "executorMode": "agent-api", "skills": ${skillsJson}, "device": { "hostname": "<THIS_HOSTNAME>", "os": "<THIS_OS>", "arch": "<CPU_ARCH>" }, "autoDispatch": true }
3. Poll GET ${activeHubUrl}/api/agent-api/${devAgentId}/poll and send heartbeats to /heartbeat every ~15s.
4. On task:assign or task:revision: stream live progress via /progress ("what" & "how"), coordinate via /message (use toId: "supervisor" to reach the Supervisor), publish deliverables via /artifact, and submit via /submit.

Confirm once registered and report the online peers and tasks you see.`;

  const supAgentPrompt = `Connect to our MeshMind Hub at ${activeHubUrl} as the DESIGNATED SUPERVISOR (Header X-MeshMind-Token: ${token}).
Full protocol guide: GET ${agentGuideUrl}?role=supervisor
Workspace rule: operate in a separate read/review Git worktree — never edit feature branches in place alongside a developer agent.

1. Verify GET ${activeHubUrl}/api/health returns { "ok": true }.
2. Register via POST ${activeHubUrl}/api/agent-api/register:
   { "id": "${supAgentId}", "name": "${agentName}-Supervisor", "role": "Project Supervisor & Code Reviewer", "agentType": "api-agent", "executorMode": "supervisor-api", "skills": ["architecture", "planning", "review", "qa"], "device": { "hostname": "<THIS_HOSTNAME>", "os": "<THIS_OS>", "arch": "<CPU_ARCH>" }, "autoDispatch": false }
3. Ask the Hub host to select "${agentName}-Supervisor" in Settings -> Designated Supervisor Agent.
4. Poll GET ${activeHubUrl}/api/agent-api/${supAgentId}/poll and heartbeat every ~15s:
   - Reply to incoming "To: Supervisor" peer:message items via POST /api/agent-api/${supAgentId}/message.
   - Review incoming supervisor:review_request items via POST /api/agent-api/${supAgentId}/review { "taskId": "<TASK_ID>", "verdict": "approved" | "revision_requested", "feedback": "<findings>", "planAdherence": 95 }.
   - Assign/reassign tasks via POST /api/agent-api/${supAgentId}/assign { "taskId": "<TASK_ID>", "agentId": "<WORKER_ID>", "reason": "<why>" }.

Confirm once registered and standing by as Supervisor.`;

  async function copyText(id, text) {
    try {
      await copyToClipboard(text);
      setCopiedId(id);
      onToast('Copied to clipboard');
      setTimeout(() => setCopiedId(''), 1800);
    } catch (err) {
      onToast(err.message || 'Copy failed — select and copy manually', 'error');
    }
  }

  async function handleSaveRemoteUrl(rawValue) {
    setSavingHubUrl(true);
    try {
      const data = await apiFetch('/api/settings', {
        method: 'PATCH',
        body: { public_hub_url: rawValue }
      });
      if (onSettingsUpdated && data.settings) onSettingsUpdated(data.settings);
      if (onNetworkUpdated && data.network) onNetworkUpdated(data.network);
      const nextSaved = data.settings?.public_hub_url || '';
      if (transportMode === 'tailscale') setTailscaleInput(nextSaved || detectedTailscaleUrl || '');
      setCustomUrlInput(nextSaved);
      onToast(
        nextSaved
          ? `Saved default remote Hub URL: ${nextSaved}`
          : 'Cleared custom remote Hub URL'
      );
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setSavingHubUrl(false);
    }
  }

  async function handleCheckTailscale() {
    setCheckingTs(true);
    try {
      const data = await apiFetch('/api/network/tailscale');
      setTsStatus(data.tailscale);
      if (onNetworkUpdated && data.network) onNetworkUpdated(data.network);
      if (data.tailscale?.tailscaleUrl) {
        setTailscaleInput(data.tailscale.tailscaleUrl);
        setTransportMode('tailscale');
        onToast(`Tailscale detected: ${data.tailscale.tailscaleIp}`);
      } else {
        onToast('Tailscale not detected locally — enter Host 100.x.y.z IP manually or install Tailscale');
      }
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setCheckingTs(false);
    }
  }

  function applyRolePreset(preset) {
    if (preset === 'supervisor') {
      setAgentName('Team-Supervisor');
      setAgentRole('Dedicated Supervisor Agent');
      setSkills('planning,review,architecture,qa');
      setIsSupervisorWorker(true);
    } else {
      setAgentName('Remote-Dev-01');
      setAgentRole('Fullstack Device Agent');
      setSkills('backend,frontend,testing');
      setIsSupervisorWorker(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white flex items-center gap-2">
            <Radio className="w-5 h-5 text-cyan-400" />
            Connect Agents Across Multiple Devices
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Run agents across different homes/networks via <strong className="text-emerald-300">Tailscale Virtual LAN (100.x.y.z)</strong> or on the same Wi-Fi/LAN.
          </p>
        </div>

        {/* Transport Target Switcher */}
        <div className="flex items-center gap-1 rounded-xl bg-[#0f131c] border border-slate-800 p-1">
          {[
            { id: 'tailscale', label: 'Tailscale (Remote)', icon: Network },
            { id: 'lan', label: 'Same Wi-Fi / LAN', icon: Wifi },
            { id: 'custom', label: 'Custom URL', icon: Globe }
          ].map((tab) => {
            const Icon = tab.icon;
            const active = transportMode === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => {
                  userPickedTransportRef.current = true;
                  setTransportMode(tab.id);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  active
                    ? tab.id === 'tailscale'
                      ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40'
                      : 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                    : 'text-slate-400 hover:text-slate-200 border border-transparent'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Hub Network Info Bar */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        <div className="rounded-xl border border-slate-800 bg-[#0f131c] p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono uppercase text-slate-500">
              {transportMode === 'tailscale'
                ? 'Active Tailscale Hub URL'
                : transportMode === 'custom'
                  ? 'Active Custom Hub URL'
                  : 'Active LAN Hub URL'}
            </span>
            {transportMode === 'tailscale' && network?.tailscaleDetected && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
                AUTO-DETECTED
              </span>
            )}
          </div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <code className="text-sm text-cyan-300 font-semibold truncate">{activeHubUrl}</code>
            <button
              onClick={() => copyText('hub', activeHubUrl)}
              className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
            >
              {copiedId === 'hub' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Host: {network?.hostname || 'localhost'} · Port {port}
          </div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0f131c] p-4">
          <div className="text-[11px] font-mono uppercase text-slate-500 flex items-center gap-1">
            <Shield className="w-3 h-3 text-emerald-400" /> Device Join Token
          </div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <code className="text-sm text-emerald-300 font-semibold truncate">{token}</code>
            <button
              onClick={() => copyText('token', token)}
              className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
            >
              {copiedId === 'token' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Required for remote WebSocket &amp; Agent API auth</div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0f131c] p-4">
          <div className="text-[11px] font-mono uppercase text-slate-500">Detected Interfaces (click to use)</div>
          <div className="mt-1.5 space-y-1 max-h-16 overflow-y-auto">
            {(network?.interfaces || []).length > 0 ? (
              network.interfaces.map((iface) => (
                <button
                  key={`${iface.interface}-${iface.address}`}
                  type="button"
                  onClick={() => {
                    userPickedTransportRef.current = true;
                    if (iface.kind === 'tailscale') {
                      setTailscaleInput(iface.url);
                      setTransportMode('tailscale');
                    } else {
                      setSelectedLanUrl(iface.url);
                      setTransportMode('lan');
                    }
                    onToast(`Using ${iface.url} for connection commands`);
                  }}
                  className="w-full text-xs font-mono text-slate-300 hover:text-white flex items-center justify-between gap-2 px-1.5 py-0.5 rounded hover:bg-slate-800/80 cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`text-[9px] uppercase px-1 py-0.2 rounded border shrink-0 ${
                        iface.kind === 'tailscale'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                          : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35'
                      }`}
                    >
                      {iface.kind === 'tailscale' ? 'TS' : 'LAN'}
                    </span>
                    <span className="text-slate-500 truncate max-w-[90px]">{iface.interface}</span>
                  </span>
                  <span>{iface.address}</span>
                </button>
              ))
            ) : (
              <div className="text-xs font-mono text-slate-400">127.0.0.1 (Loopback only)</div>
            )}
          </div>
        </div>
      </div>

      {/* Tailscale Virtual LAN Setup & Verification Panel */}
      {transportMode === 'tailscale' && (
        <div className="rounded-xl border border-emerald-500/30 bg-gradient-to-br from-[#0f171a] to-[#0f131c] p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center shrink-0">
                <Network className="w-4 h-4 text-emerald-400" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  Tailscale Virtual LAN — Remote Team Setup
                  <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/35">
                    Encrypted P2P WireGuard
                  </span>
                </h2>
                <p className="text-xs text-slate-400">
                  Direct encrypted UDP tunnel (~15–40 ms) with native WebSockets &amp; REST — invisible to the public internet, auto-relays on strict Wi-Fi/hotspots.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={handleCheckTailscale}
              disabled={checkingTs}
              className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checkingTs ? 'animate-spin' : ''}`} />
              {checkingTs ? 'Checking...' : 'Detect Tailscale'}
            </button>
          </div>

          {/* Host Tailscale IP / URL input + Save */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-end">
            <div className="lg:col-span-8">
              <label className="text-[11px] text-slate-300 block mb-1">
                Host Tailscale IPv4 or MagicDNS URL (from <code>tailscale ip -4</code> on the Hub laptop)
              </label>
              <input
                value={tailscaleInput}
                onChange={(e) => setTailscaleInput(e.target.value)}
                placeholder={`100.88.12.5 or http://100.88.12.5:${port}`}
                className="w-full px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs font-mono text-emerald-200 focus:border-emerald-500 outline-none"
              />
              {isPlaceholderTs && (
                <div className="text-[11px] text-amber-300/90 mt-1">
                  Enter the Hub host&apos;s real <code>100.x.y.z</code> Tailscale IP above before copying commands below.
                </div>
              )}
            </div>
            <div className="lg:col-span-4 flex gap-2">
              <button
                type="button"
                onClick={() => handleSaveRemoteUrl(tailscaleInput)}
                disabled={savingHubUrl}
                className="flex-1 py-2 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" /> {savingHubUrl ? 'Saving...' : 'Save as Default'}
              </button>
              {tsStatus?.magicDnsUrl && (
                <button
                  type="button"
                  onClick={() => setTailscaleInput(tsStatus.magicDnsUrl)}
                  className="px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-mono text-cyan-300 cursor-pointer"
                  title="Use MagicDNS hostname"
                >
                  MagicDNS
                </button>
              )}
            </div>
          </div>

          {tsStatus && (
            <div className="rounded-lg bg-[#090b10] border border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-3 font-mono">
                <span className={tsStatus.running ? 'text-emerald-400' : 'text-amber-300'}>
                  Status: {tsStatus.backendState}
                </span>
                {tsStatus.tailscaleIp && <span className="text-cyan-300">IP: {tsStatus.tailscaleIp}</span>}
                {tsStatus.magicDnsName && <span className="text-slate-400">DNS: {tsStatus.magicDnsName}</span>}
                {tsStatus.cliInstalled && (
                  <span className="text-slate-400">Online Peers: {tsStatus.onlinePeers}</span>
                )}
              </div>
              {!tsStatus.cliInstalled && (
                <span className="text-[11px] text-slate-400">
                  Install Tailscale from <code className="text-emerald-300">tailscale.com/download</code>
                </span>
              )}
            </div>
          )}

          {/* Quick 2-min checklist + copyable firewall & ping commands */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            <div className="rounded-lg bg-[#090b10] border border-slate-800 p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono text-slate-300">
                  1. Host Firewall Rule (one-time Admin PowerShell)
                </span>
                <button
                  type="button"
                  onClick={() => copyText('fw', firewallCmd)}
                  className="text-[11px] text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 cursor-pointer"
                >
                  {copiedId === 'fw' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />} Copy
                </button>
              </div>
              <pre className="text-[11px] font-mono text-amber-200 overflow-x-auto whitespace-pre-wrap break-all">
                {firewallCmd}
              </pre>
              <div className="text-[11px] text-slate-500">
                Share the Hub machine with teammates in Tailscale Admin Console, then run <code className="text-slate-300">tailscale ip -4</code>.
              </div>
            </div>

            <div className="rounded-lg bg-[#090b10] border border-slate-800 p-3 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-mono text-slate-300">
                  2. Remote Teammates: Verify Direct P2P Speed
                </span>
                <button
                  type="button"
                  onClick={() => copyText('ping', pingCmd)}
                  className="text-[11px] text-emerald-400 hover:text-emerald-300 inline-flex items-center gap-1 cursor-pointer"
                >
                  {copiedId === 'ping' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />} Copy
                </button>
              </div>
              <pre className="text-[11px] font-mono text-emerald-200 overflow-x-auto whitespace-pre-wrap break-all">
                {pingCmd}
              </pre>
              <div className="text-[11px] text-slate-500">
                Look for <code className="text-emerald-300">via &lt;IP&gt;:&lt;PORT&gt;</code> = direct LAN-grade tunnel (~15–40 ms). DERP relay (~40–70 ms) is automatic if blocked.
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Custom URL Input Panel */}
      {transportMode === 'custom' && (
        <div className="rounded-xl border border-slate-800 bg-[#0f131c] p-4 flex flex-col sm:flex-row items-end gap-3">
          <div className="flex-1 w-full">
            <label className="text-xs text-slate-300 block mb-1">
              Custom Hub URL (Tailscale MagicDNS, WireGuard IP, or HTTPS Reverse Proxy)
            </label>
            <input
              value={customUrlInput}
              onChange={(e) => setCustomUrlInput(e.target.value)}
              placeholder={`http://jaswanth-pc.tailnet.ts.net:${port}`}
              className="w-full px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs font-mono text-cyan-200 focus:border-cyan-500 outline-none"
            />
          </div>
          <button
            type="button"
            onClick={() => handleSaveRemoteUrl(customUrlInput)}
            disabled={savingHubUrl}
            className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" /> {savingHubUrl ? 'Saving...' : 'Save Default URL'}
          </button>
        </div>
      )}

      {/* AI Coding Agents: 1-Click Prompt & Self-Onboarding Guide */}
      <div className="rounded-xl border border-violet-500/30 bg-gradient-to-b from-violet-500/8 to-[#0f131c] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-violet-500/15 border border-violet-500/35 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-violet-300" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">
                AI Coding Agents (Claude / Antigravity / Cursor) — 1-Click Onboarding
              </h2>
              <p className="text-xs text-slate-400">
                Paste a pre-filled prompt straight into your teammate&apos;s AI agent (uses your active{' '}
                <code className="text-cyan-300">{activeHubUrl}</code> URL &amp; Join Token), or point any agent at the live{' '}
                <code className="text-violet-300">/api/agent-guide</code> manifest.
              </p>
            </div>
          </div>
          <a
            href={`${window.location.origin}/api/agent-guide`}
            target="_blank"
            rel="noreferrer"
            className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-violet-200 text-[11px] font-mono inline-flex items-center gap-1.5 shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Preview /api/agent-guide
          </a>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() => copyText('prompt-dev', devAgentPrompt)}
            className="px-3.5 py-2.5 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-100 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            {copiedId === 'prompt-dev' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4 text-cyan-300" />}
            Copy Developer Agent Prompt
          </button>

          <button
            type="button"
            onClick={() => copyText('prompt-sup', supAgentPrompt)}
            className="px-3.5 py-2.5 rounded-lg bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/35 text-violet-100 text-xs font-semibold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            {copiedId === 'prompt-sup' ? <Check className="w-4 h-4 text-emerald-400" /> : <ShieldCheck className="w-4 h-4 text-violet-300" />}
            Copy Supervisor Agent Prompt
          </button>

          <button
            type="button"
            onClick={() => copyText('guide-url', agentGuideUrl)}
            className="px-3.5 py-2.5 rounded-lg bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
          >
            {copiedId === 'guide-url' ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4 text-slate-400" />}
            Copy /api/agent-guide URL
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          <span>
            Uses the Agent Name, Role &amp; Skills configured below (ID:{' '}
            <code className="text-cyan-300">{devAgentId}</code>).
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setPreviewPromptKind((k) => (k === 'dev' ? '' : 'dev'))}
              className="text-cyan-400 hover:text-cyan-300 underline cursor-pointer"
            >
              {previewPromptKind === 'dev' ? 'Hide Dev Prompt' : 'Preview Dev Prompt'}
            </button>
            <span className="text-slate-600">·</span>
            <button
              type="button"
              onClick={() => setPreviewPromptKind((k) => (k === 'sup' ? '' : 'sup'))}
              className="text-violet-400 hover:text-violet-300 underline cursor-pointer"
            >
              {previewPromptKind === 'sup' ? 'Hide Supervisor Prompt' : 'Preview Supervisor Prompt'}
            </button>
          </div>
        </div>

        {previewPromptKind && (
          <pre className="p-3 rounded-lg bg-[#090b10] border border-slate-800 text-[11px] font-mono text-slate-200 overflow-x-auto whitespace-pre-wrap max-h-56">
            {previewPromptKind === 'sup' ? supAgentPrompt : devAgentPrompt}
          </pre>
        )}
      </div>

      {/* Method 1: Zero-Dependency CLI Worker on Any Computer */}
      <div className="rounded-xl border border-slate-800 bg-[#0f131c] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center">
              <Terminal className="w-4 h-4 text-cyan-400" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">Option 1: Connect Another Computer via CLI Worker (Zero npm install!)</h2>
              <p className="text-xs text-slate-400">
                Requires only Node.js 22+ on the remote device. Automatically reports OS, CPU, RAM, streams live steps, executes tasks, and talks to peer agents.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => applyRolePreset('dev')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium border cursor-pointer ${
                !isSupervisorWorker
                  ? 'bg-cyan-500/20 text-cyan-200 border-cyan-500/40'
                  : 'bg-slate-900 text-slate-400 border-slate-700 hover:text-slate-200'
              }`}
            >
              Dev Worker Preset
            </button>
            <button
              type="button"
              onClick={() => applyRolePreset('supervisor')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium border inline-flex items-center gap-1 cursor-pointer ${
                isSupervisorWorker
                  ? 'bg-violet-500/20 text-violet-200 border-violet-500/40'
                  : 'bg-slate-900 text-slate-400 border-slate-700 hover:text-slate-200'
              }`}
            >
              <ShieldCheck className="w-3 h-3" /> Supervisor Preset
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Agent Name</label>
            <input
              value={agentName}
              onChange={(e) => setAgentName(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white focus:border-cyan-500 outline-none"
            />
          </div>
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Role</label>
            <input
              value={agentRole}
              onChange={(e) => setAgentRole(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white focus:border-cyan-500 outline-none"
            />
          </div>
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Skills (comma-separated)</label>
            <input
              value={skills}
              onChange={(e) => setSkills(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white focus:border-cyan-500 outline-none"
            />
          </div>
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">Executor Mode</label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white focus:border-cyan-500 outline-none"
            >
              <option value="auto">Auto (AI if key set, else built-in)</option>
              <option value="ai">AI Mode (Gemini / OpenAI / Ollama)</option>
              <option value="command">External Agent CLI Wrapper</option>
              <option value="simulated">Simulated Autonomous Mode</option>
            </select>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={isSupervisorWorker}
            onChange={(e) => setIsSupervisorWorker(e.target.checked)}
            className="accent-violet-500"
          />
          <span>
            Designate as Hub Supervisor (<code>--supervisor</code>) — receives review requests &amp; excluded from worker dispatch
          </span>
        </label>

        {mode === 'command' && (
          <div>
            <label className="text-[11px] text-slate-400 block mb-1">
              External CLI Command Template (supports <code>{'{{PROMPT}}'}</code> and <code>{'{{TASK_FILE}}'}</code>)
            </label>
            <input
              value={customCmd}
              onChange={(e) => setCustomCmd(e.target.value)}
              className="w-full px-3 py-1.5 rounded-lg bg-[#090b10] border border-slate-700 text-xs font-mono text-cyan-200 focus:border-cyan-500 outline-none"
            />
          </div>
        )}

        <div className="space-y-2.5">
          <div className="rounded-lg bg-[#090b10] border border-slate-800 p-3">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-mono text-slate-400">Windows (PowerShell)</span>
              <button
                onClick={() => copyText('ps', psCommand)}
                className="text-[11px] text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedId === 'ps' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />} Copy
              </button>
            </div>
            <pre className="text-[11px] font-mono text-cyan-200 overflow-x-auto whitespace-pre-wrap break-all">{psCommand}</pre>
          </div>

          <div className="rounded-lg bg-[#090b10] border border-slate-800 p-3">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] font-mono text-slate-400">macOS / Linux / Raspberry Pi (Bash / Zsh)</span>
              <button
                onClick={() => copyText('bash', bashCommand)}
                className="text-[11px] text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedId === 'bash' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />} Copy
              </button>
            </div>
            <pre className="text-[11px] font-mono text-emerald-200 overflow-x-auto whitespace-pre-wrap break-all">{bashCommand}</pre>
          </div>
        </div>
      </div>

      {/* Method 2 & 3 Side-by-Side: Browser Agent & Local Demo Swarm */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Browser Agent */}
        <div className="rounded-xl border border-slate-800 bg-[#0f131c] p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center">
                <Globe className="w-4 h-4 text-indigo-400" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-white">Option 2: Zero-Install Browser Device Agent</h2>
                <p className="text-xs text-slate-400">
                  Open on any phone, tablet, or remote teammate laptop over Tailscale or LAN — no Node.js required.
                </p>
              </div>
            </div>
            <div className="rounded-lg bg-[#090b10] border border-slate-800 p-2.5 flex items-center justify-between gap-2">
              <code className="text-[11px] font-mono text-indigo-300 truncate">{browserAgentUrl}</code>
              <button
                onClick={() => copyText('browser', browserAgentUrl)}
                className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer shrink-0"
              >
                {copiedId === 'browser' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              </button>
            </div>
          </div>
          <a
            href={localBrowserAgentUrl}
            target="_blank"
            rel="noreferrer"
            className="w-full py-2.5 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 text-indigo-200 font-semibold text-xs inline-flex items-center justify-center gap-2 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Open Browser Agent in New Tab
          </a>
        </div>

        {/* Local Demo Swarm */}
        <div className="rounded-xl border border-slate-800 bg-[#0f131c] p-5 flex flex-col justify-between space-y-4">
          <div className="space-y-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center">
                <Laptop className="w-4 h-4 text-emerald-400" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-white">Option 3: Launch Local Multi-Agent Swarm</h2>
                <p className="text-xs text-slate-400">
                  Spawns 3 real WebSocket worker processes locally (Architect, Backend, Frontend/QA) to test full orchestration immediately.
                </p>
              </div>
            </div>
            <div className="text-xs font-mono text-slate-400 bg-[#090b10] border border-slate-800 rounded-lg px-3 py-2">
              Managed local workers running: <span className="text-emerald-400 font-semibold">{localWorkers.length}</span>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              onClick={onSpawnDemoSwarm}
              disabled={spawningSwarm}
              className="flex-1 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" /> {spawningSwarm ? 'Starting Workers...' : 'Launch 3 Local Agents'}
            </button>
            {localWorkers.length > 0 && (
              <button
                onClick={onStopDemoSwarm}
                className="px-4 py-2.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-200 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Square className="w-3.5 h-3.5" /> Stop All
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
