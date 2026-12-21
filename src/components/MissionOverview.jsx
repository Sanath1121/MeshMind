import React from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Cpu,
  Play,
  Pause,
  RefreshCw,
  Rocket,
  Radio,
  ArrowUpRight,
  Clock,
  Layers,
  Target,
  Activity,
  FileCode2
} from 'lucide-react';
import { STATUS_STYLES, formatTime, timeAgo } from '../api.js';

export default function MissionOverview({
  project,
  tasks,
  agents,
  activities,
  artifacts,
  audits,
  onRunAudit,
  onTogglePause,
  onDispatch,
  onOpenNewProject,
  onNavigate,
  onSelectAgent,
  onSelectTask,
  onSpawnDemoSwarm,
  spawningSwarm,
  auditing
}) {
  if (!project) {
    return (
      <div className="max-w-3xl mx-auto py-16 px-6 text-center">
        <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-br from-cyan-500/20 to-indigo-500/20 border border-cyan-500/30 flex items-center justify-center mb-5">
          <Rocket className="w-8 h-8 text-cyan-400" />
        </div>
        <h1 className="text-2xl font-bold text-white tracking-tight">Welcome to MeshMind Control Plane</h1>
        <p className="text-sm text-slate-400 mt-2.5 max-w-xl mx-auto leading-relaxed">
          Give MeshMind a project brief and goal. It automatically decomposes the project into a dependency task graph,
          dispatches tasks to agents running across your devices, coordinates inter-agent handoffs, audits plan adherence,
          and verifies when the goal is reached.
        </p>
        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <button
            onClick={onOpenNewProject}
            className="px-5 py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-sm transition-colors cursor-pointer inline-flex items-center gap-2 shadow-lg shadow-cyan-500/20"
          >
            <Rocket className="w-4 h-4" /> Create New Project
          </button>
          <button
            onClick={() => onNavigate('connect')}
            className="px-5 py-2.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium text-sm border border-slate-700 transition-colors cursor-pointer inline-flex items-center gap-2"
          >
            <Radio className="w-4 h-4 text-cyan-400" /> Connect Device Agents ({agents.filter((a) => a.status !== 'offline').length} online)
          </button>
        </div>
      </div>
    );
  }

  const approvedTasks = tasks.filter((t) => t.status === 'approved').length;
  const activeTasks = tasks.filter((t) => ['assigned', 'in_progress', 'in_review', 'revision_requested'].includes(t.status)).length;
  const readyTasks = tasks.filter((t) => t.status === 'ready').length;
  const completionPct = tasks.length ? Math.round((approvedTasks / tasks.length) * 100) : 0;

  const onlineAgents = agents.filter((a) => a.status !== 'offline');
  const taskById = new Map(tasks.map((t) => [t.id, t]));
  const latestAudit = audits[0] || null;

  const verdictStyle = project.goal_reached
    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
    : project.goal_verdict === 'Off Plan'
      ? 'bg-rose-500/15 border-rose-500/40 text-rose-300'
      : project.goal_verdict === 'Needs Attention'
        ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
        : 'bg-cyan-500/15 border-cyan-500/40 text-cyan-300';

  return (
    <div className="space-y-6">
      {/* Top Goal & Plan Adherence Hero */}
      <div className="rounded-xl border border-slate-800 bg-[#0f131c] p-5 shadow-xl">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4">
          <div className="space-y-2 max-w-3xl">
            <div className="flex flex-wrap items-center gap-2.5">
              <span className={`inline-flex items-center gap-1.5 text-xs font-semibold px-2.5 py-1 rounded-full border ${verdictStyle}`}>
                {project.goal_reached ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Target className="w-3.5 h-3.5" />}
                {project.goal_verdict}
              </span>
              <span className="text-xs font-mono text-slate-500">
                STATUS: <span className="text-slate-300 uppercase">{project.status}</span>
              </span>
              <span className="text-xs font-mono text-slate-500">
                UPDATED {timeAgo(project.updated_at)}
              </span>
            </div>
            <h1 className="text-xl font-bold text-white tracking-tight">{project.name}</h1>
            <p className="text-sm text-slate-400 leading-relaxed">{project.description}</p>
            {project.goal_report && (
              <div className="mt-2 px-3 py-2 rounded-lg bg-slate-900/80 border border-slate-800/90 text-xs text-slate-300 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
                <span>
                  <strong className="text-cyan-300 font-medium">Supervisor Assessment:</strong> {project.goal_report}
                </span>
              </div>
            )}
          </div>

          {/* Action Controls */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              onClick={onRunAudit}
              disabled={auditing}
              className="px-3.5 py-2 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/35 text-cyan-200 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
            >
              <ShieldCheck className={`w-3.5 h-3.5 ${auditing ? 'animate-spin' : ''}`} />
              {auditing ? 'Auditing...' : 'Verify Plan & Goal'}
            </button>
            <button
              onClick={onDispatch}
              className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> Dispatch Ready
            </button>
            {!project.goal_reached && (
              <button
                onClick={onTogglePause}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                {project.status === 'paused' ? (
                  <>
                    <Play className="w-3.5 h-3.5 text-emerald-400" /> Resume
                  </>
                ) : (
                  <>
                    <Pause className="w-3.5 h-3.5 text-amber-400" /> Pause
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* KPI Telemetry Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mt-5 pt-4 border-t border-slate-800/80">
          <div className="rounded-lg bg-[#0b0e15] border border-slate-800/80 p-3">
            <div className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">Goal Progress</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-2xl font-bold font-mono text-white tabular-nums">{completionPct}%</span>
              <span className="text-xs font-mono text-slate-400">
                {approvedTasks}/{tasks.length} tasks
              </span>
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all duration-500 ${project.goal_reached ? 'bg-emerald-400' : 'bg-cyan-400'}`}
                style={{ width: `${completionPct}%` }}
              />
            </div>
          </div>

          <div className="rounded-lg bg-[#0b0e15] border border-slate-800/80 p-3">
            <div className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">Plan Adherence</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span
                className={`text-2xl font-bold font-mono tabular-nums ${
                  project.plan_adherence_score >= 85
                    ? 'text-emerald-400'
                    : project.plan_adherence_score >= 65
                      ? 'text-amber-400'
                      : 'text-rose-400'
                }`}
              >
                {project.plan_adherence_score}%
              </span>
              <span className="text-xs font-mono text-slate-400">{audits.length} audits</span>
            </div>
            <div className="mt-2 h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className={`h-full transition-all duration-500 ${
                  project.plan_adherence_score >= 85
                    ? 'bg-emerald-400'
                    : project.plan_adherence_score >= 65
                      ? 'bg-amber-400'
                      : 'bg-rose-400'
                }`}
                style={{ width: `${project.plan_adherence_score}%` }}
              />
            </div>
          </div>

          <div className="rounded-lg bg-[#0b0e15] border border-slate-800/80 p-3">
            <div className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">Connected Devices</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-2xl font-bold font-mono text-white tabular-nums">{onlineAgents.length}</span>
              <span className="text-xs font-mono text-cyan-400">
                {onlineAgents.filter((a) => a.status === 'working').length} executing
              </span>
            </div>
            <div className="mt-2 text-[11px] text-slate-500 truncate">
              {onlineAgents.length === 0 ? 'No devices online yet' : `${readyTasks} ready · ${activeTasks} active tasks`}
            </div>
          </div>

          <div className="rounded-lg bg-[#0b0e15] border border-slate-800/80 p-3">
            <div className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">Shared Blackboard</div>
            <div className="mt-1 flex items-baseline justify-between">
              <span className="text-2xl font-bold font-mono text-white tabular-nums">{artifacts.length}</span>
              <span className="text-xs font-mono text-slate-400">artifacts</span>
            </div>
            <div className="mt-2 text-[11px] text-slate-500 truncate">
              {artifacts[0] ? `Latest: ${artifacts[0].title}` : 'Specs & outputs shared here'}
            </div>
          </div>
        </div>
      </div>

      {/* Warning banner if tasks are waiting and 0 agents connected */}
      {readyTasks > 0 && onlineAgents.length === 0 && (
        <div className="rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <div className="text-sm font-semibold text-amber-200">
                {readyTasks} task(s) are ready to execute, but no device agents are connected
              </div>
              <div className="text-xs text-amber-200/75 mt-0.5">
                Connect real agents from any Windows/Mac/Linux machine or browser tab, or launch 3 local multi-agent workers right now to watch the full orchestration live.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={onSpawnDemoSwarm}
              disabled={spawningSwarm}
              className="px-3.5 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 font-semibold text-xs cursor-pointer transition-colors"
            >
              {spawningSwarm ? 'Launching...' : 'Launch 3 Local Agents'}
            </button>
            <button
              onClick={() => onNavigate('connect')}
              className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-amber-200 border border-amber-500/30 font-medium text-xs cursor-pointer"
            >
              Connect Remote Device
            </button>
          </div>
        </div>
      )}

      {/* Live Agent Matrix: What is happening in what & HOW it is being done */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <Cpu className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-white">
              Live Agent Status — What Is Happening &amp; How It Is Being Done
            </h2>
          </div>
          <button
            onClick={() => onNavigate('agents')}
            className="text-xs text-cyan-400 hover:text-cyan-300 inline-flex items-center gap-1 cursor-pointer"
          >
            Full Fleet &amp; Traces <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>

        {agents.length === 0 ? (
          <div className="rounded-xl border border-dashed border-slate-800 bg-[#0f131c]/60 p-8 text-center">
            <p className="text-sm text-slate-400">No agents registered yet.</p>
            <div className="mt-3 flex items-center justify-center gap-2">
              <button
                onClick={onSpawnDemoSwarm}
                disabled={spawningSwarm}
                className="px-3.5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold cursor-pointer"
              >
                {spawningSwarm ? 'Starting...' : 'Start 3 Local Demo Agents'}
              </button>
              <button
                onClick={() => onNavigate('connect')}
                className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium border border-slate-700 cursor-pointer"
              >
                Connect Devices via LAN / Browser
              </button>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {agents.map((agent) => {
              const currentTask = agent.current_task_id ? taskById.get(agent.current_task_id) : null;
              const isWorking = agent.status === 'working' || agent.status === 'reviewing';
              const isOnline = agent.status !== 'offline';
              return (
                <div
                  key={agent.id}
                  onClick={() => {
                    onSelectAgent(agent.id);
                    onNavigate('agents');
                  }}
                  className={`rounded-xl border p-4 transition-all cursor-pointer group ${
                    isWorking
                      ? 'bg-[#101725] border-cyan-500/35 hover:border-cyan-400/60 shadow-lg shadow-cyan-950/20'
                      : isOnline
                        ? 'bg-[#0f131c] border-slate-800 hover:border-slate-700'
                        : 'bg-[#0c0f16] border-slate-800/60 opacity-65 hover:opacity-90'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`relative w-2.5 h-2.5 rounded-full shrink-0 ${
                            isWorking
                              ? 'bg-cyan-400 text-cyan-400 pulse-ring'
                              : isOnline
                                ? 'bg-emerald-400'
                                : 'bg-slate-600'
                          }`}
                        />
                        <span className="text-sm font-semibold text-white truncate">{agent.name}</span>
                      </div>
                      <div className="text-[11px] font-mono text-slate-500 mt-0.5 truncate">
                        {agent.device_hostname} · {agent.device_os}
                      </div>
                    </div>
                    <span className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded-full border shrink-0 ${STATUS_STYLES[agent.status] || STATUS_STYLES.offline}`}>
                      {agent.status}
                    </span>
                  </div>

                  {/* Assigned Task Pill */}
                  <div className="mt-3 pt-3 border-t border-slate-800/80 space-y-2">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="text-slate-500 font-medium shrink-0 whitespace-nowrap">Active Task</span>
                      {currentTask ? (
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectTask(currentTask.id);
                            onNavigate('plan');
                          }}
                          className="font-mono text-cyan-300 hover:underline truncate min-w-0 text-right cursor-pointer"
                        >
                          {currentTask.code}: {currentTask.title}
                        </button>
                      ) : (
                        <span className="font-mono text-slate-500 shrink-0">Idle</span>
                      )}
                    </div>

                    {/* Progress bar */}
                    {isWorking && (
                      <div>
                        <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 mb-1">
                          <span>Progress</span>
                          <span className="text-cyan-300 tabular-nums">{agent.current_progress}%</span>
                        </div>
                        <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-cyan-400 to-indigo-400 transition-all duration-300"
                            style={{ width: `${agent.current_progress}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {/* WHAT */}
                    <div className="rounded-lg bg-[#090c12] border border-slate-800/80 p-2.5 space-y-1.5">
                      <div>
                        <div className="text-[10px] font-mono uppercase tracking-wider text-slate-500">
                          What is happening
                        </div>
                        <div className="text-xs text-slate-200 mt-0.5 line-clamp-2">{agent.current_action}</div>
                      </div>
                      <div className="pt-1 border-t border-slate-800/70">
                        <div className="text-[10px] font-mono uppercase tracking-wider text-cyan-500/80">
                          How it is being done
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 line-clamp-2">
                          {agent.current_method || 'Standing by'}
                        </div>
                      </div>
                    </div>

                    {/* Device Telemetry Footer */}
                    <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 pt-1">
                      <span>
                        CPU {Math.round(agent.cpu_usage || 0)}% · RAM {Math.round(agent.memory_usage || 0)}%
                      </span>
                      <span>
                        {agent.tasks_completed} done · {agent.latency_ms ? `${agent.latency_ms}ms` : agent.agent_type}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Bottom Two Columns: Goal Acceptance Criteria + Live Activity Feed */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        {/* Goal Acceptance Criteria Checklist */}
        <div className="xl:col-span-6 rounded-xl border border-slate-800 bg-[#0f131c] p-4 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-400" />
              <h2 className="text-sm font-semibold text-white">Goal Verification Checklist</h2>
            </div>
            <span className="text-xs font-mono text-slate-400">
              {(project.acceptance_criteria || []).filter((c) => c.status === 'met').length}/
              {(project.acceptance_criteria || []).length} met
            </span>
          </div>

          <div className="space-y-2.5 flex-1">
            {(project.acceptance_criteria || []).map((c) => {
              const badge =
                c.status === 'met'
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                  : c.status === 'at_risk'
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                    : c.status === 'in_progress'
                      ? 'bg-cyan-500/15 text-cyan-300 border-cyan-500/35'
                      : 'bg-slate-800 text-slate-400 border-slate-700';

              return (
                <div key={c.id} className="rounded-lg border border-slate-800/80 bg-[#0b0e15] p-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="text-xs font-medium text-slate-100 leading-snug">{c.text}</div>
                    <span className={`text-[10px] font-mono uppercase px-2 py-0.5 rounded-full border shrink-0 ${badge}`}>
                      {c.status.replace('_', ' ')}
                    </span>
                  </div>
                  {c.evidence && <p className="text-[11px] text-slate-400 mt-1.5">{c.evidence}</p>}
                  {c.linked_task_codes?.length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                      {c.linked_task_codes.map((code) => (
                        <span
                          key={code}
                          className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700/70"
                        >
                          {code}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Latest Audit Findings */}
          {latestAudit && latestAudit.findings?.length > 0 && (
            <div className="mt-4 pt-3 border-t border-slate-800/80">
              <div className="text-[11px] font-mono uppercase tracking-wider text-slate-500 mb-2">
                Latest Supervisor Audit Findings ({formatTime(latestAudit.created_at)})
              </div>
              <div className="space-y-1.5">
                {latestAudit.findings.slice(0, 4).map((f, i) => (
                  <div
                    key={i}
                    className={`text-xs px-2.5 py-1.5 rounded-md border flex items-start gap-2 ${
                      f.severity === 'pass'
                        ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-200'
                        : f.severity === 'critical'
                          ? 'bg-rose-500/10 border-rose-500/25 text-rose-200'
                          : 'bg-amber-500/10 border-amber-500/25 text-amber-200'
                    }`}
                  >
                    <span className="font-mono text-[10px] font-semibold mt-0.5">{f.taskCode}</span>
                    <span>{f.message}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Live Mission Activity Feed */}
        <div className="xl:col-span-6 rounded-xl border border-slate-800 bg-[#0f131c] p-4 flex flex-col">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-cyan-400" />
              <h2 className="text-sm font-semibold text-white">Real-Time Execution Stream</h2>
            </div>
            <span className="text-xs font-mono text-slate-500">{activities.length} events</span>
          </div>

          <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
            {activities.length === 0 ? (
              <div className="text-xs text-slate-500 py-8 text-center">No activity logged yet.</div>
            ) : (
              [...activities]
                .reverse()
                .slice(0, 35)
                .map((act) => (
                  <div
                    key={act.id}
                    className="rounded-lg bg-[#0b0e15] border border-slate-800/80 p-2.5 text-xs hover:border-slate-700 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`text-[10px] font-mono px-1.5 py-0.5 rounded uppercase ${
                            act.kind === 'supervisor'
                              ? 'bg-violet-500/15 text-violet-300'
                              : act.kind === 'artifact'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : act.kind === 'error'
                                  ? 'bg-rose-500/15 text-rose-300'
                                  : 'bg-cyan-500/15 text-cyan-300'
                          }`}
                        >
                          {act.phase}
                        </span>
                        <span className="font-semibold text-slate-200 truncate">{act.agent_name}</span>
                      </div>
                      <span className="text-[10px] font-mono text-slate-500 shrink-0 inline-flex items-center gap-1">
                        <Clock className="w-3 h-3" /> {formatTime(act.created_at)}
                      </span>
                    </div>
                    <div className="text-slate-200 mt-1">{act.summary}</div>
                    {act.method && (
                      <div className="text-[11px] text-slate-400 mt-1 flex items-start gap-1.5">
                        <FileCode2 className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
                        <span>{act.method}</span>
                      </div>
                    )}
                  </div>
                ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
