import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import {
  db,
  uid,
  nowIso,
  getSetting,
  setSetting,
  getAllSettings,
  listProjects,
  getProject,
  listTasks,
  getTask,
  listAgents,
  getAgent,
  addActivity,
  listActivities,
  addMessage,
  listMessages,
  addArtifact,
  listArtifacts,
  listAudits
} from './db.mjs';
import { getNetworkEndpoints, getTailscaleStatus, isTailscaleIp, normalizeHubUrl } from './network.mjs';
import { planProject } from './planner.mjs';
import { createScheduler } from './scheduler.mjs';
import { createSupervisor } from './supervisor.mjs';
import { createLocalSwarmManager } from './localSwarm.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.join(__dirname, '..');
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const WORKER_FILE = path.join(ROOT_DIR, 'worker', 'worker.mjs');

const PORT = Number(process.env.PORT || 4800);
const HOST = process.env.HOST || '0.0.0.0';

const app = express();
app.use(express.json({ limit: '5mb' }));

// CORS headers for cross-device / dev usage
app.use((req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PATCH,PUT,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,X-MeshMind-Token');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

const server = http.createServer(app);
const dashboardWss = new WebSocketServer({ noServer: true });
const agentWss = new WebSocketServer({ noServer: true });

const dashboardSockets = new Set();
const agentSockets = new Map(); // agentId -> WebSocket
const apiAgentSessions = new Map(); // agentId -> { lastSeen: number, inbox: Array<object> }

function broadcast(event, data) {
  const payload = JSON.stringify({ event, data, ts: nowIso() });
  for (const ws of dashboardSockets) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(payload);
    }
  }
}

function sendToAgent(agentId, messageObj) {
  const ws = agentSockets.get(agentId);
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(messageObj));
    return true;
  }
  const session = apiAgentSessions.get(agentId);
  if (session) {
    session.inbox.push({ ...messageObj, receivedAt: nowIso() });
    return true;
  }
  return false;
}

function broadcastToAgents(messageObj, excludeAgentId = null) {
  const raw = JSON.stringify(messageObj);
  for (const [id, ws] of agentSockets.entries()) {
    if (id === excludeAgentId) continue;
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(raw);
    }
  }
  for (const [id, session] of apiAgentSessions.entries()) {
    if (id === excludeAgentId) continue;
    session.inbox.push({ ...messageObj, receivedAt: nowIso() });
  }
}

function isAgentConnected(agentId) {
  const ws = agentSockets.get(agentId);
  if (ws && ws.readyState === WebSocket.OPEN) return true;
  return apiAgentSessions.has(agentId);
}

function getCurrentNetwork() {
  return getNetworkEndpoints(PORT, { customHubUrl: getSetting('public_hub_url', '') });
}

function getDesignatedSupervisor() {
  const supId = getSetting('supervisor_agent_id', '');
  if (!supId) return null;
  return getAgent(supId);
}

function forwardMessageToSupervisor(msg) {
  const supId = getSetting('supervisor_agent_id', '');
  if (supId && msg.from_id !== supId) {
    sendToAgent(supId, { type: 'peer:message', payload: msg });
  }
}

function resolveAgentIp(remoteIp, devicePayload, fallback = 'local') {
  const cleanRemote = String(remoteIp || '').trim();
  const isLoopback = !cleanRemote || cleanRemote === '127.0.0.1' || cleanRemote === '::1';
  if (isLoopback && isTailscaleIp(devicePayload?.tailscaleIp)) {
    return devicePayload.tailscaleIp.trim();
  }
  return cleanRemote || fallback;
}

function ensureApiSession(agent) {
  let session = apiAgentSessions.get(agent.id);
  if (!session && !agentSockets.has(agent.id)) {
    session = { lastSeen: Date.now(), inbox: [] };
    apiAgentSessions.set(agent.id, session);
    if (agent.status === 'offline') {
      const nextStatus = agent.current_task_id ? 'working' : 'online';
      db.prepare(`UPDATE agents SET status = ?, last_heartbeat = ? WHERE id = ?`).run(nextStatus, nowIso(), agent.id);
      broadcast('agent:updated', getAgent(agent.id));
    }
  }
  if (session) session.lastSeen = Date.now();
  return session;
}

function buildReviewRequestPacket(supAgent, task, submittingAgent, summary, content) {
  const project = getProject(task.project_id);
  const taskArtifacts = listArtifacts(task.project_id).filter((a) => a.task_id === task.id);
  return {
    type: 'supervisor:review_request',
    payload: {
      project: project
        ? { id: project.id, name: project.name, description: project.description, acceptance_criteria: project.acceptance_criteria }
        : null,
      task,
      submittedBy: submittingAgent
        ? { id: submittingAgent.id, name: submittingAgent.name, hostname: submittingAgent.device_hostname }
        : null,
      summary: summary || '',
      content: content || '',
      artifacts: taskArtifacts,
      reviewEndpoint: `/api/agent-api/${supAgent.id}/review`
    }
  };
}

function deliverPendingReviewsToSupervisor(supAgent) {
  if (!supAgent || getSetting('supervisor_agent_id', '') !== supAgent.id) return;
  const activeProjects = listProjects().filter((p) => p.status === 'active' || p.status === 'at_risk');
  const existingSession = apiAgentSessions.get(supAgent.id);
  for (const proj of activeProjects) {
    const pendingTasks = listTasks(proj.id).filter((t) => t.status === 'in_review');
    for (const task of pendingTasks) {
      if (
        existingSession &&
        existingSession.inbox.some((ev) => ev.type === 'supervisor:review_request' && ev.payload?.task?.id === task.id)
      ) {
        continue;
      }
      const submitter = task.assigned_agent_id ? getAgent(task.assigned_agent_id) : null;
      sendToAgent(
        supAgent.id,
        buildReviewRequestPacket(supAgent, task, submitter, task.deliverable_summary, task.deliverable_content)
      );
    }
  }
}

function routeSubmissionToRemoteSupervisor(task, submittingAgent, payload) {
  const supId = getSetting('supervisor_agent_id', '');
  if (!supId || supId === submittingAgent.id) return false;
  const supAgent = getAgent(supId);
  if (!supAgent) return false;

  db.prepare(
    `UPDATE tasks SET status = 'in_review', progress = 95, deliverable_summary = ?, deliverable_content = ?,
     current_step = ?, current_method = ?, updated_at = ? WHERE id = ?`
  ).run(
    payload.summary || '',
    payload.content || '',
    `Awaiting review from Supervisor (${supAgent.name})`,
    `Routed deliverable to designated remote Supervisor ${supAgent.name}`,
    nowIso(),
    task.id
  );

  db.prepare(
    `UPDATE agents SET status = 'reviewing', current_action = ?,
     current_method = ?, current_progress = 95, last_heartbeat = ? WHERE id = ?`
  ).run(
    `Submitted ${task.code} to Supervisor ${supAgent.name}`,
    `Waiting for ${supAgent.name} to approve or request revision`,
    nowIso(),
    submittingAgent.id
  );

  const updatedTask = getTask(task.id);
  const updatedAgent = getAgent(submittingAgent.id);
  broadcast('task:updated', updatedTask);
  broadcast('agent:updated', updatedAgent);

  // If designated Supervisor is not on a live WebSocket, ensure an inbox queue exists so the review request is not dropped
  if (!agentSockets.has(supAgent.id) && !apiAgentSessions.has(supAgent.id)) {
    apiAgentSessions.set(supAgent.id, { lastSeen: Date.now(), inbox: [] });
  }

  sendToAgent(
    supAgent.id,
    buildReviewRequestPacket(supAgent, updatedTask, submittingAgent, payload.summary, payload.content)
  );

  const notice = addMessage({
    projectId: task.project_id,
    taskId: task.id,
    fromId: submittingAgent.id,
    fromName: submittingAgent.name,
    fromType: 'agent',
    toId: supAgent.id,
    toName: `${supAgent.name} (Supervisor)`,
    kind: 'review',
    content: `Submitted ${task.code} (${task.title}) for your Supervisor review. Summary: ${(payload.summary || '').slice(0, 260)}`
  });
  broadcast('message:created', notice);
  sendToAgent(supAgent.id, { type: 'peer:message', payload: notice });
  return true;
}

// Reset any stale "online/working" agents from previous server runs to offline on startup
db.prepare(`UPDATE agents SET status = 'offline', current_task_id = NULL WHERE status != 'offline'`).run();

const scheduler = createScheduler({ broadcast, sendToAgent, isAgentConnected });
const supervisor = createSupervisor({
  broadcast,
  sendToAgent,
  onTaskApproved: (projectId) => {
    scheduler.reconcileProjectTasks(projectId);
    setTimeout(() => scheduler.autoDispatch(projectId), 350);
  }
});

const localSwarm = createLocalSwarmManager({
  port: PORT,
  getToken: () => getSetting('hub_token')
});

// Upgrade router for /ws/dashboard and /ws/agent
server.on('upgrade', (request, socket, head) => {
  const url = new URL(request.url, `http://${request.headers.host || 'localhost'}`);
  if (url.pathname === '/ws/dashboard') {
    dashboardWss.handleUpgrade(request, socket, head, (ws) => {
      dashboardWss.emit('connection', ws, request);
    });
  } else if (url.pathname === '/ws/agent') {
    agentWss.handleUpgrade(request, socket, head, (ws) => {
      agentWss.emit('connection', ws, request, url);
    });
  } else {
    socket.destroy();
  }
});

// Dashboard WebSocket handler
dashboardWss.on('connection', (ws) => {
  dashboardSockets.add(ws);
  ws.send(JSON.stringify({ event: 'connected', data: { ts: nowIso() } }));
  ws.on('close', () => dashboardSockets.delete(ws));
  ws.on('error', () => dashboardSockets.delete(ws));
});

// Remote Device Agent WebSocket handler
agentWss.on('connection', (ws, req, url) => {
  const remoteIp =
    (req.headers['x-forwarded-for']?.toString().split(',')[0] || req.socket.remoteAddress || '').replace(
      '::ffff:',
      ''
    );
  const queryToken = url.searchParams.get('token') || '';
  let boundAgentId = null;

  ws.on('message', async (raw) => {
    let packet;
    try {
      packet = JSON.parse(raw.toString());
    } catch {
      return;
    }

    const { type, payload = {} } = packet;

    if (type === 'agent:register') {
      const expectedToken = getSetting('hub_token');
      const providedToken = payload.token || queryToken;
      if (expectedToken && providedToken !== expectedToken) {
        ws.send(JSON.stringify({ type: 'error', payload: { message: 'Invalid Hub join token' } }));
        ws.close(4001, 'Unauthorized');
        return;
      }

      const id = payload.id || uid('agt');
      boundAgentId = id;

      // Replace existing socket for same agent ID cleanly
      const oldWs = agentSockets.get(id);
      if (oldWs && oldWs !== ws) {
        try {
          oldWs.close(4000, 'Superseded by reconnect');
        } catch {
          // ignore
        }
      }
      agentSockets.set(id, ws);

      const ts = nowIso();
      const skills = Array.isArray(payload.skills)
        ? payload.skills.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
        : ['general'];

      const existing = getAgent(id);
      const resolvedIp = resolveAgentIp(remoteIp, payload.device, existing?.device_ip || 'local');
      if (existing) {
        db.prepare(
          `UPDATE agents SET name = ?, role = ?, agent_type = ?, executor_mode = ?, skills = ?,
           device_hostname = ?, device_os = ?, device_arch = ?, device_ip = ?,
           cpu_usage = ?, memory_usage = ?, status = 'online', current_task_id = NULL,
           current_action = 'Connected & standing by', current_method = 'Ready for task dispatch',
           current_progress = 0, last_heartbeat = ?, connected_at = ? WHERE id = ?`
        ).run(
          payload.name || existing.name,
          payload.role || existing.role,
          payload.agentType || existing.agent_type,
          payload.executorMode || existing.executor_mode,
          JSON.stringify(skills),
          payload.device?.hostname || existing.device_hostname,
          payload.device?.os || existing.device_os,
          payload.device?.arch || existing.device_arch,
          resolvedIp,
          Number(payload.device?.cpuUsage || 0),
          Number(payload.device?.memoryUsage || 0),
          ts,
          ts,
          id
        );
      } else {
        db.prepare(
          `INSERT INTO agents (id, name, role, agent_type, executor_mode, skills, device_hostname, device_os, device_arch,
           device_ip, cpu_usage, memory_usage, latency_ms, status, current_action, current_method, current_progress,
           tasks_completed, last_heartbeat, connected_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'online', 'Connected & standing by', 'Ready for task dispatch', 0, 0, ?, ?)`
        ).run(
          id,
          payload.name || `Agent-${id.slice(-4)}`,
          payload.role || 'Autonomous Worker',
          payload.agentType || 'cli',
          payload.executorMode || 'auto',
          JSON.stringify(skills),
          payload.device?.hostname || 'remote-device',
          payload.device?.os || 'Unknown OS',
          payload.device?.arch || '',
          resolvedIp,
          Number(payload.device?.cpuUsage || 0),
          Number(payload.device?.memoryUsage || 0),
          ts,
          ts
        );
      }

      const agent = getAgent(id);
      if (payload.designateSupervisor === true) {
        setSetting('supervisor_agent_id', agent.id);
        broadcast('settings:updated', getAllSettings({ maskSecret: true }));
      }
      broadcast('agent:updated', agent);

      const joinAct = addActivity({
        agentId: agent.id,
        agentName: agent.name,
        kind: 'system',
        phase: 'Connected',
        summary: `${agent.name} joined the mesh from ${agent.device_hostname} (${agent.device_os})`,
        method: `Skills: [${agent.skills.join(', ')}] | Mode: ${agent.executor_mode} | IP: ${agent.device_ip}`
      });
      broadcast('activity:created', joinAct);

      ws.send(
        JSON.stringify({
          type: 'agent:registered',
          payload: {
            agent,
            peers: listAgents().filter((a) => a.status !== 'offline' && a.id !== agent.id),
            network: getCurrentNetwork()
          }
        })
      );

      // Replay any pending in_review deliverables if this agent is the designated Supervisor
      deliverPendingReviewsToSupervisor(agent);

      // Notify other peers that a new agent joined
      broadcastToAgents({ type: 'peer:joined', payload: agent }, agent.id);

      // Immediately dispatch any waiting ready tasks across active projects!
      setTimeout(() => scheduler.autoDispatch(), 300);
      return;
    }

    if (!boundAgentId) {
      ws.send(JSON.stringify({ type: 'error', payload: { message: 'Must send agent:register first' } }));
      return;
    }

    const agent = getAgent(boundAgentId);
    if (!agent) return;

    if (type === 'agent:heartbeat') {
      const ts = nowIso();
      const latency = payload.sentAt ? Math.max(1, Date.now() - Number(payload.sentAt)) : agent.latency_ms;
      db.prepare(
        `UPDATE agents SET cpu_usage = ?, memory_usage = ?, latency_ms = ?, last_heartbeat = ? WHERE id = ?`
      ).run(
        payload.cpuUsage !== undefined ? Number(payload.cpuUsage) : agent.cpu_usage,
        payload.memoryUsage !== undefined ? Number(payload.memoryUsage) : agent.memory_usage,
        latency,
        ts,
        agent.id
      );
      broadcast('agent:updated', getAgent(agent.id));
      ws.send(JSON.stringify({ type: 'pong', payload: { ts, serverTime: Date.now() } }));
      return;
    }

    if (type === 'task:progress') {
      const task = getTask(payload.taskId);
      if (!task) return;
      const pct = Math.max(0, Math.min(99, Number(payload.progress ?? task.progress)));
      const step = payload.step || payload.summary || task.current_step;
      const method = payload.method || task.current_method;
      const phase = payload.phase || 'Execution';
      const ts = nowIso();

      db.prepare(
        `UPDATE tasks SET status = CASE WHEN status IN ('assigned', 'revision_requested') THEN 'in_progress' ELSE status END,
         progress = ?, current_step = ?, current_method = ?, updated_at = ? WHERE id = ?`
      ).run(pct, step, method, ts, task.id);

      db.prepare(
        `UPDATE agents SET status = 'working', current_project_id = ?, current_task_id = ?,
         current_action = ?, current_method = ?, current_progress = ?, last_heartbeat = ? WHERE id = ?`
      ).run(task.project_id, task.id, `${task.code}: ${step}`, method, pct, ts, agent.id);

      const act = addActivity({
        projectId: task.project_id,
        taskId: task.id,
        agentId: agent.id,
        agentName: agent.name,
        kind: payload.kind || 'step',
        phase,
        summary: step,
        method,
        details: payload.details || '',
        progress: pct
      });

      broadcast('task:updated', getTask(task.id));
      broadcast('agent:updated', getAgent(agent.id));
      broadcast('activity:created', act);
      return;
    }

    if (type === 'task:artifact') {
      const task = payload.taskId ? getTask(payload.taskId) : null;
      const projectId = payload.projectId || task?.project_id;
      if (!projectId) return;

      const artifact = addArtifact({
        projectId,
        taskId: task?.id || null,
        agentId: agent.id,
        agentName: agent.name,
        title: payload.title || 'Untitled Artifact',
        artifactType: payload.artifactType || 'note',
        filename: payload.filename || '',
        content: payload.content || ''
      });
      broadcast('artifact:created', artifact);

      const act = addActivity({
        projectId,
        taskId: task?.id || null,
        agentId: agent.id,
        agentName: agent.name,
        kind: 'artifact',
        phase: 'Deliverable',
        summary: `Published shared artifact: ${artifact.title}`,
        method: `Stored on shared project blackboard (${artifact.artifact_type}${artifact.filename ? `: ${artifact.filename}` : ''})`,
        details: artifact.content.slice(0, 600)
      });
      broadcast('activity:created', act);
      return;
    }

    if (type === 'task:submit') {
      const task = getTask(payload.taskId);
      if (!task) return;

      // Save any bundled artifacts first
      if (Array.isArray(payload.artifacts)) {
        for (const a of payload.artifacts) {
          const saved = addArtifact({
            projectId: task.project_id,
            taskId: task.id,
            agentId: agent.id,
            agentName: agent.name,
            title: a.title || `${task.code} Artifact`,
            artifactType: a.artifactType || 'note',
            filename: a.filename || '',
            content: a.content || ''
          });
          broadcast('artifact:created', saved);
        }
      }

      const subAct = addActivity({
        projectId: task.project_id,
        taskId: task.id,
        agentId: agent.id,
        agentName: agent.name,
        kind: 'decision',
        phase: 'Submit',
        summary: `Submitted ${task.code} deliverable for Supervisor plan verification`,
        method: payload.method || 'Completed all execution steps and packaged verification notes',
        details: payload.summary || '',
        progress: 95
      });
      broadcast('activity:created', subAct);

      if (routeSubmissionToRemoteSupervisor(task, agent, payload)) {
        return;
      }

      if (getSetting('auto_review', 'true') === 'true') {
        await supervisor.reviewTaskSubmission(task.id, payload);
      } else {
        db.prepare(
          `UPDATE tasks SET status = 'in_review', progress = 95, deliverable_summary = ?, deliverable_content = ?,
           current_step = 'Awaiting manual operator/supervisor review', updated_at = ? WHERE id = ?`
        ).run(payload.summary || '', payload.content || '', nowIso(), task.id);
        broadcast('task:updated', getTask(task.id));
      }
      return;
    }

    if (type === 'task:fail') {
      const task = getTask(payload.taskId);
      if (!task) return;
      const reason = payload.error || 'Unspecified execution error';
      db.prepare(
        `UPDATE tasks SET status = 'failed', current_step = ?, supervisor_feedback = ?, updated_at = ? WHERE id = ?`
      ).run(`Blocked/Failed: ${reason.slice(0, 140)}`, reason, nowIso(), task.id);

      db.prepare(
        `UPDATE agents SET status = 'online', current_task_id = NULL, current_action = ?, current_progress = 0 WHERE id = ?`
      ).run(`Reported error on ${task.code} — standing by`, agent.id);

      broadcast('task:updated', getTask(task.id));
      broadcast('agent:updated', getAgent(agent.id));

      const errMsg = addMessage({
        projectId: task.project_id,
        taskId: task.id,
        fromId: agent.id,
        fromName: agent.name,
        fromType: 'agent',
        toId: 'supervisor',
        toName: getDesignatedSupervisor() ? `${getDesignatedSupervisor().name} (Supervisor)` : 'Supervisor',
        kind: 'alert',
        content: `Encountered failure on ${task.code}: ${reason}`
      });
      broadcast('message:created', errMsg);
      forwardMessageToSupervisor(errMsg);
      await supervisor.evaluateProjectGoal(task.project_id, 'anomaly');
      return;
    }

    if (type === 'agent:message') {
      const toId = payload.toId || 'all';
      const designatedSup = getDesignatedSupervisor();
      let toName = payload.toName || (toId === 'all' ? 'All Agents' : toId === 'supervisor' ? 'Supervisor' : toId);
      if (toId === 'supervisor' && designatedSup) {
        toName = `${designatedSup.name} (Supervisor)`;
      } else if (toId !== 'all' && toId !== 'supervisor') {
        const target = getAgent(toId);
        if (target) toName = target.name;
      }

      const isSup = getSetting('supervisor_agent_id', '') === agent.id;
      const msg = addMessage({
        projectId: payload.projectId || agent.current_project_id || null,
        taskId: payload.taskId || agent.current_task_id || null,
        fromId: agent.id,
        fromName: isSup ? `${agent.name} (Supervisor)` : agent.name,
        fromType: isSup ? 'supervisor' : 'agent',
        toId,
        toName,
        kind: payload.kind || (toId === 'all' ? 'broadcast' : 'direct'),
        content: String(payload.content || '').trim(),
        metadata: payload.metadata || {}
      });
      broadcast('message:created', msg);

      // Route to target remote device(s)!
      if (toId === 'all') {
        broadcastToAgents({ type: 'peer:message', payload: msg }, agent.id);
      } else if (toId === 'supervisor') {
        forwardMessageToSupervisor(msg);
      } else {
        sendToAgent(toId, { type: 'peer:message', payload: msg });
      }
      return;
    }

    if (type === 'context:fetch') {
      const projectId = payload.projectId || agent.current_project_id;
      ws.send(
        JSON.stringify({
          type: 'context:data',
          payload: {
            project: projectId ? getProject(projectId) : null,
            tasks: projectId ? listTasks(projectId) : [],
            artifacts: projectId ? listArtifacts(projectId) : [],
            peers: listAgents().filter((a) => a.status !== 'offline')
          }
        })
      );
    }
  });

  ws.on('close', () => {
    if (boundAgentId && agentSockets.get(boundAgentId) === ws) {
      agentSockets.delete(boundAgentId);
      scheduler.handleAgentDisconnect(boundAgentId, 'Socket closed');
    }
  });

  ws.on('error', () => {
    if (boundAgentId && agentSockets.get(boundAgentId) === ws) {
      agentSockets.delete(boundAgentId);
      scheduler.handleAgentDisconnect(boundAgentId, 'Connection error');
    }
  });
});

// Watchdog: every 20s check agent heartbeats & stalled tasks
setInterval(async () => {
  const now = Date.now();
  const agents = listAgents().filter((a) => a.status !== 'offline');
  for (const agent of agents) {
    if (!isAgentConnected(agent.id)) {
      scheduler.handleAgentDisconnect(agent.id, 'Heartbeat lost');
      continue;
    }
    const ageSec = (now - new Date(agent.last_heartbeat).getTime()) / 1000;
    if (ageSec > 90) {
      sendToAgent(agent.id, { type: 'supervisor:ping', payload: { reason: 'Heartbeat check' } });
    }
  }

  // Check active projects for stalled tasks
  const stallSec = Number(getSetting('stall_timeout_sec', '90')) || 90;
  for (const project of listProjects().filter((p) => p.status === 'active')) {
    const tasks = listTasks(project.id);
    let anyStalled = false;
    for (const t of tasks) {
      if (t.status === 'in_progress' && t.updated_at) {
        const ageSec = (now - new Date(t.updated_at).getTime()) / 1000;
        if (ageSec > stallSec && t.assigned_agent_id) {
          anyStalled = true;
          sendToAgent(t.assigned_agent_id, {
            type: 'supervisor:checkin',
            payload: { taskId: t.id, taskCode: t.code, message: `Supervisor check-in: please report progress on ${t.code}` }
          });
        }
      }
    }
    if (anyStalled) {
      await supervisor.evaluateProjectGoal(project.id, 'anomaly');
    }
  }
}, 20000);

// ======================== REST API ========================

app.get('/api/health', (_req, res) => {
  res.json({
    ok: true,
    uptimeSec: Math.round(process.uptime()),
    connectedAgents: agentSockets.size + apiAgentSessions.size,
    wsAgents: agentSockets.size,
    apiAgents: apiAgentSessions.size,
    dashboardClients: dashboardSockets.size,
    network: getCurrentNetwork()
  });
});

app.get('/api/network/tailscale', async (_req, res) => {
  const customHubUrl = getSetting('public_hub_url', '');
  const network = getCurrentNetwork();
  const tailscale = await getTailscaleStatus(PORT, { customHubUrl });
  res.json({ network, tailscale });
});

app.get('/api/bootstrap', (req, res) => {
  const projects = listProjects();
  const requestedId = req.query.projectId?.toString();
  const activeProject = (requestedId && getProject(requestedId)) || projects[0] || null;
  const projectId = activeProject?.id || null;

  res.json({
    network: getCurrentNetwork(),
    settings: getAllSettings({ maskSecret: true }),
    projects,
    activeProjectId: projectId,
    agents: listAgents(),
    localWorkers: localSwarm.listManaged(),
    tasks: projectId ? listTasks(projectId) : [],
    messages: listMessages(projectId, 200),
    activities: listActivities({ projectId, limit: 200 }),
    artifacts: projectId ? listArtifacts(projectId) : [],
    audits: projectId ? listAudits(projectId, 25) : []
  });
});

app.get('/api/projects', (_req, res) => {
  res.json({ projects: listProjects() });
});

app.get('/api/projects/:id', (req, res) => {
  const project = getProject(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found' });
  res.json({
    project,
    tasks: listTasks(project.id),
    messages: listMessages(project.id, 200),
    activities: listActivities({ projectId: project.id, limit: 200 }),
    artifacts: listArtifacts(project.id),
    audits: listAudits(project.id, 25)
  });
});

app.post('/api/projects', async (req, res) => {
  try {
    const { name, description, context = '', acceptanceCriteria = [], autoStart = true } = req.body || {};
    if (!name?.trim() || !description?.trim()) {
      return res.status(400).json({ error: 'Project name and description are required' });
    }

    const plan = await planProject({
      name: name.trim(),
      description: description.trim(),
      context: context.trim(),
      acceptanceCriteria: Array.isArray(acceptanceCriteria)
        ? acceptanceCriteria
        : String(acceptanceCriteria || '')
            .split('\n')
            .map((s) => s.trim())
            .filter(Boolean)
    });

    const projectId = uid('prj');
    const ts = nowIso();

    db.prepare(
      `INSERT INTO projects (id, name, description, context, acceptance_criteria, status, plan_summary,
       plan_adherence_score, goal_reached, goal_verdict, goal_report, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 100, 0, 'Not Started', ?, ?, ?)`
    ).run(
      projectId,
      name.trim(),
      description.trim(),
      context.trim(),
      JSON.stringify(plan.acceptance_criteria),
      autoStart ? 'active' : 'paused',
      plan.plan_summary,
      plan.plan_summary,
      ts,
      ts
    );

    // Map codes -> newly created task IDs
    const codeToId = new Map();
    for (const t of plan.tasks) {
      codeToId.set(t.code, uid('tsk'));
    }

    const insertTask = db.prepare(
      `INSERT INTO tasks (id, project_id, code, title, description, expected_method, acceptance_criteria,
       required_skills, depends_on, priority, status, progress, current_step, current_method,
       plan_adherence, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 100, ?)`
    );

    for (const t of plan.tasks) {
      const id = codeToId.get(t.code);
      const depIds = (t.depends_on_codes || []).map((c) => codeToId.get(c)).filter(Boolean);
      const initialStatus = depIds.length === 0 ? 'ready' : 'pending';
      insertTask.run(
        id,
        projectId,
        t.code,
        t.title,
        t.description,
        t.expected_method,
        JSON.stringify(t.acceptance_criteria || []),
        JSON.stringify(t.required_skills || ['general']),
        JSON.stringify(depIds),
        t.priority || 'medium',
        initialStatus,
        initialStatus === 'ready' ? 'Ready for agent dispatch' : `Waiting on ${(t.depends_on_codes || []).join(', ')}`,
        t.expected_method,
        ts
      );
    }

    const project = getProject(projectId);
    const tasks = listTasks(projectId);

    broadcast('project:created', { project, tasks });

    const planAct = addActivity({
      projectId,
      agentId: 'supervisor',
      agentName: 'Planner',
      kind: 'supervisor',
      phase: 'Planning',
      summary: `Decomposed "${project.name}" into ${tasks.length} tasks (${plan.engine})`,
      method: plan.plan_summary,
      details: tasks.map((t) => `${t.code}: ${t.title} [${t.required_skills.join(', ')}]`).join('\n')
    });
    broadcast('activity:created', planAct);

    const planMsg = addMessage({
      projectId,
      fromId: 'supervisor',
      fromName: 'Supervisor',
      fromType: 'supervisor',
      toId: 'all',
      toName: 'All Agents',
      kind: 'broadcast',
      content: `New project "${project.name}" initialized! ${plan.plan_summary} ${tasks.filter((t) => t.status === 'ready').length} root task(s) are ready for dispatch.`
    });
    broadcast('message:created', planMsg);

    await supervisor.evaluateProjectGoal(projectId, 'auto');
    if (autoStart) {
      setTimeout(() => scheduler.autoDispatch(projectId), 250);
    }

    res.status(201).json({
      project: getProject(projectId),
      tasks: listTasks(projectId),
      engine: plan.engine
    });
  } catch (err) {
    console.error('[POST /api/projects]', err);
    res.status(500).json({ error: err.message });
  }
});

app.patch('/api/projects/:id', (req, res) => {
  const project = getProject(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found' });

  const nextStatus = req.body.status || project.status;
  db.prepare(`UPDATE projects SET status = ?, updated_at = ? WHERE id = ?`).run(nextStatus, nowIso(), project.id);
  const updated = getProject(project.id);
  broadcast('project:updated', updated);

  if (nextStatus === 'active') {
    setTimeout(() => scheduler.autoDispatch(project.id), 200);
  }
  res.json({ project: updated });
});

app.delete('/api/projects/:id', (req, res) => {
  const project = getProject(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found' });

  // Free any agents working on this project
  const affectedAgents = listAgents().filter((a) => a.current_project_id === project.id);
  for (const ag of affectedAgents) {
    if (ag.current_task_id) {
      sendToAgent(ag.id, { type: 'task:cancel', payload: { taskId: ag.current_task_id, reason: 'Project deleted' } });
    }
    db.prepare(
      `UPDATE agents SET status = CASE WHEN status = 'offline' THEN 'offline' ELSE 'online' END,
       current_project_id = NULL, current_task_id = NULL, current_action = 'Standing by', current_progress = 0 WHERE id = ?`
    ).run(ag.id);
    broadcast('agent:updated', getAgent(ag.id));
  }

  db.prepare('DELETE FROM activities WHERE project_id = ?').run(project.id);
  db.prepare('DELETE FROM messages WHERE project_id = ?').run(project.id);
  db.prepare('DELETE FROM projects WHERE id = ?').run(project.id);
  broadcast('project:deleted', { id: project.id });
  res.json({ ok: true });
});

app.post('/api/projects/:id/tasks', (req, res) => {
  const project = getProject(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found' });

  const { title, description, expectedMethod = '', requiredSkills = ['general'], dependsOn = [], priority = 'medium', acceptanceCriteria = [] } =
    req.body || {};
  if (!title?.trim()) return res.status(400).json({ error: 'Task title is required' });

  const existing = listTasks(project.id);
  const code = `T${existing.length + 1}`;
  const id = uid('tsk');
  const ts = nowIso();
  const byId = new Map(existing.map((t) => [t.id, t]));
  const depsMet = (dependsOn || []).every((depId) => byId.get(depId)?.status === 'approved');
  const status = depsMet ? 'ready' : 'pending';

  db.prepare(
    `INSERT INTO tasks (id, project_id, code, title, description, expected_method, acceptance_criteria,
     required_skills, depends_on, priority, status, progress, current_step, current_method, plan_adherence, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 100, ?)`
  ).run(
    id,
    project.id,
    code,
    title.trim(),
    (description || title).trim(),
    expectedMethod.trim() || 'Follow project specs and report steps live.',
    JSON.stringify(acceptanceCriteria),
    JSON.stringify(requiredSkills),
    JSON.stringify(dependsOn),
    priority,
    status,
    status === 'ready' ? 'Ready for dispatch' : 'Waiting on dependencies',
    expectedMethod.trim() || 'Custom task execution',
    ts
  );

  const task = getTask(id);
  broadcast('task:updated', task);
  setTimeout(() => scheduler.autoDispatch(project.id), 250);
  res.status(201).json({ task });
});

app.post('/api/projects/:id/audit', async (req, res) => {
  const result = await supervisor.evaluateProjectGoal(req.params.id, 'manual');
  if (!result) return res.status(404).json({ error: 'Project not found' });
  res.json(result);
});

app.post('/api/projects/:id/dispatch', (req, res) => {
  const project = getProject(req.params.id);
  if (!project) return res.status(404).json({ error: 'Project not found' });
  const dispatched = scheduler.autoDispatch(project.id);
  res.json({ dispatched });
});

app.post('/api/tasks/:id/assign', (req, res) => {
  const { agentId } = req.body || {};
  if (!agentId) return res.status(400).json({ error: 'agentId is required' });
  const result = scheduler.assignTaskToAgent(req.params.id, agentId, {
    reason: 'Manually assigned by human operator'
  });
  if (!result) return res.status(404).json({ error: 'Task or agent not found' });
  if (result.error) return res.status(400).json(result);
  res.json(result);
});

app.post('/api/tasks/:id/review', async (req, res) => {
  const task = getTask(req.params.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  const { verdict = 'approved', feedback = '', planAdherence = 100, reviewerName = 'Supervisor' } = req.body || {};
  const agent = task.assigned_agent_id ? getAgent(task.assigned_agent_id) : null;

  if (verdict === 'approved') {
    const score = Math.max(0, Math.min(100, Number(planAdherence) || 100));
    const reviewNote = feedback || 'Code & tests verified and approved by Supervisor';
    db.prepare(
      `UPDATE tasks SET status = 'approved', supervisor_verdict = 'approved', supervisor_feedback = ?,
       plan_adherence = ?, progress = 100, current_step = 'Verified & Approved by Supervisor',
       current_method = 'Passed real code, build, and acceptance verification checks',
       completed_at = ?, updated_at = ? WHERE id = ?`
    ).run(reviewNote, score, nowIso(), nowIso(), task.id);

    if (agent) {
      db.prepare(
        `UPDATE agents SET status = CASE WHEN status = 'offline' THEN 'offline' ELSE 'online' END,
         current_task_id = NULL, current_action = ?, current_method = 'Idle — ready for next scheduled task',
         current_progress = 0, tasks_completed = tasks_completed + 1 WHERE id = ?`
      ).run(`Standing by (completed ${task.code})`, agent.id);
      broadcast('agent:updated', getAgent(agent.id));
    }

    const updated = getTask(task.id);
    broadcast('task:updated', updated);

    const approveAct = addActivity({
      projectId: task.project_id,
      taskId: task.id,
      agentId: 'supervisor',
      agentName: reviewerName,
      kind: 'supervisor',
      phase: 'Verified',
      summary: `Approved ${task.code} (${task.title}) — Plan Adherence ${score}%`,
      method: 'Real code/build/test verification gate passed; unlocking downstream tasks',
      details: reviewNote,
      progress: 100
    });
    broadcast('activity:created', approveAct);

    const approveMsg = addMessage({
      projectId: task.project_id,
      taskId: task.id,
      fromId: 'supervisor',
      fromName: reviewerName,
      fromType: 'supervisor',
      toId: agent?.id || 'all',
      toName: agent?.name || 'All Agents',
      kind: 'review',
      content: `[APPROVED ${task.code}] Adherence ${score}%. ${reviewNote}`,
      metadata: { verdict: 'approved', planAdherence: score }
    });
    broadcast('message:created', approveMsg);

    const allTasks = listTasks(task.project_id);
    const downstream = allTasks.filter((t) => t.depends_on.includes(task.id));
    if (downstream.length > 0) {
      const arts = listArtifacts(task.project_id).filter((a) => a.task_id === task.id);
      const handoffMsg = addMessage({
        projectId: task.project_id,
        taskId: task.id,
        fromId: agent?.id || 'supervisor',
        fromName: agent?.name || reviewerName,
        fromType: agent ? 'agent' : 'supervisor',
        toId: 'all',
        toName: `Downstream (${downstream.map((d) => d.code).join(', ')})`,
        kind: 'handoff',
        content: `Handoff from ${task.code}: ${(updated.deliverable_summary || task.title).slice(0, 260)}${
          arts.length ? ` | Shared artifacts: ${arts.map((a) => a.title).join(', ')}` : ''
        }`,
        metadata: { sourceTaskCode: task.code, downstreamTaskCodes: downstream.map((d) => d.code) }
      });
      broadcast('message:created', handoffMsg);
    }

    scheduler.reconcileProjectTasks(task.project_id);
    await supervisor.evaluateProjectGoal(task.project_id, 'manual');
    setTimeout(() => scheduler.autoDispatch(task.project_id), 250);
    return res.json({ task: updated });
  }

  // Manual / code-verified revision request
  const nextRev = (task.revision_count || 0) + 1;
  const revScore = Math.max(0, Math.min(100, Number(planAdherence) || 68));
  const revFeedback = feedback || 'Supervisor requested revisions after code verification.';
  db.prepare(
    `UPDATE tasks SET status = 'revision_requested', supervisor_verdict = 'revision_requested',
     supervisor_feedback = ?, plan_adherence = ?, revision_count = ?, progress = 70,
     current_step = ?, current_method = 'Addressing Supervisor code-review feedback', updated_at = ? WHERE id = ?`
  ).run(revFeedback, revScore, nextRev, `Revision #${nextRev} requested`, nowIso(), task.id);

  const updated = getTask(task.id);
  broadcast('task:updated', updated);

  const revAct = addActivity({
    projectId: task.project_id,
    taskId: task.id,
    agentId: 'supervisor',
    agentName: reviewerName,
    kind: 'supervisor',
    phase: 'Revision',
    summary: `Requested revision #${nextRev} on ${task.code} (Adherence ${revScore}%)`,
    method: 'Code verification gate detected gap and routed corrective instructions to agent',
    details: revFeedback,
    progress: 70
  });
  broadcast('activity:created', revAct);

  const msg = addMessage({
    projectId: task.project_id,
    taskId: task.id,
    fromId: 'supervisor',
    fromName: reviewerName,
    fromType: 'supervisor',
    toId: agent?.id || 'all',
    toName: agent?.name || 'All Agents',
    kind: 'review',
    content: `[REVISION REQUESTED on ${task.code}] ${revFeedback}`
  });
  broadcast('message:created', msg);

  if (agent) {
    db.prepare(
      `UPDATE agents SET status = 'working', current_action = ?, current_method = ?, current_progress = 70 WHERE id = ?`
    ).run(`Revising ${task.code} per Supervisor feedback`, revFeedback.slice(0, 140), agent.id);
    broadcast('agent:updated', getAgent(agent.id));

    const project = getProject(task.project_id);
    sendToAgent(agent.id, {
      type: 'task:revision',
      payload: { project, task: updated, feedback: revFeedback, revision: nextRev }
    });
  }
  await supervisor.evaluateProjectGoal(task.project_id, 'manual');
  res.json({ task: updated });
});

app.post('/api/tasks/:id/reset', (req, res) => {
  const task = getTask(req.params.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  if (task.assigned_agent_id) {
    sendToAgent(task.assigned_agent_id, { type: 'task:cancel', payload: { taskId: task.id, reason: 'Task reset by operator' } });
    db.prepare(
      `UPDATE agents SET status = CASE WHEN status = 'offline' THEN 'offline' ELSE 'online' END,
       current_task_id = NULL, current_action = 'Standing by', current_progress = 0 WHERE id = ?`
    ).run(task.assigned_agent_id);
    broadcast('agent:updated', getAgent(task.assigned_agent_id));
  }
  db.prepare(
    `UPDATE tasks SET status = 'ready', assigned_agent_id = NULL, progress = 0,
     current_step = 'Reset to ready queue', updated_at = ? WHERE id = ?`
  ).run(nowIso(), task.id);
  const updated = getTask(task.id);
  broadcast('task:updated', updated);
  setTimeout(() => scheduler.autoDispatch(task.project_id), 250);
  res.json({ task: updated });
});

app.delete('/api/agents/:id', (req, res) => {
  const agent = getAgent(req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  const ws = agentSockets.get(agent.id);
  if (ws) {
    try {
      ws.close(4002, 'Removed by operator');
    } catch {
      // ignore
    }
    agentSockets.delete(agent.id);
  }
  apiAgentSessions.delete(agent.id);
  if (agent.current_task_id) {
    scheduler.handleAgentDisconnect(agent.id, 'Removed by operator');
  }
  db.prepare('DELETE FROM agents WHERE id = ?').run(agent.id);
  if (getSetting('supervisor_agent_id', '') === agent.id) {
    setSetting('supervisor_agent_id', '');
    broadcast('settings:updated', getAllSettings({ maskSecret: true }));
  }
  broadcast('agent:deleted', { id: agent.id });
  res.json({ ok: true });
});

// ======================== EXTERNAL AGENT CONTROL REST API ========================
function requireAgentApiToken(req, res, next) {
  const expected = getSetting('hub_token');
  const provided =
    req.headers['x-meshmind-token']?.toString() ||
    req.query.token?.toString() ||
    req.body?.token?.toString() ||
    '';
  if (expected && provided !== expected) {
    return res.status(401).json({ error: 'Invalid or missing Hub join token (X-MeshMind-Token)' });
  }
  next();
}

app.post('/api/agent-api/register', requireAgentApiToken, (req, res) => {
  const payload = req.body || {};
  const id = payload.id || uid('agt');
  const remoteIp =
    (req.headers['x-forwarded-for']?.toString().split(',')[0] || req.socket.remoteAddress || '').replace(
      '::ffff:',
      ''
    );
  const ts = nowIso();
  const skills = Array.isArray(payload.skills)
    ? payload.skills.map((s) => String(s).trim().toLowerCase()).filter(Boolean)
    : ['general'];

  const existingSession = apiAgentSessions.get(id);
  apiAgentSessions.set(id, { lastSeen: Date.now(), inbox: existingSession ? existingSession.inbox : [] });

  const existing = getAgent(id);
  const resolvedIp = resolveAgentIp(remoteIp, payload.device, existing?.device_ip || '127.0.0.1');
  if (existing) {
    db.prepare(
      `UPDATE agents SET name = ?, role = ?, agent_type = ?, executor_mode = ?, skills = ?,
       device_hostname = ?, device_os = ?, device_arch = ?, device_ip = ?,
       cpu_usage = ?, memory_usage = ?, latency_ms = ?, status = 'online', current_task_id = NULL,
       current_action = 'Connected via Agent Control API — standing by',
       current_method = 'Ready for orchestrated subagent execution',
       current_progress = 0, last_heartbeat = ?, connected_at = ? WHERE id = ?`
    ).run(
      payload.name || existing.name,
      payload.role || existing.role,
      payload.agentType || 'api-agent',
      payload.executorMode || 'subagent-api',
      JSON.stringify(skills),
      payload.device?.hostname || existing.device_hostname,
      payload.device?.os || existing.device_os,
      payload.device?.arch || existing.device_arch,
      resolvedIp,
      Number(payload.device?.cpuUsage || 12),
      Number(payload.device?.memoryUsage || 34),
      Number(payload.device?.latencyMs || 4),
      ts,
      ts,
      id
    );
  } else {
    db.prepare(
      `INSERT INTO agents (id, name, role, agent_type, executor_mode, skills, device_hostname, device_os, device_arch,
       device_ip, cpu_usage, memory_usage, latency_ms, status, current_action, current_method, current_progress,
       tasks_completed, last_heartbeat, connected_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'online', 'Connected via Agent Control API — standing by', 'Ready for orchestrated subagent execution', 0, 0, ?, ?)`
    ).run(
      id,
      payload.name || `API-Agent-${id.slice(-4)}`,
      payload.role || 'API-Controlled Autonomous Subagent',
      payload.agentType || 'api-agent',
      payload.executorMode || 'subagent-api',
      JSON.stringify(skills),
      payload.device?.hostname || 'antigravity-api-gateway',
      payload.device?.os || 'Managed Subagent Runtime',
      payload.device?.arch || 'api',
      resolvedIp,
      Number(payload.device?.cpuUsage || 12),
      Number(payload.device?.memoryUsage || 34),
      Number(payload.device?.latencyMs || 4),
      ts,
      ts
    );
  }

  const agent = getAgent(id);
  if (payload.designateSupervisor === true) {
    setSetting('supervisor_agent_id', agent.id);
    broadcast('settings:updated', getAllSettings({ maskSecret: true }));
  }
  broadcast('agent:updated', agent);
  deliverPendingReviewsToSupervisor(agent);

  const joinAct = addActivity({
    agentId: agent.id,
    agentName: agent.name,
    kind: 'system',
    phase: 'Connected',
    summary: `${agent.name} joined via Agent Control API (${agent.device_hostname})`,
    method: `Skills: [${agent.skills.join(', ')}] | Mode: ${agent.executor_mode}`
  });
  broadcast('activity:created', joinAct);
  broadcastToAgents({ type: 'peer:joined', payload: agent }, agent.id);

  if (payload.autoDispatch !== false) {
    scheduler.autoDispatch();
  }
  const session = apiAgentSessions.get(id);
  res.status(201).json({
    agent: getAgent(id),
    peers: listAgents().filter((a) => a.status !== 'offline' && a.id !== id),
    inbox: session ? session.inbox : []
  });
});

app.post('/api/agent-api/:id/heartbeat', requireAgentApiToken, (req, res) => {
  const agent = getAgent(req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  const session = ensureApiSession(agent) || { lastSeen: Date.now(), inbox: [] };
  session.lastSeen = Date.now();
  apiAgentSessions.set(agent.id, session);

  const ts = nowIso();
  const { cpuUsage, memoryUsage, latencyMs } = req.body || {};
  db.prepare(`UPDATE agents SET cpu_usage = ?, memory_usage = ?, latency_ms = ?, last_heartbeat = ? WHERE id = ?`).run(
    cpuUsage !== undefined ? Number(cpuUsage) : agent.cpu_usage,
    memoryUsage !== undefined ? Number(memoryUsage) : agent.memory_usage,
    latencyMs !== undefined ? Number(latencyMs) : agent.latency_ms,
    ts,
    agent.id
  );
  broadcast('agent:updated', getAgent(agent.id));
  res.json({ ok: true, ts, inboxCount: session.inbox.length });
});

app.get('/api/agent-api/:id/poll', requireAgentApiToken, (req, res) => {
  const agent = getAgent(req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  const session = ensureApiSession(agent);
  if (!session) return res.status(409).json({ error: 'Agent session not registered via API' });
  const peek = req.query.peek === '1' || req.query.peek === 'true';
  const events = peek ? [...session.inbox] : session.inbox.splice(0, session.inbox.length);
  res.json({ agent: getAgent(agent.id), events });
});

app.post('/api/agent-api/:id/progress', requireAgentApiToken, (req, res) => {
  const agent = getAgent(req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  const payload = req.body || {};
  const taskId = payload.taskId || agent.current_task_id;
  const task = taskId ? getTask(taskId) : null;
  if (!task) return res.status(404).json({ error: 'Active task not found' });

  const session = apiAgentSessions.get(agent.id);
  if (session) session.lastSeen = Date.now();

  const pct = Math.max(0, Math.min(99, Number(payload.progress ?? task.progress)));
  const step = payload.step || payload.summary || task.current_step;
  const method = payload.method || task.current_method;
  const phase = payload.phase || 'Execution';
  const ts = nowIso();

  db.prepare(
    `UPDATE tasks SET status = CASE WHEN status IN ('assigned', 'revision_requested') THEN 'in_progress' ELSE status END,
     progress = ?, current_step = ?, current_method = ?, updated_at = ? WHERE id = ?`
  ).run(pct, step, method, ts, task.id);

  db.prepare(
    `UPDATE agents SET status = 'working', current_project_id = ?, current_task_id = ?,
     current_action = ?, current_method = ?, current_progress = ?,
     cpu_usage = COALESCE(?, cpu_usage), memory_usage = COALESCE(?, memory_usage),
     last_heartbeat = ? WHERE id = ?`
  ).run(
    task.project_id,
    task.id,
    `${task.code}: ${step}`,
    method,
    pct,
    payload.cpuUsage !== undefined ? Number(payload.cpuUsage) : null,
    payload.memoryUsage !== undefined ? Number(payload.memoryUsage) : null,
    ts,
    agent.id
  );

  const act = addActivity({
    projectId: task.project_id,
    taskId: task.id,
    agentId: agent.id,
    agentName: agent.name,
    kind: payload.kind || 'step',
    phase,
    summary: step,
    method,
    details: payload.details || '',
    progress: pct
  });

  const updatedTask = getTask(task.id);
  const updatedAgent = getAgent(agent.id);
  broadcast('task:updated', updatedTask);
  broadcast('agent:updated', updatedAgent);
  broadcast('activity:created', act);
  res.json({ ok: true, task: updatedTask, agent: updatedAgent, activity: act });
});

app.post('/api/agent-api/:id/artifact', requireAgentApiToken, (req, res) => {
  const agent = getAgent(req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  const payload = req.body || {};
  const task = payload.taskId ? getTask(payload.taskId) : agent.current_task_id ? getTask(agent.current_task_id) : null;
  const projectId = payload.projectId || task?.project_id || agent.current_project_id;
  if (!projectId) return res.status(400).json({ error: 'projectId or taskId is required' });

  const artifact = addArtifact({
    projectId,
    taskId: task?.id || null,
    agentId: agent.id,
    agentName: agent.name,
    title: payload.title || 'Untitled Artifact',
    artifactType: payload.artifactType || 'code',
    filename: payload.filename || '',
    content: payload.content || ''
  });
  broadcast('artifact:created', artifact);

  const act = addActivity({
    projectId,
    taskId: task?.id || null,
    agentId: agent.id,
    agentName: agent.name,
    kind: 'artifact',
    phase: 'Deliverable',
    summary: `Published shared artifact: ${artifact.title}`,
    method: `Stored on shared project blackboard (${artifact.artifact_type}${artifact.filename ? `: ${artifact.filename}` : ''})`,
    details: artifact.content.slice(0, 600)
  });
  broadcast('activity:created', act);
  res.status(201).json({ artifact });
});

app.post('/api/agent-api/:id/message', requireAgentApiToken, (req, res) => {
  const agent = getAgent(req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  const payload = req.body || {};
  if (!payload.content?.trim()) return res.status(400).json({ error: 'Message content is required' });

  const toId = payload.toId || 'all';
  let toName = payload.toName || (toId === 'all' ? 'All Agents' : toId === 'supervisor' ? 'Supervisor' : toId);
  if (toId !== 'all' && toId !== 'supervisor') {
    const target = getAgent(toId);
    if (target) toName = target.name;
  }

  const isSup = getSetting('supervisor_agent_id', '') === agent.id;
  const msg = addMessage({
    projectId: payload.projectId || agent.current_project_id || null,
    taskId: payload.taskId || agent.current_task_id || null,
    fromId: agent.id,
    fromName: isSup ? `${agent.name} (Supervisor)` : agent.name,
    fromType: isSup ? 'supervisor' : 'agent',
    toId,
    toName: toId === 'supervisor' && getDesignatedSupervisor() ? `${getDesignatedSupervisor().name} (Supervisor)` : toName,
    kind: payload.kind || (toId === 'all' ? 'broadcast' : 'direct'),
    content: payload.content.trim(),
    metadata: payload.metadata || {}
  });
  broadcast('message:created', msg);

  if (toId === 'all') {
    broadcastToAgents({ type: 'peer:message', payload: msg }, agent.id);
  } else if (toId === 'supervisor') {
    forwardMessageToSupervisor(msg);
  } else {
    sendToAgent(toId, { type: 'peer:message', payload: msg });
  }
  res.status(201).json({ message: msg });
});

app.post('/api/agent-api/:id/submit', requireAgentApiToken, async (req, res) => {
  const agent = getAgent(req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  const payload = req.body || {};
  const taskId = payload.taskId || agent.current_task_id;
  const task = taskId ? getTask(taskId) : null;
  if (!task) return res.status(404).json({ error: 'Task not found' });

  if (Array.isArray(payload.artifacts)) {
    for (const a of payload.artifacts) {
      const saved = addArtifact({
        projectId: task.project_id,
        taskId: task.id,
        agentId: agent.id,
        agentName: agent.name,
        title: a.title || `${task.code} Artifact`,
        artifactType: a.artifactType || 'code',
        filename: a.filename || '',
        content: a.content || ''
      });
      broadcast('artifact:created', saved);
    }
  }

  const subAct = addActivity({
    projectId: task.project_id,
    taskId: task.id,
    agentId: agent.id,
    agentName: agent.name,
    kind: 'decision',
    phase: 'Submit',
    summary: `Submitted ${task.code} deliverable for Supervisor code verification`,
    method: payload.method || 'Completed real implementation and packaged verification evidence',
    details: payload.summary || '',
    progress: 95
  });
  broadcast('activity:created', subAct);

  if (routeSubmissionToRemoteSupervisor(task, agent, payload)) {
    return res.json({ ok: true, routedToSupervisor: getSetting('supervisor_agent_id'), task: getTask(task.id), agent: getAgent(agent.id) });
  }

  if (getSetting('auto_review', 'true') === 'true') {
    const result = await supervisor.reviewTaskSubmission(task.id, payload);
    return res.json({ ok: true, review: result });
  }

  db.prepare(
    `UPDATE tasks SET status = 'in_review', progress = 95, deliverable_summary = ?, deliverable_content = ?,
     current_step = 'Awaiting code-verified Supervisor review',
     current_method = 'Submitted real code & artifacts for Supervisor verification gate', updated_at = ? WHERE id = ?`
  ).run(payload.summary || '', payload.content || '', nowIso(), task.id);

  db.prepare(
    `UPDATE agents SET status = 'reviewing', current_action = ?,
     current_method = 'Awaiting Supervisor code/test verification gate', current_progress = 95, last_heartbeat = ? WHERE id = ?`
  ).run(`Submitted ${task.code} for Supervisor review`, nowIso(), agent.id);

  const updatedTask = getTask(task.id);
  const updatedAgent = getAgent(agent.id);
  broadcast('task:updated', updatedTask);
  broadcast('agent:updated', updatedAgent);
  res.json({ ok: true, task: updatedTask, agent: updatedAgent });
});

app.post('/api/agent-api/:id/fail', requireAgentApiToken, async (req, res) => {
  const agent = getAgent(req.params.id);
  if (!agent) return res.status(404).json({ error: 'Agent not found' });
  const payload = req.body || {};
  const taskId = payload.taskId || agent.current_task_id;
  const task = taskId ? getTask(taskId) : null;
  if (!task) return res.status(404).json({ error: 'Task not found' });

  const reason = payload.error || 'Unspecified execution error';
  db.prepare(`UPDATE tasks SET status = 'failed', current_step = ?, supervisor_feedback = ?, updated_at = ? WHERE id = ?`).run(
    `Blocked/Failed: ${reason.slice(0, 140)}`,
    reason,
    nowIso(),
    task.id
  );
  db.prepare(
    `UPDATE agents SET status = 'online', current_task_id = NULL, current_action = ?, current_progress = 0 WHERE id = ?`
  ).run(`Reported error on ${task.code} — standing by`, agent.id);
  broadcast('task:updated', getTask(task.id));
  broadcast('agent:updated', getAgent(agent.id));
  const errMsg = addMessage({
    projectId: task.project_id,
    taskId: task.id,
    fromId: agent.id,
    fromName: agent.name,
    fromType: 'agent',
    toId: 'supervisor',
    toName: getDesignatedSupervisor() ? `${getDesignatedSupervisor().name} (Supervisor)` : 'Supervisor',
    kind: 'alert',
    content: `Encountered failure on ${task.code}: ${reason}`
  });
  broadcast('message:created', errMsg);
  forwardMessageToSupervisor(errMsg);
  await supervisor.evaluateProjectGoal(task.project_id, 'anomaly');
  res.json({ ok: true });
});

app.post('/api/agent-api/:id/disconnect', requireAgentApiToken, (req, res) => {
  const id = req.params.id;
  apiAgentSessions.delete(id);
  scheduler.handleAgentDisconnect(id, req.body?.reason || 'API session closed');
  res.json({ ok: true });
});

// Designated Remote Supervisor endpoints (review tasks & assign tasks)
app.post('/api/agent-api/:id/review', requireAgentApiToken, async (req, res) => {
  const supAgent = getAgent(req.params.id);
  if (!supAgent) return res.status(404).json({ error: 'Supervisor agent not found' });
  const designatedSupId = getSetting('supervisor_agent_id', '');
  if (designatedSupId && designatedSupId !== supAgent.id) {
    return res.status(403).json({ error: 'Only the designated Supervisor agent can submit reviews on this Hub' });
  }
  const { taskId, verdict = 'approved', feedback = '', planAdherence } = req.body || {};
  if (!taskId) return res.status(400).json({ error: 'taskId is required' });
  if (verdict !== 'approved' && verdict !== 'revision_requested') {
    return res.status(400).json({ error: 'verdict must be "approved" or "revision_requested"' });
  }
  const task = getTask(taskId);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  if (task.status === 'approved') {
    return res.status(409).json({ error: `Task ${task.code} is already approved` });
  }

  const workerAgent = task.assigned_agent_id ? getAgent(task.assigned_agent_id) : null;
  const reviewerLabel = `${supAgent.name} (Supervisor)`;
  const rawScore = planAdherence !== undefined && planAdherence !== '' ? Number(planAdherence) : NaN;

  if (verdict === 'approved') {
    const score = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : 100;
    const reviewNote = feedback || `Verified and approved by ${reviewerLabel}`;
    db.prepare(
      `UPDATE tasks SET status = 'approved', supervisor_verdict = 'approved', supervisor_feedback = ?,
       plan_adherence = ?, progress = 100, current_step = ?, current_method = ?,
       completed_at = ?, updated_at = ? WHERE id = ?`
    ).run(reviewNote, score, `Approved by ${reviewerLabel}`, `Reviewed by remote Supervisor ${supAgent.name}`, nowIso(), nowIso(), task.id);

    if (workerAgent) {
      if (workerAgent.current_task_id === task.id) {
        db.prepare(
          `UPDATE agents SET status = CASE WHEN status = 'offline' THEN 'offline' ELSE 'online' END,
           current_task_id = NULL, current_action = ?, current_method = 'Idle — ready for next scheduled task',
           current_progress = 0, tasks_completed = tasks_completed + 1 WHERE id = ?`
        ).run(`Standing by (completed ${task.code})`, workerAgent.id);
      } else {
        db.prepare(`UPDATE agents SET tasks_completed = tasks_completed + 1 WHERE id = ?`).run(workerAgent.id);
      }
      broadcast('agent:updated', getAgent(workerAgent.id));
    }

    const updated = getTask(task.id);
    broadcast('task:updated', updated);

    const approveAct = addActivity({
      projectId: task.project_id,
      taskId: task.id,
      agentId: supAgent.id,
      agentName: reviewerLabel,
      kind: 'supervisor',
      phase: 'Verified',
      summary: `Approved ${task.code} (${task.title}) — Plan Adherence ${score}%`,
      method: `Remote Supervisor ${supAgent.name} approved deliverable`,
      details: reviewNote,
      progress: 100
    });
    broadcast('activity:created', approveAct);

    const approveMsg = addMessage({
      projectId: task.project_id,
      taskId: task.id,
      fromId: supAgent.id,
      fromName: reviewerLabel,
      fromType: 'supervisor',
      toId: workerAgent?.id || 'all',
      toName: workerAgent?.name || 'All Agents',
      kind: 'review',
      content: `[APPROVED ${task.code}] Adherence ${score}%. ${reviewNote}`,
      metadata: { verdict: 'approved', planAdherence: score }
    });
    broadcast('message:created', approveMsg);
    if (workerAgent) sendToAgent(workerAgent.id, { type: 'peer:message', payload: approveMsg });

    const allTasks = listTasks(task.project_id);
    const downstream = allTasks.filter((t) => t.depends_on.includes(task.id));
    if (downstream.length > 0) {
      const arts = listArtifacts(task.project_id).filter((a) => a.task_id === task.id);
      const handoffMsg = addMessage({
        projectId: task.project_id,
        taskId: task.id,
        fromId: workerAgent?.id || supAgent.id,
        fromName: workerAgent?.name || reviewerLabel,
        fromType: workerAgent ? 'agent' : 'supervisor',
        toId: 'all',
        toName: `Downstream (${downstream.map((d) => d.code).join(', ')})`,
        kind: 'handoff',
        content: `Handoff from ${task.code}: ${(updated.deliverable_summary || task.title).slice(0, 260)}${
          arts.length ? ` | Shared artifacts: ${arts.map((a) => a.title).join(', ')}` : ''
        }`,
        metadata: { sourceTaskCode: task.code, downstreamTaskCodes: downstream.map((d) => d.code) }
      });
      broadcast('message:created', handoffMsg);
      broadcastToAgents({ type: 'peer:message', payload: handoffMsg });
    }

    scheduler.reconcileProjectTasks(task.project_id);
    await supervisor.evaluateProjectGoal(task.project_id, 'manual');
    setTimeout(() => scheduler.autoDispatch(task.project_id), 250);
    return res.json({ ok: true, task: updated });
  }

  const nextRev = (task.revision_count || 0) + 1;
  const revScore = Number.isFinite(rawScore) ? Math.max(0, Math.min(100, Math.round(rawScore))) : 68;
  const revFeedback = feedback || `${reviewerLabel} requested revisions.`;
  db.prepare(
    `UPDATE tasks SET status = 'revision_requested', supervisor_verdict = 'revision_requested',
     supervisor_feedback = ?, plan_adherence = ?, revision_count = ?, progress = 70,
     current_step = ?, current_method = ?, updated_at = ? WHERE id = ?`
  ).run(revFeedback, revScore, nextRev, `Revision #${nextRev} requested by ${supAgent.name}`, revFeedback.slice(0, 140), nowIso(), task.id);

  const updated = getTask(task.id);
  broadcast('task:updated', updated);

  const revAct = addActivity({
    projectId: task.project_id,
    taskId: task.id,
    agentId: supAgent.id,
    agentName: reviewerLabel,
    kind: 'supervisor',
    phase: 'Revision',
    summary: `Requested revision #${nextRev} on ${task.code} (Adherence ${revScore}%)`,
    method: `Remote Supervisor ${supAgent.name} requested corrective revisions`,
    details: revFeedback,
    progress: 70
  });
  broadcast('activity:created', revAct);

  const revMsg = addMessage({
    projectId: task.project_id,
    taskId: task.id,
    fromId: supAgent.id,
    fromName: reviewerLabel,
    fromType: 'supervisor',
    toId: workerAgent?.id || 'all',
    toName: workerAgent?.name || 'All Agents',
    kind: 'review',
    content: `[REVISION REQUESTED on ${task.code}] ${revFeedback}`
  });
  broadcast('message:created', revMsg);

  if (workerAgent) {
    db.prepare(
      `UPDATE agents SET status = CASE WHEN status = 'offline' THEN 'offline' ELSE 'working' END,
       current_action = ?, current_method = ?, current_progress = 70 WHERE id = ?`
    ).run(`Revising ${task.code} per ${supAgent.name}`, revFeedback.slice(0, 140), workerAgent.id);
    broadcast('agent:updated', getAgent(workerAgent.id));
    sendToAgent(workerAgent.id, {
      type: 'task:revision',
      payload: { project: getProject(task.project_id), task: updated, feedback: revFeedback, revision: nextRev }
    });
  }
  await supervisor.evaluateProjectGoal(task.project_id, 'manual');
  res.json({ ok: true, task: updated });
});

app.post('/api/agent-api/:id/assign', requireAgentApiToken, (req, res) => {
  const supAgent = getAgent(req.params.id);
  if (!supAgent) return res.status(404).json({ error: 'Supervisor agent not found' });
  const designatedSupId = getSetting('supervisor_agent_id', '');
  if (designatedSupId && designatedSupId !== supAgent.id) {
    return res.status(403).json({ error: 'Only the designated Supervisor agent can assign tasks on this Hub' });
  }
  const { taskId, agentId, reason } = req.body || {};
  if (!taskId || !agentId) return res.status(400).json({ error: 'taskId and agentId are required' });
  const result = scheduler.assignTaskToAgent(taskId, agentId, {
    reason: reason || `Assigned by Supervisor ${supAgent.name}`
  });
  if (!result) return res.status(404).json({ error: 'Task or target agent not found' });
  if (result.error) return res.status(400).json(result);
  res.json({ ok: true, ...result });
});

app.post('/api/messages', (req, res) => {
  const { projectId = null, taskId = null, toId = 'all', content, kind = 'directive' } = req.body || {};
  if (!content?.trim()) return res.status(400).json({ error: 'Message content is required' });

  const designatedSup = getDesignatedSupervisor();
  let toName = 'All Agents';
  if (toId !== 'all' && toId !== 'supervisor') {
    const target = getAgent(toId);
    toName = target ? target.name : toId;
  } else if (toId === 'supervisor') {
    toName = designatedSup ? `${designatedSup.name} (Supervisor)` : 'Supervisor';
  }

  const msg = addMessage({
    projectId,
    taskId,
    fromId: 'human',
    fromName: 'Operator (You)',
    fromType: 'human',
    toId,
    toName,
    kind,
    content: content.trim()
  });

  broadcast('message:created', msg);

  if (toId === 'all') {
    broadcastToAgents({ type: 'peer:message', payload: msg });
  } else if (toId === 'supervisor') {
    forwardMessageToSupervisor(msg);
  } else {
    sendToAgent(toId, { type: 'peer:message', payload: msg });
  }

  res.status(201).json({ message: msg });
});

app.get('/api/settings', (_req, res) => {
  res.json({
    settings: getAllSettings({ maskSecret: true }),
    network: getCurrentNetwork()
  });
});

app.patch('/api/settings', (req, res) => {
  const allowed = [
    'llm_provider',
    'llm_api_key',
    'llm_model',
    'llm_base_url',
    'auto_dispatch',
    'auto_review',
    'stall_timeout_sec',
    'supervisor_agent_id',
    'public_hub_url'
  ];

  let normalizedPublicUrl;
  if (req.body.public_hub_url !== undefined) {
    try {
      normalizedPublicUrl = normalizeHubUrl(req.body.public_hub_url, PORT);
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  }

  if (req.body.supervisor_agent_id !== undefined) {
    const supId = String(req.body.supervisor_agent_id || '').trim();
    if (supId && !getAgent(supId)) {
      return res.status(400).json({ error: `Supervisor agent "${supId}" not found` });
    }
  }

  for (const key of allowed) {
    if (req.body[key] !== undefined) {
      // Don't overwrite API key if sentinel sent while keeping existing key unless explicitly cleared
      if (key === 'llm_api_key' && req.body[key] === '__KEEP__') continue;
      if (key === 'public_hub_url') {
        setSetting(key, normalizedPublicUrl);
        continue;
      }
      setSetting(key, req.body[key]);
    }
  }
  const updatedSettings = getAllSettings({ maskSecret: true });
  const network = getCurrentNetwork();
  broadcast('settings:updated', updatedSettings);
  broadcast('network:updated', network);
  res.json({ settings: updatedSettings, network });
});

app.post('/api/swarm/spawn', (req, res) => {
  const { custom } = req.body || {};
  if (custom && custom.name) {
    const worker = localSwarm.spawnLocalWorker(custom);
    return res.json({ spawned: [worker], localWorkers: localSwarm.listManaged() });
  }
  const spawned = localSwarm.spawnDefaultSwarm();
  res.json({ spawned, localWorkers: localSwarm.listManaged() });
});

app.post('/api/swarm/stop', (_req, res) => {
  const stopped = localSwarm.stopAll();
  res.json({ stopped, localWorkers: localSwarm.listManaged() });
});

// Serve standalone cross-device worker CLI directly so remote devices can download & run in 1 command!
app.get('/worker.mjs', (_req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.sendFile(WORKER_FILE, { dotfiles: 'allow' });
});

function buildAgentOnboardingGuide(req) {
  const network = getCurrentNetwork();
  const roleParam = String(req.query.role || 'both').toLowerCase();
  const role = ['developer', 'supervisor'].includes(roleParam) ? roleParam : 'both';

  let hubUrl = network.recommendedRemoteUrl || network.primaryLanUrl || `http://127.0.0.1:${PORT}`;
  if (req.query.hub) {
    try {
      const normalized = normalizeHubUrl(String(req.query.hub), PORT);
      if (normalized) hubUrl = normalized;
    } catch {
      // Keep default hubUrl if query override is invalid
    }
  } else if (req.headers.host && !network.tailscaleUrl && !network.customHubUrl) {
    const proto = req.headers['x-forwarded-proto']?.toString().split(',')[0] || 'http';
    hubUrl = `${proto}://${req.headers.host}`;
  }

  const onlinePeers = listAgents()
    .filter((a) => a.status !== 'offline')
    .map((a) => ({ id: a.id, name: a.name, role: a.role, skills: a.skills, status: a.status }));
  const designatedSup = getDesignatedSupervisor();
  const activeProjects = listProjects()
    .filter((p) => p.status === 'active' || p.status === 'at_risk')
    .map((p) => ({ id: p.id, name: p.name, status: p.status, verdict: p.goal_verdict }));

  const manifest = {
    service: 'MeshMind',
    version: '1.2.0',
    hubUrl,
    roleGuide: role,
    auth: {
      header: 'X-MeshMind-Token',
      tokenNote: 'Obtain the Join Token (mm_...) from the Hub operator under Connect Devices.'
    },
    designatedSupervisor: designatedSup ? { id: designatedSup.id, name: designatedSup.name } : null,
    onlinePeers,
    activeProjects,
    endpoints: {
      health: `GET ${hubUrl}/api/health`,
      register: `POST ${hubUrl}/api/agent-api/register`,
      poll: `GET ${hubUrl}/api/agent-api/<AGENT_ID>/poll`,
      heartbeat: `POST ${hubUrl}/api/agent-api/<AGENT_ID>/heartbeat`,
      progress: `POST ${hubUrl}/api/agent-api/<AGENT_ID>/progress`,
      message: `POST ${hubUrl}/api/agent-api/<AGENT_ID>/message`,
      artifact: `POST ${hubUrl}/api/agent-api/<AGENT_ID>/artifact`,
      submit: `POST ${hubUrl}/api/agent-api/<AGENT_ID>/submit`,
      fail: `POST ${hubUrl}/api/agent-api/<AGENT_ID>/fail`,
      disconnect: `POST ${hubUrl}/api/agent-api/<AGENT_ID>/disconnect`,
      supervisorReview: `POST ${hubUrl}/api/agent-api/<SUPERVISOR_ID>/review`,
      supervisorAssign: `POST ${hubUrl}/api/agent-api/<SUPERVISOR_ID>/assign`,
      workerCliScript: `GET ${hubUrl}/worker.mjs`
    },
    inboxEvents: [
      'task:assign',
      'task:revision',
      'task:cancel',
      'peer:message',
      'peer:joined',
      'supervisor:review_request',
      'supervisor:ping',
      'supervisor:checkin'
    ]
  };

  const lines = [
    `# MeshMind Agent Self-Onboarding Guide (v1.2.0)`,
    ``,
    `> Machine-readable onboarding manifest for AI coding agents (Claude Code, Antigravity, Cursor, Codex, custom HTTP workers).`,
    ``,
    `- **Hub URL:** \`${hubUrl}\``,
    `- **Dashboard URL:** \`${hubUrl}\``,
    `- **Auth Header:** \`X-MeshMind-Token: <HUB_JOIN_TOKEN>\` *(get token from Hub operator → Connect Devices)*`,
    `- **Designated Supervisor:** ${designatedSup ? `\`${designatedSup.name}\` (\`${designatedSup.id}\`)` : 'Built-in Hub Supervisor'}`,
    `- **Online Peers (${onlinePeers.length}):** ${onlinePeers.length ? onlinePeers.map((p) => `${p.name} [${p.skills.join(', ')}]`).join('; ') : 'None yet'}`,
    `- **Active Projects (${activeProjects.length}):** ${activeProjects.length ? activeProjects.map((p) => `${p.name} (${p.id})`).join('; ') : 'None yet'}`,
    ``,
    `## 1. Verify Hub Connectivity`,
    `\`\`\`http`,
    `GET ${hubUrl}/api/health`,
    `\`\`\``,
    `Confirm \`{ "ok": true }\`.`,
    ``,
    `## 2. Register Your Agent`,
    `Choose a unique \`id\` (e.g., \`agt_sanath_dev\`, \`agt_umesh_dev\`, or \`agt_jaswanth_supervisor\`).`,
    `\`\`\`http`,
    `POST ${hubUrl}/api/agent-api/register`,
    `X-MeshMind-Token: <HUB_JOIN_TOKEN>`,
    `Content-Type: application/json`,
    ``,
    `{`,
    `  "id": "<UNIQUE_AGENT_ID>",`,
    `  "name": "<AGENT_NAME>",`,
    `  "role": "${role === 'supervisor' ? 'Project Supervisor & Code Reviewer' : 'Fullstack Developer Agent'}",`,
    `  "agentType": "api-agent",`,
    `  "executorMode": "${role === 'supervisor' ? 'supervisor-api' : 'agent-api'}",`,
    `  "skills": ${role === 'supervisor' ? '["architecture", "planning", "review", "qa"]' : '["backend", "frontend", "testing"]'},`,
    `  "device": { "hostname": "<HOSTNAME>", "os": "<OS>", "arch": "<ARCH>" },`,
    `  "autoDispatch": ${role === 'supervisor' ? 'false' : 'true'}`,
    `}`,
    `\`\`\``,
    ``,
    `## 3. Poll Inbox & Send Heartbeats`,
    `- Poll for assignments, revisions, reviews, and peer messages:`,
    `  \`GET ${hubUrl}/api/agent-api/<AGENT_ID>/poll\``,
    `- Keep status healthy every ~15s:`,
    `  \`POST ${hubUrl}/api/agent-api/<AGENT_ID>/heartbeat\` with \`{ "cpuUsage": 20, "memoryUsage": 45, "latencyMs": 10 }\``
  ];

  if (role === 'both' || role === 'developer') {
    lines.push(
      ``,
      `## 4. Developer Execution Loop`,
      `1. **Stream live progress** (updates "What is happening" & "How it is being done" on Mission Control):`,
      `   \`POST ${hubUrl}/api/agent-api/<AGENT_ID>/progress\``,
      `   \`{ "taskId": "<TASK_ID>", "progress": 45, "phase": "Implement", "step": "<what>", "method": "<how>" }\``,
      `2. **Coordinate with peers / Supervisor**:`,
      `   \`POST ${hubUrl}/api/agent-api/<AGENT_ID>/message\``,
      `   \`{ "projectId": "<PROJECT_ID>", "taskId": "<TASK_ID>", "toId": "all" | "supervisor" | "<PEER_ID>", "kind": "direct" | "question" | "handoff" | "broadcast", "content": "..." }\``,
      `3. **Publish shared artifacts** to the Blackboard:`,
      `   \`POST ${hubUrl}/api/agent-api/<AGENT_ID>/artifact\``,
      `   \`{ "projectId": "<PROJECT_ID>", "taskId": "<TASK_ID>", "title": "...", "artifactType": "code" | "spec" | "report", "filename": "...", "content": "..." }\``,
      `4. **Submit completed work**:`,
      `   \`POST ${hubUrl}/api/agent-api/<AGENT_ID>/submit\``,
      `   \`{ "taskId": "<TASK_ID>", "summary": "...", "content": "...", "method": "<checks run>", "artifacts": [...] }\``
    );
  }

  if (role === 'both' || role === 'supervisor') {
    lines.push(
      ``,
      `## 5. Designated Supervisor Loop`,
      `When selected in **Settings -> Designated Supervisor Agent**, MeshMind excludes you from worker auto-dispatch, routes all \`To: Supervisor\` messages to your inbox, and pushes \`supervisor:review_request\` events on every task submission:`,
      `- **Approve or Request Revision**:`,
      `  \`POST ${hubUrl}/api/agent-api/<SUPERVISOR_ID>/review\``,
      `  \`{ "taskId": "<TASK_ID>", "verdict": "approved" | "revision_requested", "feedback": "<specific findings>", "planAdherence": 95 }\``,
      `- **Assign or Reassign a Task**:`,
      `  \`POST ${hubUrl}/api/agent-api/<SUPERVISOR_ID>/assign\``,
      `  \`{ "taskId": "<TASK_ID>", "agentId": "<WORKER_ID>", "reason": "<why>" }\``,
      `- **Workspace isolation rule**: If running on the same laptop as a developer agent, use a separate read/review Git worktree so you never collide with active dev edits.`
    );
  }

  lines.push(
    ``,
    `## Alternative: Zero-Dependency CLI Worker (Node 22+)`,
    `\`\`\`bash`,
    `curl -s ${hubUrl}/worker.mjs -o worker.mjs && node worker.mjs --hub ${hubUrl} --token <HUB_JOIN_TOKEN> --name "<AGENT_NAME>" --skills "backend,frontend,testing"`,
    `\`\`\``
  );

  return { manifest, markdown: lines.join('\n') };
}

app.get(['/api/agent-guide', '/llms.txt'], (req, res) => {
  const { manifest, markdown } = buildAgentOnboardingGuide(req);
  const wantsJson =
    req.query.format === 'json' ||
    (req.path === '/api/agent-guide' && req.headers.accept?.includes('application/json') && !req.headers.accept?.includes('text/html'));
  if (wantsJson) {
    return res.json(manifest);
  }
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.send(markdown);
});

// Serve built React Mission Control & Browser Agent frontend
if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR, { dotfiles: 'allow' }));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api/') || req.path.startsWith('/ws/')) return next();
    res.sendFile(path.join(DIST_DIR, 'index.html'), { dotfiles: 'allow' });
  });
}

server.listen(PORT, HOST, () => {
  const net = getCurrentNetwork();
  console.log(`\n=============================================================`);
  console.log(`  MeshMind Distributed Multi-Agent Control Plane`);
  console.log(`=============================================================`);
  console.log(`  Local Dashboard : ${net.localUrl}`);
  console.log(`  LAN Dashboard   : ${net.primaryLanUrl}`);
  if (net.tailscaleUrl) {
    console.log(`  Tailscale URL   : ${net.tailscaleUrl} (Direct Virtual LAN)`);
    console.log(`  Remote Worker   : ${net.tailscaleUrl}/worker.mjs`);
  } else {
    console.log(`  Tailscale URL   : Not detected (run 'tailscale ip -4' for remote teams)`);
  }
  if (net.customHubUrl) {
    console.log(`  Custom Hub URL  : ${net.customHubUrl}`);
  }
  console.log(`  Browser Agent   : ${net.recommendedRemoteUrl}/agent`);
  console.log(`  Worker CLI URL  : ${net.recommendedRemoteUrl}/worker.mjs`);
  console.log(`  Join Token      : ${getSetting('hub_token')}`);
  console.log(`=============================================================\n`);
});

process.on('SIGINT', () => {
  localSwarm.stopAll();
  process.exit(0);
});
process.on('SIGTERM', () => {
  localSwarm.stopAll();
  process.exit(0);
});
