import React, { useMemo, useState } from 'react';
import {
  MessageSquare,
  Send,
  ArrowRight,
  ShieldCheck,
  User,
  Bot,
  AlertTriangle,
  Share2,
  Filter
} from 'lucide-react';
import { apiFetch, formatTime } from '../api.js';

const KIND_STYLES = {
  handoff: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  review: 'bg-violet-500/15 text-violet-300 border-violet-500/35',
  directive: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35',
  question: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  answer: 'bg-teal-500/15 text-teal-300 border-teal-500/35',
  alert: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
  broadcast: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/35',
  direct: 'bg-slate-800 text-slate-300 border-slate-700'
};

export default function CommsView({ project, messages, agents, tasks, settings = {}, onToast }) {
  const [filterKind, setFilterKind] = useState('all');
  const [toId, setToId] = useState('all');
  const [msgKind, setMsgKind] = useState('directive');
  const [content, setContent] = useState('');
  const [sending, setSending] = useState(false);

  const taskById = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);
  const designatedSupervisor = useMemo(
    () => agents.find((a) => a.id === settings?.supervisor_agent_id) || null,
    [agents, settings?.supervisor_agent_id]
  );

  const filtered = useMemo(() => {
    if (filterKind === 'all') return messages;
    if (filterKind === 'a2a') return messages.filter((m) => m.from_type === 'agent');
    if (filterKind === 'supervisor') return messages.filter((m) => m.from_type === 'supervisor');
    return messages.filter((m) => m.kind === filterKind);
  }, [messages, filterKind]);

  // Compute communication pairs summary
  const commPairs = useMemo(() => {
    const counts = new Map();
    for (const m of messages) {
      const key = `${m.from_name} → ${m.to_name}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);
  }, [messages]);

  async function handleSend(e) {
    e.preventDefault();
    if (!content.trim()) return;
    setSending(true);
    try {
      await apiFetch('/api/messages', {
        method: 'POST',
        body: {
          projectId: project?.id || null,
          toId,
          kind: msgKind,
          content: content.trim()
        }
      });
      setContent('');
      onToast(toId === 'all' ? 'Broadcast delivered to all connected devices' : 'Directive sent to device agent');
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white flex items-center gap-2">
            <MessageSquare className="w-5 h-5 text-cyan-400" />
            Inter-Agent Communication Bus &amp; Handoffs
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Live protocol stream of agent-to-agent coordination, automatic dependency handoffs, Supervisor course-corrections, and operator directives.
          </p>
        </div>

        <div className="flex items-center gap-1.5 bg-[#0f131c] border border-slate-800 rounded-lg p-1">
          <Filter className="w-3.5 h-3.5 text-slate-500 ml-1.5" />
          {[
            { id: 'all', label: 'All' },
            { id: 'a2a', label: 'Agent-to-Agent' },
            { id: 'handoff', label: 'Handoffs' },
            { id: 'review', label: 'Reviews' },
            { id: 'alert', label: 'Alerts' }
          ].map((f) => (
            <button
              key={f.id}
              onClick={() => setFilterKind(f.id)}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                filterKind === f.id ? 'bg-cyan-500/20 text-cyan-200' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>
      </div>

      {/* Active Communication Channels Strip */}
      {commPairs.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {commPairs.map(([pair, count]) => (
            <div
              key={pair}
              className="px-2.5 py-1 rounded-full bg-[#0f131c] border border-slate-800 text-[11px] font-mono text-slate-300 inline-flex items-center gap-2"
            >
              <Share2 className="w-3 h-3 text-cyan-400" />
              <span>{pair}</span>
              <span className="px-1.5 py-0.2 rounded bg-slate-800 text-cyan-300">{count}</span>
            </div>
          ))}
        </div>
      )}

      {/* Message Stream */}
      <div className="rounded-xl border border-slate-800 bg-[#0f131c] flex flex-col h-[540px]">
        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {filtered.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-slate-500">
              No messages matching this filter yet. Connect agents or send a directive below.
            </div>
          ) : (
            filtered.map((msg) => {
              const task = msg.task_id ? taskById.get(msg.task_id) : null;
              const SenderIcon =
                msg.from_type === 'supervisor'
                  ? ShieldCheck
                  : msg.from_type === 'human'
                    ? User
                    : msg.kind === 'alert'
                      ? AlertTriangle
                      : Bot;
              const iconColor =
                msg.from_type === 'supervisor'
                  ? 'text-violet-400 bg-violet-500/15 border-violet-500/30'
                  : msg.from_type === 'human'
                    ? 'text-cyan-300 bg-cyan-500/15 border-cyan-500/30'
                    : msg.kind === 'alert'
                      ? 'text-rose-400 bg-rose-500/15 border-rose-500/30'
                      : 'text-emerald-300 bg-emerald-500/15 border-emerald-500/30';

              return (
                <div
                  key={msg.id}
                  className="rounded-xl border border-slate-800/80 bg-[#0b0e15] p-3.5 hover:border-slate-700 transition-colors"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`w-6 h-6 rounded-md border flex items-center justify-center ${iconColor}`}>
                        <SenderIcon className="w-3.5 h-3.5" />
                      </span>
                      <span className="text-xs font-semibold text-white">{msg.from_name}</span>
                      <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
                      <span className="text-xs font-medium text-cyan-300">{msg.to_name}</span>
                      <span className={`text-[10px] font-mono uppercase px-1.5 py-0.5 rounded border ${KIND_STYLES[msg.kind] || KIND_STYLES.direct}`}>
                        {msg.kind}
                      </span>
                      {task && (
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                          {task.code}
                        </span>
                      )}
                    </div>
                    <span className="text-[10px] font-mono text-slate-500">{formatTime(msg.created_at)}</span>
                  </div>
                  <p className="text-xs text-slate-200 mt-2 leading-relaxed whitespace-pre-wrap">{msg.content}</p>
                </div>
              );
            })
          )}
        </div>

        {/* Live Operator Composer */}
        <form onSubmit={handleSend} className="p-3 border-t border-slate-800 bg-[#0b0e15] flex flex-col sm:flex-row gap-2">
          <select
            value={toId}
            onChange={(e) => setToId(e.target.value)}
            className="px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-slate-200 outline-none focus:border-cyan-500"
          >
            <option value="all">To: All Connected Agents</option>
            <option value="supervisor">
              To: {designatedSupervisor ? `${designatedSupervisor.name} (Supervisor)` : 'Supervisor'}
            </option>
            {agents
              .filter((a) => a.status !== 'offline')
              .map((a) => (
                <option key={a.id} value={a.id}>
                  To: {a.name} ({a.device_hostname})
                </option>
              ))}
          </select>
          <select
            value={msgKind}
            onChange={(e) => setMsgKind(e.target.value)}
            className="px-2.5 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-slate-200 outline-none focus:border-cyan-500"
          >
            <option value="directive">Directive</option>
            <option value="question">Question</option>
            <option value="broadcast">Broadcast</option>
          </select>
          <input
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Send live guidance, priority change, or coordination note across devices..."
            className="flex-1 px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white focus:border-cyan-500 outline-none"
          />
          <button
            type="submit"
            disabled={sending || !content.trim()}
            className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <Send className="w-3.5 h-3.5" /> Send
          </button>
        </form>
      </div>
    </div>
  );
}
