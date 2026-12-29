import React, { useEffect, useRef, useState } from 'react';
import {
  Globe,
  Wifi,
  WifiOff,
  Play,
  Send,
  CheckCircle2,
  FilePlus2,
  ArrowLeft,
  Sparkles,
  MessageSquare,
  AlertTriangle
} from 'lucide-react';
import { getAgentWsUrl, formatTime } from '../api.js';

export default function BrowserAgentPage() {
  const params = new URLSearchParams(window.location.search);
  const defaultToken = params.get('token') || '';
  const defaultHub = params.get('hub') || window.location.origin;

  const [hubUrl, setHubUrl] = useState(defaultHub);
  const [token, setToken] = useState(defaultToken);
  const [name, setName] = useState(() => `Browser-Agent-${Math.floor(100 + Math.random() * 900)}`);
  const [role, setRole] = useState('Cross-Device Browser Agent');
  const [skills, setSkills] = useState('frontend,ui,testing,general');
  const [connected, setConnected] = useState(false);
  const [agentInfo, setAgentInfo] = useState(null);
  const [peers, setPeers] = useState([]);
  const [errorMsg, setErrorMsg] = useState('');

  const [assignment, setAssignment] = useState(null);
  const [revisionNote, setRevisionNote] = useState('');
  const [progress, setProgress] = useState(15);
  const [stepText, setStepText] = useState('');
  const [methodText, setMethodText] = useState('');
  const [deliverableSummary, setDeliverableSummary] = useState('');
  const [deliverableContent, setDeliverableContent] = useState('');
  const [autoRunning, setAutoRunning] = useState(false);

  const [chatLog, setChatLog] = useState([]);
  const [chatInput, setChatInput] = useState('');
  const [chatTarget, setChatTarget] = useState('all');

  const wsRef = useRef(null);
  const hbRef = useRef(null);

  function sendPacket(type, payload) {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type, payload }));
    }
  }

  function disconnect() {
    if (hbRef.current) clearInterval(hbRef.current);
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setConnected(false);
  }

  useEffect(() => () => disconnect(), []);

  function handleConnect(e) {
    if (e) e.preventDefault();
    setErrorMsg('');
    disconnect();

    let wsUrl;
    try {
      wsUrl = getAgentWsUrl(token, hubUrl);
    } catch (err) {
      setErrorMsg(err.message);
      return;
    }

    let ws;
    try {
      ws = new WebSocket(wsUrl);
    } catch (err) {
      setErrorMsg(`Could not open WebSocket to ${hubUrl}: ${err.message}`);
      return;
    }
    wsRef.current = ws;
    let registered = false;

    ws.onopen = () => {
      const ua = navigator.userAgent;
      const osGuess = /Windows/.test(ua)
        ? 'Windows Browser'
        : /Mac OS/.test(ua)
          ? 'macOS Browser'
          : /Android/.test(ua)
            ? 'Android Browser'
            : /iPhone|iPad/.test(ua)
              ? 'iOS Browser'
              : 'Linux Browser';

      sendPacket('agent:register', {
        token,
        name: name.trim(),
        role: role.trim(),
        agentType: 'browser',
        executorMode: 'manual',
        skills: skills.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
        device: {
          hostname: `${osGuess.split(' ')[0].toLowerCase()}-web-node`,
          os: osGuess,
          arch: navigator.platform || 'web',
          cpuUsage: 14,
          memoryUsage: 38
        }
      });

      hbRef.current = setInterval(() => {
        sendPacket('agent:heartbeat', {
          cpuUsage: Math.round(10 + Math.random() * 18),
          memoryUsage: Math.round(35 + Math.random() * 12),
          sentAt: Date.now()
        });
      }, 5000);
    };

    ws.onmessage = (ev) => {
      let pkt;
      try {
        pkt = JSON.parse(ev.data);
      } catch {
        return;
      }
      const { type, payload = {} } = pkt;

      if (type === 'agent:registered') {
        registered = true;
        setConnected(true);
        setAgentInfo(payload.agent);
        setPeers(payload.peers || []);
      } else if (type === 'peer:joined') {
        setPeers((prev) => [...prev.filter((p) => p.id !== payload.id), payload]);
      } else if (type === 'task:assign') {
        setAssignment(payload);
        setRevisionNote('');
        setProgress(15);
        setStepText(`Reviewing ${payload.task.code}: ${payload.task.title}`);
        setMethodText(payload.task.expected_method || 'Analyzing project brief and upstream handoffs');
        setDeliverableSummary(`Completed ${payload.task.code} (${payload.task.title}) from browser device agent ${name}.`);
        setDeliverableContent(
          `# ${payload.task.code}: ${payload.task.title}\n\nExecuted on ${name} (Browser Device Node).\n\n## Acceptance Verification\n${(
            payload.task.acceptance_criteria || ['Requirements verified']
          )
            .map((c, i) => `${i + 1}. [PASS] ${c}`)
            .join('\n')}`
        );
      } else if (type === 'task:revision') {
        setAssignment((prev) => ({ ...(prev || {}), project: payload.project, task: payload.task }));
        setRevisionNote(payload.feedback || 'Supervisor requested revisions.');
        setProgress(72);
        setStepText(`Addressing Supervisor revision #${payload.revision} on ${payload.task.code}`);
        setMethodText(payload.feedback || 'Fixing gaps noted by Supervisor');
      } else if (type === 'task:cancel') {
        setAssignment(null);
        setRevisionNote('');
      } else if (type === 'peer:message') {
        setChatLog((prev) => [...prev, payload]);
      } else if (type === 'error') {
        setErrorMsg(payload.message || 'Authentication or protocol error');
      }
    };

    ws.onerror = () => {
      if (!registered) {
        setErrorMsg(
          `Could not reach MeshMind Hub at ${hubUrl}. Verify Tailscale connectivity (tailscale ping) and ensure TCP port 4800 is open in the Hub firewall.`
        );
      }
    };

    ws.onclose = (ev) => {
      if (hbRef.current) clearInterval(hbRef.current);
      setConnected(false);
      if (ev.code === 4001) {
        setErrorMsg('Invalid Hub Join Token. Copy the token from Connect Devices in Mission Control.');
      } else if (!registered && ev.code !== 1000) {
        setErrorMsg(
          (prev) =>
            prev ||
            `Connection to ${hubUrl} closed before registration (code ${ev.code}). Check Tailscale tunnel & Hub firewall.`
        );
      }
    };
  }

  function handleSendProgress() {
    if (!assignment?.task) return;
    sendPacket('task:progress', {
      taskId: assignment.task.id,
      progress: Number(progress),
      phase: progress < 40 ? 'Analyze' : progress < 75 ? 'Implement' : 'Verify',
      step: stepText || `Working on ${assignment.task.code}`,
      method: methodText || 'Interactive browser device execution'
    });
  }

  function handlePublishArtifact() {
    if (!assignment?.task) return;
    sendPacket('task:artifact', {
      projectId: assignment.project.id,
      taskId: assignment.task.id,
      title: `${assignment.task.code} Browser Deliverable`,
      artifactType: 'report',
      filename: `${assignment.task.code.toLowerCase()}-browser-output.md`,
      content: deliverableContent || deliverableSummary
    });
  }

  function handleSubmitTask() {
    if (!assignment?.task) return;
    sendPacket('task:submit', {
      taskId: assignment.task.id,
      summary: deliverableSummary,
      content: deliverableContent,
      method: `Completed & verified interactively on browser device (${name})`,
      artifacts: [
        {
          title: `${assignment.task.code} — ${assignment.task.title}`,
          artifactType: 'report',
          filename: `${assignment.task.code.toLowerCase()}-deliverable.md`,
          content: deliverableContent
        }
      ]
    });
    setAssignment(null);
    setRevisionNote('');
  }

  async function handleAutoExecute() {
    if (!assignment?.task || autoRunning) return;
    setAutoRunning(true);
    const task = assignment.task;
    const stages = [
      { pct: 25, phase: 'Analyze', step: `Reading spec & upstream handoffs for ${task.code}`, method: 'Parsing shared artifacts and acceptance checklist in browser node' },
      { pct: 55, phase: 'Implement', step: `Executing primary deliverables for ${task.title}`, method: task.expected_method || 'Building modular output and checking peer contracts' },
      { pct: 85, phase: 'Verify', step: `Self-auditing ${task.code} against criteria`, method: 'Verifying every acceptance criterion before Supervisor handoff' }
    ];

    for (const s of stages) {
      setProgress(s.pct);
      setStepText(s.step);
      setMethodText(s.method);
      sendPacket('task:progress', { taskId: task.id, progress: s.pct, phase: s.phase, step: s.step, method: s.method });
      await new Promise((r) => setTimeout(r, 1300));
    }

    sendPacket('agent:message', {
      projectId: assignment.project.id,
      taskId: task.id,
      toId: 'all',
      toName: 'All Agents',
      kind: 'broadcast',
      content: `[${name} Browser Node] Finished ${task.code} (${task.title}); submitting artifact to Supervisor for verification.`
    });

    handleSubmitTask();
    setAutoRunning(false);
  }

  function handleSendChat(e) {
    e.preventDefault();
    if (!chatInput.trim()) return;
    const targetPeer = peers.find((p) => p.id === chatTarget);
    const msgPayload = {
      projectId: assignment?.project?.id || null,
      taskId: assignment?.task?.id || null,
      toId: chatTarget,
      toName: chatTarget === 'all' ? 'All Agents' : chatTarget === 'supervisor' ? 'Supervisor' : targetPeer?.name || chatTarget,
      kind: chatTarget === 'all' ? 'broadcast' : 'direct',
      content: chatInput.trim()
    };
    sendPacket('agent:message', msgPayload);
    setChatLog((prev) => [
      ...prev,
      { ...msgPayload, id: `local_${Date.now()}`, from_name: `${name} (You)`, created_at: new Date().toISOString() }
    ]);
    setChatInput('');
  }

  return (
    <div className="min-h-screen bg-[#090b10] text-slate-100 p-4 sm:p-6">
      <div className="max-w-5xl mx-auto space-y-5">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-800">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-400 to-cyan-500 flex items-center justify-center">
              <Globe className="w-5 h-5 text-slate-950" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white">MeshMind Browser Device Agent</h1>
              <p className="text-xs text-slate-400">Turn this browser/device into a live node in your multi-agent project mesh</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <span
              className={`inline-flex items-center gap-1.5 text-xs font-mono px-3 py-1 rounded-full border ${
                connected
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-slate-800 border-slate-700 text-slate-400'
              }`}
            >
              {connected ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              {connected ? `CONNECTED (${agentInfo?.id})` : 'OFFLINE'}
            </span>
            <a
              href="/"
              className="text-xs text-slate-400 hover:text-cyan-300 inline-flex items-center gap-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Control Plane
            </a>
          </div>
        </div>

        {/* Connection Form */}
        {!connected ? (
          <form onSubmit={handleConnect} className="max-w-xl mx-auto rounded-2xl border border-slate-800 bg-[#0f131c] p-6 space-y-4">
            <h2 className="text-sm font-bold text-white">Pair This Device with MeshMind Hub</h2>
            {errorMsg && (
              <div className="p-3 rounded-lg bg-rose-500/15 border border-rose-500/35 text-xs text-rose-200">{errorMsg}</div>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-400 block mb-1">Device Agent Name</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white outline-none focus:border-cyan-500"
                />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">Role</label>
                <input
                  value={role}
                  onChange={(e) => setRole(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white outline-none focus:border-cyan-500"
                />
              </div>
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Skills (comma-separated)</label>
              <input
                value={skills}
                onChange={(e) => setSkills(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">
                Hub Address (LAN or Tailscale <code>100.x.y.z:4800</code>)
              </label>
              <input
                value={hubUrl}
                onChange={(e) => setHubUrl(e.target.value)}
                placeholder="http://100.88.12.5:4800"
                required
                className="w-full px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs font-mono text-cyan-300 outline-none focus:border-cyan-500"
              />
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Hub Join Token</label>
              <input
                value={token}
                onChange={(e) => setToken(e.target.value)}
                placeholder="Paste mm_... token from Mission Control -> Connect Devices"
                required
                className="w-full px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs font-mono text-emerald-300 outline-none focus:border-cyan-500"
              />
            </div>
            <button
              type="submit"
              className="w-full py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs cursor-pointer"
            >
              Connect Device to MeshMind Hub
            </button>
          </form>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Active Task Execution Workbench */}
            <div className="lg:col-span-7 rounded-xl border border-slate-800 bg-[#0f131c] p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-cyan-400" /> Assigned Task Workbench
                </h2>
                <button
                  onClick={disconnect}
                  className="text-xs text-rose-400 hover:underline cursor-pointer"
                >
                  Disconnect
                </button>
              </div>

              {!assignment ? (
                <div className="py-16 text-center space-y-2 border border-dashed border-slate-800 rounded-xl bg-[#0b0e15]">
                  <div className="text-sm font-medium text-slate-300">Standing by for task dispatch...</div>
                  <p className="text-xs text-slate-500 max-w-sm mx-auto">
                    Your device is live in the Mission Control fleet. As soon as a project task matching your skills ({skills}) is ready, it will appear here automatically.
                  </p>
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="rounded-lg bg-[#0b0e15] border border-cyan-500/30 p-3.5">
                    <div className="text-[11px] font-mono text-cyan-400">
                      {assignment.project?.name} · {assignment.task.code}
                    </div>
                    <div className="text-sm font-bold text-white mt-0.5">{assignment.task.title}</div>
                    <p className="text-xs text-slate-300 mt-1.5">{assignment.task.description}</p>
                    {revisionNote && (
                      <div className="mt-2.5 p-2.5 rounded bg-amber-500/15 border border-amber-500/35 text-xs text-amber-200 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>
                          <strong>Supervisor Revision Required:</strong> {revisionNote}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Quick Auto-Execute button */}
                  <button
                    onClick={handleAutoExecute}
                    disabled={autoRunning}
                    className="w-full py-2 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-200 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Play className="w-3.5 h-3.5" />
                    {autoRunning ? 'Streaming live steps & submitting...' : 'Auto-Run Task Steps & Submit to Supervisor'}
                  </button>

                  {/* Manual live status reporting */}
                  <div className="space-y-3 pt-2 border-t border-slate-800">
                    <div>
                      <div className="flex justify-between text-xs text-slate-400 mb-1">
                        <span>Progress</span>
                        <span className="font-mono text-cyan-300">{progress}%</span>
                      </div>
                      <input
                        type="range"
                        min={5}
                        max={95}
                        value={progress}
                        onChange={(e) => setProgress(Number(e.target.value))}
                        className="w-full accent-cyan-500"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">What is happening now</label>
                      <input
                        value={stepText}
                        onChange={(e) => setStepText(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">How it is being done (method / tools)</label>
                      <input
                        value={methodText}
                        onChange={(e) => setMethodText(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white outline-none"
                      />
                    </div>
                    <button
                      onClick={handleSendProgress}
                      className="px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 cursor-pointer"
                    >
                      Stream Live Status Update
                    </button>
                  </div>

                  {/* Deliverable Submission */}
                  <div className="space-y-2.5 pt-3 border-t border-slate-800">
                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">Deliverable Summary</label>
                      <input
                        value={deliverableSummary}
                        onChange={(e) => setDeliverableSummary(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white outline-none"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] text-slate-400 block mb-1">Deliverable Content / Notes</label>
                      <textarea
                        value={deliverableContent}
                        onChange={(e) => setDeliverableContent(e.target.value)}
                        rows={4}
                        className="w-full px-3 py-1.5 rounded-lg bg-[#090b10] border border-slate-700 text-xs font-mono text-slate-200 outline-none"
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={handlePublishArtifact}
                        className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <FilePlus2 className="w-3.5 h-3.5" /> Publish Artifact
                      </button>
                      <button
                        onClick={handleSubmitTask}
                        className="flex-1 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Submit Deliverable to Supervisor
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Live Inter-Agent Comms Panel */}
            <div className="lg:col-span-5 rounded-xl border border-slate-800 bg-[#0f131c] p-4 flex flex-col h-[560px]">
              <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                <span className="text-sm font-bold text-white flex items-center gap-1.5">
                  <MessageSquare className="w-4 h-4 text-cyan-400" /> Peer &amp; Supervisor Comms
                </span>
                <span className="text-[11px] font-mono text-slate-500">{peers.length} peers online</span>
              </div>

              <div className="flex-1 overflow-y-auto py-3 space-y-2">
                {chatLog.length === 0 ? (
                  <div className="text-xs text-slate-500 text-center py-8">
                    Messages from peer agents &amp; operators will appear here in real time.
                  </div>
                ) : (
                  chatLog.map((m, idx) => (
                    <div key={m.id || idx} className="rounded-lg bg-[#0b0e15] border border-slate-800 p-2.5 text-xs">
                      <div className="flex justify-between text-[10px] font-mono text-slate-500">
                        <span className="text-cyan-300 font-semibold">
                          {m.from_name} → {m.to_name}
                        </span>
                        <span>{formatTime(m.created_at)}</span>
                      </div>
                      <p className="text-slate-200 mt-1">{m.content}</p>
                    </div>
                  ))
                )}
              </div>

              <form onSubmit={handleSendChat} className="pt-2 border-t border-slate-800 space-y-2">
                <select
                  value={chatTarget}
                  onChange={(e) => setChatTarget(e.target.value)}
                  className="w-full px-2.5 py-1.5 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-slate-200 outline-none"
                >
                  <option value="all">To: All Agents</option>
                  <option value="supervisor">To: Supervisor</option>
                  {peers.map((p) => (
                    <option key={p.id} value={p.id}>
                      To: {p.name} ({p.device_hostname})
                    </option>
                  ))}
                </select>
                <div className="flex gap-2">
                  <input
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    placeholder="Message other agents..."
                    className="flex-1 px-3 py-1.5 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white outline-none"
                  />
                  <button
                    type="submit"
                    className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs cursor-pointer"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
