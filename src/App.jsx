import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch, getDashboardWsUrl } from './api.js';
import Sidebar from './components/Sidebar.jsx';
import MissionOverview from './components/MissionOverview.jsx';
import TaskPlanView from './components/TaskPlanView.jsx';
import AgentsView from './components/AgentsView.jsx';
import CommsView from './components/CommsView.jsx';
import ConnectDeviceView from './components/ConnectDeviceView.jsx';
import NewProjectModal from './components/NewProjectModal.jsx';
import SettingsModal from './components/SettingsModal.jsx';
import BrowserAgentPage from './components/BrowserAgentPage.jsx';
import GuidedTour, { TOUR_STORAGE_KEY } from './components/GuidedTour.jsx';

function upsertById(list, item) {
  if (!item?.id) return list;
  const idx = list.findIndex((x) => x.id === item.id);
  if (idx === -1) return [...list, item];
  const next = [...list];
  next[idx] = item;
  return next;
}

export default function App() {
  // Route /agent directly to zero-install Browser Device Agent mode
  if (window.location.pathname.startsWith('/agent')) {
    return <BrowserAgentPage />;
  }

  const [activeTab, setActiveTab] = useState('overview');
  const [wsConnected, setWsConnected] = useState(false);
  const [network, setNetwork] = useState(null);
  const [settings, setSettings] = useState({});
  const [projects, setProjects] = useState([]);
  const [activeProjectId, setActiveProjectId] = useState(null);
  const [agents, setAgents] = useState([]);
  const [localWorkers, setLocalWorkers] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [messages, setMessages] = useState([]);
  const [activities, setActivities] = useState([]);
  const [artifacts, setArtifacts] = useState([]);
  const [audits, setAudits] = useState([]);

  const [selectedAgentId, setSelectedAgentId] = useState(null);
  const [selectedTaskId, setSelectedTaskId] = useState(null);
  const [showNewProject, setShowNewProject] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showTour, setShowTour] = useState(() => {
    try {
      return localStorage.getItem(TOUR_STORAGE_KEY) !== 'true';
    } catch {
      return false;
    }
  });
  const [spawningSwarm, setSpawningSwarm] = useState(false);
  const [auditing, setAuditing] = useState(false);
  const [toast, setToast] = useState(null);

  const activeProjectIdRef = useRef(activeProjectId);
  activeProjectIdRef.current = activeProjectId;

  const showToast = useCallback((message, tone = 'info') => {
    setToast({ message, tone, id: Date.now() });
    setTimeout(() => {
      setToast((curr) => (curr && Date.now() - curr.id >= 2900 ? null : curr));
    }, 3000);
  }, []);

  const loadBootstrap = useCallback(async (projectId = null) => {
    try {
      const qs = projectId ? `?projectId=${encodeURIComponent(projectId)}` : '';
      const data = await apiFetch(`/api/bootstrap${qs}`);
      setNetwork(data.network);
      setSettings(data.settings || {});
      setProjects(data.projects || []);
      setActiveProjectId(data.activeProjectId || null);
      setAgents(data.agents || []);
      setLocalWorkers(data.localWorkers || []);
      setTasks(data.tasks || []);
      setMessages(data.messages || []);
      setActivities(data.activities || []);
      setArtifacts(data.artifacts || []);
      setAudits(data.audits || []);
    } catch (err) {
      showToast(`Failed to connect to Hub: ${err.message}`, 'error');
    }
  }, [showToast]);

  const selectProject = useCallback(async (projectId) => {
    setActiveProjectId(projectId);
    setSelectedTaskId(null);
    try {
      const data = await apiFetch(`/api/projects/${projectId}`);
      setTasks(data.tasks || []);
      setMessages(data.messages || []);
      setActivities(data.activities || []);
      setArtifacts(data.artifacts || []);
      setAudits(data.audits || []);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }, [showToast]);

  useEffect(() => {
    loadBootstrap();
  }, [loadBootstrap]);

  // Live WebSocket stream to Hub Control Plane
  useEffect(() => {
    let ws = null;
    let reconnectTimer = null;
    let disposed = false;

    function connectWs() {
      if (disposed) return;
      ws = new WebSocket(getDashboardWsUrl());

      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        setWsConnected(false);
        if (!disposed) {
          reconnectTimer = setTimeout(connectWs, 2000);
        }
      };
      ws.onerror = () => {
        // close handler will reconnect
      };

      ws.onmessage = (ev) => {
        let pkt;
        try {
          pkt = JSON.parse(ev.data);
        } catch {
          return;
        }
        const { event, data } = pkt;
        const currProjectId = activeProjectIdRef.current;

        if (event === 'project:created') {
          setProjects((prev) => [data.project, ...prev.filter((p) => p.id !== data.project.id)]);
          if (!currProjectId) {
            setActiveProjectId(data.project.id);
            setTasks(data.tasks || []);
          }
        } else if (event === 'project:updated') {
          setProjects((prev) => upsertById(prev, data));
        } else if (event === 'project:deleted') {
          setProjects((prev) => prev.filter((p) => p.id !== data.id));
          if (currProjectId === data.id) {
            loadBootstrap();
          }
        } else if (event === 'task:updated') {
          if (data.project_id === currProjectId) {
            setTasks((prev) => upsertById(prev, data));
          }
        } else if (event === 'agent:updated') {
          setAgents((prev) => {
            const next = upsertById(prev, data);
            return [...next].sort((a, b) => {
              const aOff = a.status === 'offline' ? 1 : 0;
              const bOff = b.status === 'offline' ? 1 : 0;
              return aOff - bOff;
            });
          });
        } else if (event === 'agent:deleted') {
          setAgents((prev) => prev.filter((a) => a.id !== data.id));
        } else if (event === 'activity:created') {
          if (!data.project_id || data.project_id === currProjectId) {
            setActivities((prev) => [...prev.slice(-240), data]);
          }
        } else if (event === 'message:created') {
          if (!data.project_id || data.project_id === currProjectId) {
            setMessages((prev) => [...prev.slice(-240), data]);
          }
        } else if (event === 'artifact:created') {
          if (data.project_id === currProjectId) {
            setArtifacts((prev) => [data, ...prev.filter((a) => a.id !== data.id)]);
          }
        } else if (event === 'audit:created') {
          if (data.project_id === currProjectId) {
            setAudits((prev) => [data, ...prev.slice(0, 29)]);
          }
        } else if (event === 'settings:updated') {
          setSettings(data || {});
        } else if (event === 'network:updated') {
          setNetwork(data);
        }
      };
    }

    connectWs();
    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (ws) ws.close();
    };
  }, [loadBootstrap]);

  const activeProject = projects.find((p) => p.id === activeProjectId) || null;

  async function handleRunAudit() {
    if (!activeProject) return;
    setAuditing(true);
    try {
      const res = await apiFetch(`/api/projects/${activeProject.id}/audit`, { method: 'POST' });
      showToast(`Supervisor Audit: ${res.project.goal_verdict} (${res.project.plan_adherence_score}% adherence)`);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setAuditing(false);
    }
  }

  async function handleTogglePause() {
    if (!activeProject) return;
    const nextStatus = activeProject.status === 'paused' ? 'active' : 'paused';
    try {
      await apiFetch(`/api/projects/${activeProject.id}`, { method: 'PATCH', body: { status: nextStatus } });
      showToast(nextStatus === 'paused' ? 'Project orchestration paused' : 'Project orchestration resumed');
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function handleDispatch() {
    if (!activeProject) return;
    try {
      const res = await apiFetch(`/api/projects/${activeProject.id}/dispatch`, { method: 'POST' });
      showToast(
        res.dispatched > 0
          ? `Dispatched ${res.dispatched} task(s) to connected devices`
          : 'No additional ready tasks + idle agents available right now'
      );
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  async function handleSpawnDemoSwarm() {
    setSpawningSwarm(true);
    try {
      const res = await apiFetch('/api/swarm/spawn', { method: 'POST' });
      setLocalWorkers(res.localWorkers || []);
      showToast(`Launched ${res.spawned?.length || 0} local multi-agent workers`);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setSpawningSwarm(false);
    }
  }

  async function handleStopDemoSwarm() {
    try {
      const res = await apiFetch('/api/swarm/stop', { method: 'POST' });
      setLocalWorkers(res.localWorkers || []);
      showToast(`Stopped ${res.stopped} local worker(s)`);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function handleProjectCreated(data) {
    setProjects((prev) => [data.project, ...prev.filter((p) => p.id !== data.project.id)]);
    setActiveProjectId(data.project.id);
    setTasks(data.tasks || []);
    setActiveTab('overview');
    selectProject(data.project.id);
  }

  async function handleDeleteProject(project) {
    try {
      await apiFetch(`/api/projects/${project.id}`, { method: 'DELETE' });
      showToast(`Deleted project "${project.name}"`);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  return (
    <div className="min-h-screen flex bg-[#090b10] text-slate-100">
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        projects={projects}
        activeProjectId={activeProjectId}
        onSelectProject={selectProject}
        onDeleteProject={handleDeleteProject}
        onOpenNewProject={() => setShowNewProject(true)}
        onOpenSettings={() => setShowSettings(true)}
        onStartTour={() => setShowTour(true)}
        agents={agents}
        tasks={tasks}
        messagesCount={messages.length}
        wsConnected={wsConnected}
        network={network}
      />

      <main className="flex-1 min-w-0 p-5 lg:p-7 overflow-y-auto">
        <div className="max-w-7xl mx-auto">
          {activeTab === 'overview' && (
            <MissionOverview
              project={activeProject}
              tasks={tasks}
              agents={agents}
              activities={activities}
              artifacts={artifacts}
              audits={audits}
              onRunAudit={handleRunAudit}
              onTogglePause={handleTogglePause}
              onDispatch={handleDispatch}
              onOpenNewProject={() => setShowNewProject(true)}
              onNavigate={setActiveTab}
              onSelectAgent={setSelectedAgentId}
              onSelectTask={setSelectedTaskId}
              onSpawnDemoSwarm={handleSpawnDemoSwarm}
              spawningSwarm={spawningSwarm}
              auditing={auditing}
            />
          )}

          {activeTab === 'plan' && (
            <TaskPlanView
              project={activeProject}
              tasks={tasks}
              agents={agents}
              artifacts={artifacts}
              selectedTaskId={selectedTaskId}
              onSelectTask={setSelectedTaskId}
              onToast={showToast}
            />
          )}

          {activeTab === 'agents' && (
            <AgentsView
              project={activeProject}
              agents={agents}
              tasks={tasks}
              activities={activities}
              artifacts={artifacts}
              settings={settings}
              selectedAgentId={selectedAgentId}
              onSelectAgent={setSelectedAgentId}
              onNavigate={setActiveTab}
              onToast={showToast}
            />
          )}

          {activeTab === 'comms' && (
            <CommsView
              project={activeProject}
              messages={messages}
              agents={agents}
              tasks={tasks}
              settings={settings}
              onToast={showToast}
            />
          )}

          {activeTab === 'connect' && (
            <ConnectDeviceView
              network={network}
              settings={settings}
              localWorkers={localWorkers}
              onSettingsUpdated={setSettings}
              onNetworkUpdated={setNetwork}
              onSpawnDemoSwarm={handleSpawnDemoSwarm}
              onStopDemoSwarm={handleStopDemoSwarm}
              spawningSwarm={spawningSwarm}
              onToast={showToast}
            />
          )}
        </div>
      </main>

      <NewProjectModal
        open={showNewProject}
        onClose={() => setShowNewProject(false)}
        onCreated={handleProjectCreated}
        onToast={showToast}
      />

      <SettingsModal
        open={showSettings}
        onClose={() => setShowSettings(false)}
        settings={settings}
        network={network}
        agents={agents}
        onUpdated={(nextSettings, nextNetwork) => {
          setSettings(nextSettings);
          if (nextNetwork) setNetwork(nextNetwork);
        }}
        onToast={showToast}
      />

      <GuidedTour
        open={showTour}
        onClose={() => setShowTour(false)}
        onNavigate={setActiveTab}
      />

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-5 right-5 z-50 px-4 py-2.5 rounded-xl border text-xs font-medium shadow-2xl transition-all ${
            toast.tone === 'error'
              ? 'bg-rose-950/95 border-rose-500/50 text-rose-100'
              : 'bg-slate-900/95 border-cyan-500/40 text-cyan-100'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
