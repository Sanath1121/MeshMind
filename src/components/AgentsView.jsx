import React, { useMemo, useState } from 'react';
import {
  Cpu,
  Monitor,
  Terminal,
  Globe,
  Send,
  Trash2,
  Clock,
  Activity,
  FileCode2,
  Wrench,
  Radio
} from 'lucide-react';
import { STATUS_STYLES, apiFetch, formatTime, timeAgo } from '../api.js';

export default function AgentsView({
  project,
  agents,
  tasks,
  activities,
  artifacts,
  settings = {},
  selectedAgentId,
  onSelectAgent,
  onNavigate,
  onToast
}) {
  const [directMsg, setDirectMsg] = useState('');
  const [sending, setSending] = useState(false);

  const selectedAgent = agents.find((a) => a.id === selectedAgentId) || agents[0] || null;
  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const agentActivities = useMemo(() => {
    if (!selectedAgent) return [];
    return activities.filter((a) => a.agent_id === selectedAgent.id).reverse();
  }, [activities, selectedAgent]);

  const agentArtifacts = useMemo(() => {
    if (!selectedAgent) return [];
    return artifacts.filter((a) => a.agent_id === selectedAgent.id);
  }, [artifacts, selectedAgent]);

  async function handleSendDirect(e) {
    e.preventDefault();
    if (!selectedAgent || !directMsg.trim()) return;
    setSending(true);
    try {
      await apiFetch('/api/messages', {
        method: 'POST',
        body: {
          projectId: project?.id || null,
          taskId: selectedAgent.current_task_id || null,
          toId: selectedAgent.id,
          kind: 'directive',
          content: directMsg.trim()
        }
      });
      setDirectMsg('');
      onToast(`Directive sent to ${selectedAgent.name}`);
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setSending(false);
    }
  }

  async function handleRemoveAgent(agent) {
    try {
      await apiFetch(`/api/agents/${agent.id}`, { method: 'DELETE' });
      onToast(`Removed ${agent.name}`);
    } catch (err) {
      onToast(err.message, 'error');
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white flex items-center gap-2">
            <Cpu className="w-5 h-5 text-cyan-400" />
            Distributed Agent Fleet &amp; Live Execution Trace
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Inspect every connected device&apos;s health, active assignment, exact step-by-step execution method, and direct messaging.
          </p>
        </div>
        <button
          onClick={() => onNavigate('connect')}
          className="px-3.5 py-2 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Radio className="w-3.5 h-3.5" /> Connect Another Device
        </button>
      </div>

      {agents.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-800 bg-[#0f131c] p-12 text-center">
          <p className="text-sm text-slate-400">No device agents have connected to this Hub yet.</p>
          <button
            onClick={() => onNavigate('connect')}
            className="mt-3 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs cursor-pointer"
          >
            Go to Connect Devices
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
          {/* Left Fleet Roster */}
          <div className="xl:col-span-5 space-y-2.5">
            {agents.map((agent) => {
              const selected = selectedAgent?.id === agent.id;
              const currentTask = agent.current_task_id ? taskById.get(agent.current_task_id) : null;
              const TypeIcon = agent.agent_type === 'browser' ? Globe : agent.agent_type === 'local-demo' ? Monitor : Terminal;
              return (
                <div
                  key={agent.id}
                  onClick={() => onSelectAgent(agent.id)}
                  className={`rounded-xl border p-4 cursor-pointer transition-all ${
                    selected
                      ? 'bg-[#121a2a] border-cyan-500/50 shadow-lg'
                      : 'bg-[#0f131c] border-slate-800 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-slate-800/90 border border-slate-700 flex items-center justify-center shrink-0">
                        <TypeIcon className="w-4 h-4 text-cyan-400" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-sm font-semibold text-white truncate">{agent.name}</span>
                          {settings?.supervisor_agent_id === agent.id && (
                            <span className="text-[9px] font-mono uppercase px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-300 border border-violet-500/40 shrink-0">
                              SUPERVISOR
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">{agent.role}</div>
                      </div>
                    </div>
                    <span className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded-full border shrink-0 ${STATUS_STYLES[agent.status]}`}>
                      {agent.status}
                    </span>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 text-[11px] font-mono text-slate-400">
                    <div className="truncate">Host: {agent.device_hostname}</div>
                    <div className="truncate text-right">IP: {agent.device_ip || 'local'}</div>
                    <div className="truncate">OS: {agent.device_os}</div>
                    <div className="text-right">
                      CPU {Math.round(agent.cpu_usage || 0)}% · RAM {Math.round(agent.memory_usage || 0)}%
                    </div>
                  </div>

                  <div className="mt-2.5 flex flex-wrap gap-1">
                    {(agent.skills || []).map((s) => (
                      <span key={s} className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-300 border border-slate-700/70">
                        {s}
                      </span>
                    ))}
                  </div>

                  <div className="mt-3 pt-2.5 border-t border-slate-800/80 text-xs">
                    <div className="text-slate-200 truncate">
                      {currentTask ? `${currentTask.code}: ${agent.current_action}` : agent.current_action}
                    </div>
                    <div className="text-[11px] text-slate-500 truncate mt-0.5">
                      How: {agent.current_method}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Right Deep Inspector */}
          <div className="xl:col-span-7">
            {selectedAgent && (
              <div className="rounded-xl border border-slate-800 bg-[#0f131c] p-5 space-y-5 sticky top-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-base font-bold text-white">{selectedAgent.name}</h2>
                      <span className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded-full border ${STATUS_STYLES[selectedAgent.status]}`}>
                        {selectedAgent.status}
                      </span>
                      <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded bg-slate-800 text-slate-300">
                        mode: {selectedAgent.executor_mode}
                      </span>
                    </div>
                    <div className="text-xs font-mono text-slate-400 mt-1">
                      {selectedAgent.device_hostname} · {selectedAgent.device_os} · {selectedAgent.device_ip} · Heartbeat {timeAgo(selectedAgent.last_heartbeat)}
                    </div>
                  </div>
                  <button
                    onClick={() => handleRemoveAgent(selectedAgent)}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 text-xs inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remove
                  </button>
                </div>

                {/* Live State Box */}
                <div className="rounded-xl bg-[#0a0d14] border border-cyan-500/25 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono uppercase tracking-wider text-cyan-400">
                      Live Agent Operation Snapshot
                    </span>
                    <span className="text-xs font-mono text-slate-400">
                      {selectedAgent.tasks_completed} tasks completed · {selectedAgent.latency_ms || 0}ms ping
                    </span>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="rounded-lg bg-[#0f131c] border border-slate-800 p-3">
                      <div className="text-[10px] font-mono uppercase text-slate-500">What Is Happening Now</div>
                      <div className="text-xs text-white font-medium mt-1">{selectedAgent.current_action}</div>
                    </div>
                    <div className="rounded-lg bg-[#0f131c] border border-slate-800 p-3">
                      <div className="text-[10px] font-mono uppercase text-cyan-500/80 flex items-center gap-1">
                        <Wrench className="w-3 h-3" /> How It Is Being Done
                      </div>
                      <div className="text-xs text-slate-300 mt-1">{selectedAgent.current_method}</div>
                    </div>
                  </div>
                </div>

                {/* Direct Operator Message to This Device Agent */}
                <form onSubmit={handleSendDirect} className="flex gap-2">
                  <input
                    value={directMsg}
                    onChange={(e) => setDirectMsg(e.target.value)}
                    placeholder={`Send direct instruction to ${selectedAgent.name} on ${selectedAgent.device_hostname}...`}
                    disabled={selectedAgent.status === 'offline'}
                    className="flex-1 px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white focus:border-cyan-500 outline-none disabled:opacity-50"
                  />
                  <button
                    type="submit"
                    disabled={sending || selectedAgent.status === 'offline' || !directMsg.trim()}
                    className="px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
                  >
                    <Send className="w-3.5 h-3.5" /> Send
                  </button>
                </form>

                {/* Step-by-Step Execution Trace */}
                <div>
                  <div className="flex items-center justify-between mb-2">
                    <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-cyan-400" /> Step-by-Step Execution Trace
                    </span>
                    <span className="text-[11px] font-mono text-slate-500">{agentActivities.length} steps</span>
                  </div>
                  <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                    {agentActivities.length === 0 ? (
                      <div className="text-xs text-slate-500 py-6 text-center rounded-lg border border-slate-800 bg-[#0b0e15]">
                        No execution steps recorded for this agent yet.
                      </div>
                    ) : (
                      agentActivities.map((act) => (
                        <div key={act.id} className="rounded-lg bg-[#0b0e15] border border-slate-800/80 p-3 text-xs">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300">
                                {act.phase}
                              </span>
                              {act.progress !== null && act.progress !== undefined && (
                                <span className="text-[10px] font-mono text-slate-400">{act.progress}%</span>
                              )}
                            </div>
                            <span className="text-[10px] font-mono text-slate-500 inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" /> {formatTime(act.created_at)}
                            </span>
                          </div>
                          <div className="text-slate-100 font-medium mt-1.5">{act.summary}</div>
                          {act.method && (
                            <div className="text-[11px] text-slate-400 mt-1 flex items-start gap-1.5">
                              <FileCode2 className="w-3.5 h-3.5 text-cyan-500/70 shrink-0 mt-0.5" />
                              <span>{act.method}</span>
                            </div>
                          )}
                          {act.details && (
                            <pre className="mt-2 p-2 rounded bg-[#07090e] text-[11px] font-mono text-slate-400 overflow-x-auto whitespace-pre-wrap max-h-36">
                              {act.details}
                            </pre>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Artifacts Produced by Agent */}
                {agentArtifacts.length > 0 && (
                  <div>
                    <div className="text-xs font-semibold text-white mb-2">
                      Artifacts Published by {selectedAgent.name} ({agentArtifacts.length})
                    </div>
                    <div className="space-y-1.5">
                      {agentArtifacts.map((art) => (
                        <details key={art.id} className="rounded-lg bg-[#0b0e15] border border-slate-800 p-2.5 text-xs">
                          <summary className="cursor-pointer text-emerald-300 font-medium">
                            {art.title} <span className="text-slate-500 font-mono">({art.filename || art.artifact_type})</span>
                          </summary>
                          <pre className="mt-2 p-2 rounded bg-[#07090e] text-[11px] font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap max-h-48">
                            {art.content}
                          </pre>
                        </details>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
