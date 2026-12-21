import React, { useState } from 'react';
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
  Shield
} from 'lucide-react';

export default function ConnectDeviceView({
  network,
  settings,
  localWorkers,
  onSpawnDemoSwarm,
  onStopDemoSwarm,
  spawningSwarm,
  onToast
}) {
  const [agentName, setAgentName] = useState('Remote-Worker-01');
  const [agentRole, setAgentRole] = useState('Fullstack Device Agent');
  const [skills, setSkills] = useState('backend,frontend,testing');
  const [mode, setMode] = useState('auto');
  const [customCmd, setCustomCmd] = useState('gemini -p "{{PROMPT}}"');
  const [copiedId, setCopiedId] = useState('');

  const hubUrl = network?.primaryLanUrl || window.location.origin;
  const token = settings?.hub_token || '';
  const browserAgentUrl = `${hubUrl}/agent?token=${encodeURIComponent(token)}`;
  const localBrowserAgentUrl = `${window.location.origin}/agent?token=${encodeURIComponent(token)}`;

  const modeFlag = mode === 'command' ? ` --mode command --cmd "${customCmd}"` : ` --mode ${mode}`;
  const commonFlags = `--hub ${hubUrl} --token ${token} --name "${agentName}" --role "${agentRole}" --skills "${skills}"${modeFlag}`;

  const psCommand = `irm ${hubUrl}/worker.mjs -OutFile worker.mjs; node worker.mjs ${commonFlags}`;
  const bashCommand = `curl -s ${hubUrl}/worker.mjs -o worker.mjs && node worker.mjs ${commonFlags}`;

  function copyText(id, text) {
    navigator.clipboard.writeText(text);
    setCopiedId(id);
    onToast('Copied to clipboard');
    setTimeout(() => setCopiedId(''), 1800);
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-lg font-bold text-white flex items-center gap-2">
          <Radio className="w-5 h-5 text-cyan-400" />
          Connect Agents Across Multiple Devices
        </h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Run agents on any Windows, macOS, Linux, Raspberry Pi, cloud server, or browser tab over your Wi-Fi/LAN or Tailscale network.
        </p>
      </div>

      {/* Hub Network Info Bar */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5">
        <div className="rounded-xl border border-slate-800 bg-[#0f131c] p-4">
          <div className="text-[11px] font-mono uppercase text-slate-500">Hub LAN Address</div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <code className="text-sm text-cyan-300 font-semibold truncate">{hubUrl}</code>
            <button
              onClick={() => copyText('hub', hubUrl)}
              className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
            >
              {copiedId === 'hub' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Host: {network?.hostname || 'localhost'} · Port {network?.port || 4800}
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
              className="p-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 cursor-pointer"
            >
              {copiedId === 'token' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Required for remote WebSocket authentication</div>
        </div>

        <div className="rounded-xl border border-slate-800 bg-[#0f131c] p-4">
          <div className="text-[11px] font-mono uppercase text-slate-500">All Detected Network IPs</div>
          <div className="mt-1 space-y-1 max-h-14 overflow-y-auto">
            {(network?.interfaces || []).length > 0 ? (
              network.interfaces.map((iface) => (
                <div key={iface.address} className="text-xs font-mono text-slate-300 flex justify-between">
                  <span className="text-slate-500 truncate max-w-[110px]">{iface.interface}</span>
                  <span>{iface.address}</span>
                </div>
              ))
            ) : (
              <div className="text-xs font-mono text-slate-400">127.0.0.1 (Loopback only)</div>
            )}
          </div>
        </div>
      </div>

      {/* Method 1: Zero-Dependency CLI Worker on Any Computer */}
      <div className="rounded-xl border border-slate-800 bg-[#0f131c] p-5 space-y-4">
        <div className="flex items-start justify-between gap-3">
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
                <p className="text-xs text-slate-400">Open on any phone, tablet, laptop, or second browser tab — no Node.js required.</p>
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
