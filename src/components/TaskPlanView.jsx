import React, { useMemo, useState } from 'react';
import {
  GitBranch,
  CheckCircle2,
  RotateCcw,
  AlertTriangle,
  Plus,
  Cpu,
  FileText,
  ShieldCheck,
  X,
  UserCheck
} from 'lucide-react';
import { STATUS_STYLES, apiFetch } from '../api.js';

function computeDagLayout(tasks) {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const depthMemo = new Map();

  function getDepth(task, visiting = new Set()) {
    if (depthMemo.has(task.id)) return depthMemo.get(task.id);
    if (visiting.has(task.id)) return 0;
    visiting.add(task.id);
    const deps = (task.depends_on || []).map((id) => byId.get(id)).filter(Boolean);
    const depth = deps.length === 0 ? 0 : Math.max(...deps.map((d) => getDepth(d, visiting) + 1));
    depthMemo.set(task.id, depth);
    return depth;
  }

  const waves = new Map();
  for (const t of tasks) {
    const d = getDepth(t);
    if (!waves.has(d)) waves.set(d, []);
    waves.get(d).push(t);
  }

  const colWidth = 270;
  const rowHeight = 132;
  const nodeW = 216;
  const nodeH = 98;
  const padX = 28;
  const padY = 24;

  const nodes = [];
  const nodeMap = new Map();
  let maxRows = 1;
  const sortedWaveKeys = [...waves.keys()].sort((a, b) => a - b);

  for (const w of sortedWaveKeys) {
    const list = waves.get(w);
    maxRows = Math.max(maxRows, list.length);
  }

  const totalH = Math.max(220, maxRows * rowHeight + padY * 2);

  for (const w of sortedWaveKeys) {
    const list = waves.get(w);
    const colTotalH = list.length * rowHeight;
    const startY = (totalH - colTotalH) / 2 + (rowHeight - nodeH) / 2;
    list.forEach((task, i) => {
      const x = padX + w * colWidth;
      const y = startY + i * rowHeight;
      const node = { task, x, y, w: nodeW, h: nodeH, wave: w };
      nodes.push(node);
      nodeMap.set(task.id, node);
    });
  }

  const edges = [];
  for (const n of nodes) {
    for (const depId of n.task.depends_on || []) {
      const src = nodeMap.get(depId);
      if (src) {
        edges.push({
          id: `${src.task.id}->${n.task.id}`,
          from: src,
          to: n,
          active: src.task.status === 'approved'
        });
      }
    }
  }

  const totalW = Math.max(760, sortedWaveKeys.length * colWidth + padX * 2);
  return { nodes, edges, totalW, totalH };
}

export default function TaskPlanView({
  project,
  tasks,
  agents,
  artifacts,
  selectedTaskId,
  onSelectTask,
  onToast
}) {
  const [showAddTask, setShowAddTask] = useState(false);
  const [newTask, setNewTask] = useState({
    title: '',
    description: '',
    expectedMethod: '',
    skills: 'general',
    priority: 'medium',
    dependsOn: []
  });
  const [revisionNote, setRevisionNote] = useState('');
  const [busy, setBusy] = useState(false);

  const agentById = useMemo(() => new Map(agents.map((a) => [a.id, a])), [agents]);
  const onlineAgents = useMemo(() => agents.filter((a) => a.status !== 'offline'), [agents]);
  const layout = useMemo(() => computeDagLayout(tasks), [tasks]);
  const selectedTask = tasks.find((t) => t.id === selectedTaskId) || tasks[0] || null;

  if (!project) {
    return <div className="text-sm text-slate-400 p-8 text-center">Select or create a project to view its task plan.</div>;
  }

  const selectedArtifacts = selectedTask ? artifacts.filter((a) => a.task_id === selectedTask.id) : [];
  const assignedAgent = selectedTask?.assigned_agent_id ? agentById.get(selectedTask.assigned_agent_id) : null;

  async function handleAssign(agentId) {
    if (!selectedTask || !agentId) return;
    setBusy(true);
    try {
      await apiFetch(`/api/tasks/${selectedTask.id}/assign`, { method: 'POST', body: { agentId } });
      onToast(`Assigned ${selectedTask.code} to device agent`);
    } catch (e) {
      onToast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleReview(verdict) {
    if (!selectedTask) return;
    setBusy(true);
    try {
      await apiFetch(`/api/tasks/${selectedTask.id}/review`, {
        method: 'POST',
        body: { verdict, feedback: revisionNote || (verdict === 'approved' ? 'Verified & approved by operator' : 'Please address gaps and resubmit.') }
      });
      setRevisionNote('');
      onToast(verdict === 'approved' ? `Approved ${selectedTask.code}` : `Requested revision on ${selectedTask.code}`);
    } catch (e) {
      onToast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleReset() {
    if (!selectedTask) return;
    setBusy(true);
    try {
      await apiFetch(`/api/tasks/${selectedTask.id}/reset`, { method: 'POST' });
      onToast(`Reset ${selectedTask.code} back to ready queue`);
    } catch (e) {
      onToast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateTask(e) {
    e.preventDefault();
    if (!newTask.title.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${project.id}/tasks`, {
        method: 'POST',
        body: {
          title: newTask.title,
          description: newTask.description || newTask.title,
          expectedMethod: newTask.expectedMethod,
          requiredSkills: newTask.skills.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean),
          priority: newTask.priority,
          dependsOn: newTask.dependsOn
        }
      });
      setNewTask({ title: '', description: '', expectedMethod: '', skills: 'general', priority: 'medium', dependsOn: [] });
      setShowAddTask(false);
      onToast('Added custom task to execution plan');
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white flex items-center gap-2">
            <GitBranch className="w-5 h-5 text-cyan-400" />
            Task Dependency Graph &amp; Execution Plan
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">{project.plan_summary}</p>
        </div>
        <button
          onClick={() => setShowAddTask((v) => !v)}
          className="px-3.5 py-2 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" /> Add Task
        </button>
      </div>

      {/* Add Task Inline Drawer */}
      {showAddTask && (
        <form onSubmit={handleCreateTask} className="rounded-xl border border-cyan-500/30 bg-[#101624] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-cyan-300 uppercase tracking-wider">Add Custom Task to Plan</span>
            <button type="button" onClick={() => setShowAddTask(false)} className="text-slate-400 hover:text-white cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <input
              value={newTask.title}
              onChange={(e) => setNewTask({ ...newTask, title: e.target.value })}
              placeholder="Task title (e.g. Build WebSocket Load Test Suite)"
              className="px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white focus:border-cyan-500 outline-none"
              required
            />
            <input
              value={newTask.skills}
              onChange={(e) => setNewTask({ ...newTask, skills: e.target.value })}
              placeholder="Required skills (comma-separated, e.g. backend,testing)"
              className="px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white focus:border-cyan-500 outline-none"
            />
            <textarea
              value={newTask.description}
              onChange={(e) => setNewTask({ ...newTask, description: e.target.value })}
              placeholder="Task requirements and deliverables..."
              rows={2}
              className="px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white focus:border-cyan-500 outline-none"
            />
            <textarea
              value={newTask.expectedMethod}
              onChange={(e) => setNewTask({ ...newTask, expectedMethod: e.target.value })}
              placeholder="Expected method (how the agent should build & verify it)..."
              rows={2}
              className="px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white focus:border-cyan-500 outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="text-slate-400">Depends on:</span>
              {tasks.map((t) => {
                const checked = newTask.dependsOn.includes(t.id);
                return (
                  <button
                    type="button"
                    key={t.id}
                    onClick={() =>
                      setNewTask({
                        ...newTask,
                        dependsOn: checked ? newTask.dependsOn.filter((id) => id !== t.id) : [...newTask.dependsOn, t.id]
                      })
                    }
                    className={`px-2 py-0.5 rounded font-mono text-[11px] border cursor-pointer ${
                      checked
                        ? 'bg-cyan-500/20 border-cyan-400 text-cyan-200'
                        : 'bg-slate-800 border-slate-700 text-slate-400'
                    }`}
                  >
                    {t.code}
                  </button>
                );
              })}
            </div>
            <button
              type="submit"
              disabled={busy}
              className="px-4 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs cursor-pointer"
            >
              Add to DAG
            </button>
          </div>
        </form>
      )}

      {/* Interactive SVG DAG */}
      <div className="rounded-xl border border-slate-800 bg-[#0c1018] overflow-x-auto p-3">
        <svg width={layout.totalW} height={layout.totalH} className="block mx-auto">
          <defs>
            <marker id="arrow-muted" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#334155" />
            </marker>
            <marker id="arrow-active" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#10b981" />
            </marker>
          </defs>

          {layout.edges.map((e) => {
            const x1 = e.from.x + e.from.w;
            const y1 = e.from.y + e.from.h / 2;
            const x2 = e.to.x;
            const y2 = e.to.y + e.to.h / 2;
            const cx = (x1 + x2) / 2;
            return (
              <path
                key={e.id}
                d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke={e.active ? '#10b981' : '#334155'}
                strokeWidth={e.active ? 2 : 1.5}
                strokeDasharray={e.active ? undefined : '4 4'}
                markerEnd={e.active ? 'url(#arrow-active)' : 'url(#arrow-muted)'}
              />
            );
          })}

          {layout.nodes.map((n) => {
            const t = n.task;
            const ag = t.assigned_agent_id ? agentById.get(t.assigned_agent_id) : null;
            const isSelected = selectedTask?.id === t.id;
            const stroke = isSelected
              ? '#22d3ee'
              : t.status === 'approved'
                ? '#10b981'
                : t.status === 'in_progress' || t.status === 'assigned'
                  ? '#06b6d4'
                  : t.status === 'revision_requested'
                    ? '#f59e0b'
                    : t.status === 'failed'
                      ? '#f43f5e'
                      : '#263042';
            const fill = isSelected ? '#131c2e' : '#0f141f';

            return (
              <g
                key={t.id}
                transform={`translate(${n.x}, ${n.y})`}
                onClick={() => onSelectTask(t.id)}
                className="cursor-pointer"
              >
                <rect width={n.w} height={n.h} rx="10" fill={fill} stroke={stroke} strokeWidth={isSelected ? 2 : 1.25} />
                <text x="12" y="21" fill="#22d3ee" fontSize="11" fontWeight="700" fontFamily="JetBrains Mono, monospace">
                  {t.code}
                </text>
                <text
                  x={n.w - 12}
                  y="21"
                  textAnchor="end"
                  fill={t.status === 'approved' ? '#34d399' : t.status === 'in_progress' ? '#67e8f9' : '#94a3b8'}
                  fontSize="10"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {t.status.replace('_', ' ').toUpperCase()}
                </text>
                <text x="12" y="42" fill="#f8fafc" fontSize="12" fontWeight="600">
                  {t.title.length > 26 ? `${t.title.slice(0, 26)}…` : t.title}
                </text>
                <text x="12" y="61" fill="#94a3b8" fontSize="10.5">
                  {ag ? `Agent: ${ag.name}` : `Skills: ${(t.required_skills || []).slice(0, 2).join(', ')}`}
                </text>
                {/* Progress bar inside SVG node */}
                <rect x="12" y="74" width={n.w - 24} height="5" rx="2.5" fill="#1e293b" />
                <rect
                  x="12"
                  y="74"
                  width={Math.max(0, ((n.w - 24) * (t.progress || 0)) / 100)}
                  height="5"
                  rx="2.5"
                  fill={t.status === 'approved' ? '#10b981' : t.status === 'revision_requested' ? '#f59e0b' : '#22d3ee'}
                />
                <text x={n.w - 12} y="91" textAnchor="end" fill="#64748b" fontSize="9.5" fontFamily="JetBrains Mono, monospace">
                  {t.progress}% · {t.plan_adherence}% plan
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Bottom Split: Task List + Deep Task Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Task List */}
        <div className="xl:col-span-5 space-y-2">
          {tasks.map((t) => {
            const ag = t.assigned_agent_id ? agentById.get(t.assigned_agent_id) : null;
            const selected = selectedTask?.id === t.id;
            return (
              <div
                key={t.id}
                onClick={() => onSelectTask(t.id)}
                className={`rounded-xl border p-3.5 cursor-pointer transition-all ${
                  selected
                    ? 'bg-[#121929] border-cyan-500/50 shadow-md'
                    : 'bg-[#0f131c] border-slate-800 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="font-mono text-xs font-bold text-cyan-400">{t.code}</span>
                    <span className="text-sm font-semibold text-white truncate">{t.title}</span>
                  </div>
                  <span className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded-full border shrink-0 ${STATUS_STYLES[t.status] || STATUS_STYLES.pending}`}>
                    {t.status.replace('_', ' ')}
                  </span>
                </div>
                <div className="mt-2 flex items-center justify-between text-xs text-slate-400">
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <Cpu className="w-3.5 h-3.5 text-slate-500" />
                    {ag ? `${ag.name} (${ag.device_hostname})` : 'Unassigned'}
                  </span>
                  <span className="font-mono text-[11px] tabular-nums">{t.progress}%</span>
                </div>
                {t.current_step && (
                  <div className="mt-1.5 text-[11px] text-slate-500 truncate">{t.current_step}</div>
                )}
              </div>
            );
          })}
        </div>

        {/* Selected Task Inspector */}
        <div className="xl:col-span-7">
          {selectedTask ? (
            <div className="rounded-xl border border-slate-800 bg-[#0f131c] p-5 space-y-4 sticky top-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-sm font-bold text-cyan-400">{selectedTask.code}</span>
                    <span className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded-full border ${STATUS_STYLES[selectedTask.status]}`}>
                      {selectedTask.status.replace('_', ' ')}
                    </span>
                    <span className="text-[10px] font-mono uppercase px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">
                      {selectedTask.priority}
                    </span>
                  </div>
                  <h2 className="text-base font-bold text-white mt-1">{selectedTask.title}</h2>
                </div>

                {/* Manual Reassign / Reset Controls */}
                <div className="flex items-center gap-2">
                  <div className="inline-flex items-center gap-1.5 bg-[#090b10] border border-slate-700 rounded-lg px-2 py-1">
                    <UserCheck className="w-3.5 h-3.5 text-slate-400" />
                    <select
                      value={selectedTask.assigned_agent_id || ''}
                      onChange={(e) => handleAssign(e.target.value)}
                      disabled={busy || onlineAgents.length === 0}
                      className="bg-transparent text-xs text-slate-200 outline-none cursor-pointer"
                    >
                      <option value="" className="bg-slate-900">
                        {onlineAgents.length ? 'Assign to device...' : 'No online devices'}
                      </option>
                      {onlineAgents.map((a) => (
                        <option key={a.id} value={a.id} className="bg-slate-900">
                          {a.name} ({a.device_hostname})
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    onClick={handleReset}
                    disabled={busy}
                    title="Reset task back to ready queue"
                    className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <p className="text-xs text-slate-300 leading-relaxed">{selectedTask.description}</p>

              {/* Planned vs Live Method */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="rounded-lg bg-[#0b0e15] border border-slate-800/80 p-3">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">Planned Method</div>
                  <p className="text-xs text-slate-300 mt-1 leading-relaxed">{selectedTask.expected_method}</p>
                </div>
                <div className="rounded-lg bg-[#0b0e15] border border-cyan-500/25 p-3">
                  <div className="text-[10px] font-mono uppercase tracking-wider text-cyan-400">Live Status &amp; How It Is Being Done</div>
                  <p className="text-xs text-white font-medium mt-1">{selectedTask.current_step || 'Not started'}</p>
                  <p className="text-[11px] text-slate-400 mt-1">{selectedTask.current_method || 'Waiting for dispatch'}</p>
                  {assignedAgent && (
                    <div className="text-[10px] font-mono text-cyan-300/80 mt-2">
                      Device: {assignedAgent.name} · {assignedAgent.device_hostname} ({assignedAgent.device_os})
                    </div>
                  )}
                </div>
              </div>

              {/* Acceptance Criteria */}
              <div>
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2">
                  Task Acceptance Criteria
                </div>
                <ul className="space-y-1.5">
                  {(selectedTask.acceptance_criteria || []).map((c, i) => (
                    <li key={i} className="text-xs text-slate-300 flex items-start gap-2">
                      <CheckCircle2
                        className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                          selectedTask.status === 'approved' ? 'text-emerald-400' : 'text-slate-600'
                        }`}
                      />
                      <span>{c}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Supervisor Verdict */}
              {selectedTask.supervisor_feedback && (
                <div
                  className={`rounded-lg border p-3 text-xs ${
                    selectedTask.supervisor_verdict === 'approved'
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                      : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-semibold">
                    {selectedTask.supervisor_verdict === 'approved' ? (
                      <ShieldCheck className="w-4 h-4" />
                    ) : (
                      <AlertTriangle className="w-4 h-4" />
                    )}
                    Supervisor Verdict: {selectedTask.supervisor_verdict.toUpperCase()} (Plan Adherence {selectedTask.plan_adherence}%)
                  </div>
                  <p className="mt-1 opacity-90">{selectedTask.supervisor_feedback}</p>
                </div>
              )}

              {/* Deliverable & Shared Artifacts */}
              {(selectedTask.deliverable_summary || selectedArtifacts.length > 0) && (
                <div className="space-y-2">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-emerald-400" /> Deliverable &amp; Shared Artifacts
                  </div>
                  {selectedTask.deliverable_summary && (
                    <div className="rounded-lg bg-[#0b0e15] border border-slate-800 p-3 text-xs text-slate-200">
                      {selectedTask.deliverable_summary}
                    </div>
                  )}
                  {selectedArtifacts.map((art) => (
                    <details key={art.id} className="rounded-lg bg-[#0b0e15] border border-slate-800 p-3 text-xs">
                      <summary className="cursor-pointer font-medium text-cyan-300 flex items-center justify-between">
                        <span>
                          {art.title} {art.filename && <span className="font-mono text-slate-500">({art.filename})</span>}
                        </span>
                        <span className="text-[10px] font-mono uppercase text-slate-400">{art.artifact_type}</span>
                      </summary>
                      <pre className="mt-2.5 p-2.5 rounded bg-[#07090e] text-[11px] font-mono text-slate-300 overflow-x-auto whitespace-pre-wrap max-h-60">
                        {art.content}
                      </pre>
                    </details>
                  ))}
                </div>
              )}

              {/* Human Operator Review Controls */}
              <div className="pt-3 border-t border-slate-800/80 space-y-2">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Operator Override / Manual Review
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    value={revisionNote}
                    onChange={(e) => setRevisionNote(e.target.value)}
                    placeholder="Optional feedback or revision instructions for the agent..."
                    className="flex-1 px-3 py-1.5 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white focus:border-cyan-500 outline-none"
                  />
                  <button
                    onClick={() => handleReview('approved')}
                    disabled={busy}
                    className="px-3 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-200 text-xs font-semibold cursor-pointer"
                  >
                    Approve
                  </button>
                  <button
                    onClick={() => handleReview('revision_requested')}
                    disabled={busy}
                    className="px-3 py-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-200 text-xs font-semibold cursor-pointer"
                  >
                    Request Revision
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="text-xs text-slate-500 p-8 text-center">Click a task node in the graph to inspect it.</div>
          )}
        </div>
      </div>
    </div>
  );
}
