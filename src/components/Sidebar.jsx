import React from 'react';
import {
  Activity,
  Cpu,
  GitBranch,
  HelpCircle,
  MessageSquare,
  Plus,
  Radio,
  Settings,
  Sparkles,
  Trash2,
  Wifi,
  WifiOff,
  CheckCircle2,
  AlertTriangle
} from 'lucide-react';

const NAV_ITEMS = [
  { id: 'overview', label: 'Mission Control', icon: Activity },
  { id: 'plan', label: 'Task Plan & DAG', icon: GitBranch },
  { id: 'agents', label: 'Agent Fleet & Trace', icon: Cpu },
  { id: 'comms', label: 'Inter-Agent Comms', icon: MessageSquare },
  { id: 'connect', label: 'Connect Devices', icon: Radio }
];

export default function Sidebar({
  activeTab,
  setActiveTab,
  projects,
  activeProjectId,
  onSelectProject,
  onDeleteProject,
  onOpenNewProject,
  onOpenSettings,
  onStartTour,
  agents,
  tasks,
  messagesCount,
  wsConnected,
  network
}) {
  const onlineCount = agents.filter((a) => a.status !== 'offline').length;
  const workingCount = agents.filter((a) => a.status === 'working' || a.status === 'reviewing').length;
  const activeTaskCount = tasks.filter((t) => ['ready', 'assigned', 'in_progress', 'in_review', 'revision_requested'].includes(t.status)).length;

  return (
    <aside className="w-64 shrink-0 border-r border-slate-800/90 bg-[#0c0f16] flex flex-col h-screen sticky top-0">
      {/* Brand Header */}
      <div className="px-4 py-4 border-b border-slate-800/80 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-cyan-400 to-indigo-600 flex items-center justify-center shadow-lg shadow-cyan-500/20">
            <Sparkles className="w-4 h-4 text-slate-950" strokeWidth={2.5} />
          </div>
          <div>
            <div className="text-sm font-bold tracking-tight text-white leading-none">MeshMind</div>
            <div className="text-[11px] text-slate-400 mt-0.5 font-mono">AGENT CONTROL PLANE</div>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={onStartTour}
            title="Take Interactive UI Tour"
            data-tour="tour-trigger"
            className="p-1.5 rounded-md text-slate-400 hover:text-cyan-300 hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
          <button
            onClick={onOpenSettings}
            title="Orchestrator & AI Settings"
            data-tour="settings"
            className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Primary Navigation */}
      <nav className="p-2.5 space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          let badge = null;
          if (item.id === 'agents') badge = `${onlineCount}`;
          if (item.id === 'plan' && activeTaskCount > 0) badge = `${activeTaskCount}`;
          if (item.id === 'comms' && messagesCount > 0) badge = `${messagesCount}`;

          return (
            <button
              key={item.id}
              data-tour={`nav-${item.id}`}
              onClick={() => setActiveTab(item.id)}
              className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-[13px] font-medium transition-all cursor-pointer ${
                active
                  ? 'bg-cyan-500/12 text-cyan-300 border border-cyan-500/25 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60 border border-transparent'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="w-4 h-4" />
                {item.label}
              </span>
              {badge && (
                <span
                  className={`text-[11px] font-mono px-1.5 py-0.5 rounded-md ${
                    active ? 'bg-cyan-500/20 text-cyan-200' : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Projects Section */}
      <div data-tour="projects" className="px-3 pt-3 pb-2 flex items-center justify-between border-t border-slate-800/70 mt-1">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Projects</span>
        <button
          onClick={onOpenNewProject}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-cyan-400 hover:text-cyan-300 px-1.5 py-0.5 rounded hover:bg-cyan-500/10 transition-colors cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> New
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-2.5 pb-3 space-y-1">
        {projects.length === 0 ? (
          <div className="px-3 py-4 rounded-lg border border-dashed border-slate-800 text-center">
            <p className="text-xs text-slate-500">No projects yet.</p>
            <button
              onClick={onOpenNewProject}
              className="mt-2 text-xs text-cyan-400 hover:underline cursor-pointer"
            >
              Create your first project
            </button>
          </div>
        ) : (
          projects.map((p) => {
            const selected = p.id === activeProjectId;
            return (
              <div
                key={p.id}
                onClick={() => onSelectProject(p.id)}
                className={`group w-full text-left px-3 py-2 rounded-lg transition-all cursor-pointer border ${
                  selected
                    ? 'bg-slate-800/90 border-slate-700 text-white'
                    : 'bg-transparent border-transparent text-slate-400 hover:bg-slate-800/40 hover:text-slate-200'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium truncate">{p.name}</span>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      title="Delete project"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteProject(p);
                      }}
                      className="opacity-0 group-hover:opacity-100 p-0.5 rounded hover:bg-rose-500/20 text-slate-500 hover:text-rose-400 transition-opacity cursor-pointer"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                    {p.goal_reached ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    ) : p.goal_verdict === 'Off Plan' || p.goal_verdict === 'Needs Attention' ? (
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    ) : (
                      <span className="w-2 h-2 rounded-full bg-cyan-400 shrink-0" />
                    )}
                  </div>
                </div>
                <div className="flex items-center justify-between mt-1 text-[10px] font-mono text-slate-500">
                  <span>{p.goal_verdict}</span>
                  <span>{p.plan_adherence_score}% plan</span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Live Hub Footer */}
      <div className="p-3 border-t border-slate-800/80 bg-[#090b10]/70 space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 font-medium">
            {wsConnected ? (
              <>
                <Wifi className="w-3.5 h-3.5 text-emerald-400" />
                <span className="text-emerald-300">Hub Live</span>
              </>
            ) : (
              <>
                <WifiOff className="w-3.5 h-3.5 text-rose-400" />
                <span className="text-rose-300">Reconnecting...</span>
              </>
            )}
          </span>
          <span className="text-[11px] font-mono text-slate-400">
            {workingCount}/{onlineCount} busy
          </span>
        </div>
        {network?.tailscaleUrl && (
          <div
            className="text-[10px] font-mono text-emerald-400 truncate"
            title={`Tailscale Virtual LAN: ${network.tailscaleUrl}`}
          >
            TS: {network.tailscaleUrl.replace(/^https?:\/\//, '')}
          </div>
        )}
        {!network?.tailscaleUrl && network?.customHubUrl && (
          <div
            className="text-[10px] font-mono text-cyan-400 truncate"
            title={`Remote Hub URL: ${network.customHubUrl}`}
          >
            HUB: {network.customHubUrl.replace(/^https?:\/\//, '')}
          </div>
        )}
        {network?.primaryLanUrl && (
          <div className="text-[10px] font-mono text-slate-500 truncate" title={network.primaryLanUrl}>
            LAN: {network.primaryLanUrl.replace(/^http:\/\//, '')}
          </div>
        )}
      </div>
    </aside>
  );
}
