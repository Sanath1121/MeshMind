import {
  db,
  nowIso,
  getProject,
  listProjects,
  listTasks,
  getTask,
  listAgents,
  getAgent,
  listArtifacts,
  addActivity,
  addMessage,
  getSetting
} from './db.mjs';

const PRIORITY_WEIGHT = { critical: 4, high: 3, medium: 2, low: 1 };

export function createScheduler({ broadcast, sendToAgent, isAgentConnected }) {
  function reconcileProjectTasks(projectId) {
    const tasks = listTasks(projectId);
    const byId = new Map(tasks.map((t) => [t.id, t]));
    let promoted = 0;

    for (const task of tasks) {
      if (task.status !== 'pending') continue;
      const depsMet = (task.depends_on || []).every((depId) => {
        const dep = byId.get(depId);
        return dep && dep.status === 'approved';
      });
      if (depsMet) {
        db.prepare(`UPDATE tasks SET status = 'ready', current_step = ?, updated_at = ? WHERE id = ?`).run(
          'Dependencies satisfied — ready for agent dispatch',
          nowIso(),
          task.id
        );
        broadcast('task:updated', getTask(task.id));
        promoted++;
      }
    }
    return promoted;
  }

  function scoreAgentForTask(agent, task) {
    const agentSkills = new Set((agent.skills || []).map((s) => s.toLowerCase()));
    const required = (task.required_skills || []).map((s) => s.toLowerCase());
    let score = 10;
    const matched = [];

    for (const req of required) {
      if (agentSkills.has(req)) {
        score += 35;
        matched.push(req);
      }
    }
    if (agentSkills.has('general') || agentSkills.has('*') || agentSkills.has('fullstack')) {
      score += 12;
      if (matched.length === 0) matched.push('generalist');
    }
    // Load balancing across devices
    score -= (agent.tasks_completed || 0) * 3;
    if ((agent.latency_ms || 0) < 80) score += 4;
    return { score, matched };
  }

  function buildTaskAssignmentPayload(project, task) {
    const allTasks = listTasks(project.id);
    const depSet = new Set(task.depends_on || []);
    const upstreamTasks = allTasks
      .filter((t) => depSet.has(t.id))
      .map((t) => ({
        id: t.id,
        code: t.code,
        title: t.title,
        deliverable_summary: t.deliverable_summary,
        deliverable_content: (t.deliverable_content || '').slice(0, 2000)
      }));

    const artifacts = listArtifacts(project.id)
      .filter((a) => depSet.has(a.task_id) || !a.task_id)
      .slice(0, 8)
      .map((a) => ({
        id: a.id,
        title: a.title,
        type: a.artifact_type,
        filename: a.filename,
        agent_name: a.agent_name,
        content: a.content.slice(0, 2500)
      }));

    const peers = listAgents()
      .filter((a) => a.status !== 'offline')
      .map((a) => ({
        id: a.id,
        name: a.name,
        role: a.role,
        skills: a.skills,
        device_hostname: a.device_hostname,
        status: a.status,
        current_task_id: a.current_task_id
      }));

    return {
      project: {
        id: project.id,
        name: project.name,
        description: project.description,
        context: project.context,
        acceptance_criteria: project.acceptance_criteria
      },
      task,
      upstream_handoffs: upstreamTasks,
      shared_artifacts: artifacts,
      peers
    };
  }

  function assignTaskToAgent(taskId, agentId, { reason = 'Auto-dispatched by capability scheduler' } = {}) {
    const task = getTask(taskId);
    const agent = getAgent(agentId);
    if (!task || !agent) return null;
    const project = getProject(task.project_id);
    if (!project) return null;

    if (!isAgentConnected(agent.id)) {
      return { error: `Agent ${agent.name} is not currently connected` };
    }

    // Release previous agent if reassigning
    if (task.assigned_agent_id && task.assigned_agent_id !== agent.id) {
      const prev = getAgent(task.assigned_agent_id);
      if (prev && prev.current_task_id === task.id) {
        db.prepare(
          `UPDATE agents SET status = CASE WHEN status = 'offline' THEN 'offline' ELSE 'online' END,
           current_task_id = NULL, current_action = 'Task reassigned to another device', current_progress = 0 WHERE id = ?`
        ).run(prev.id);
        broadcast('agent:updated', getAgent(prev.id));
        sendToAgent(prev.id, { type: 'task:cancel', payload: { taskId: task.id, reason: 'Reassigned to another agent' } });
      }
    }

    const ts = nowIso();
    db.prepare(
      `UPDATE tasks SET status = 'assigned', assigned_agent_id = ?, progress = MAX(progress, 5),
       current_step = ?, current_method = ?, started_at = COALESCE(started_at, ?), updated_at = ? WHERE id = ?`
    ).run(
      agent.id,
      `Dispatched to ${agent.name} (${agent.device_hostname})`,
      task.expected_method || 'Preparing execution plan',
      ts,
      ts,
      task.id
    );

    db.prepare(
      `UPDATE agents SET status = 'working', current_project_id = ?, current_task_id = ?,
       current_action = ?, current_method = ?, current_progress = 5 WHERE id = ?`
    ).run(
      project.id,
      task.id,
      `Starting ${task.code}: ${task.title}`,
      task.expected_method?.slice(0, 140) || 'Initializing task execution',
      agent.id
    );

    const updatedTask = getTask(task.id);
    const updatedAgent = getAgent(agent.id);

    broadcast('task:updated', updatedTask);
    broadcast('agent:updated', updatedAgent);

    const act = addActivity({
      projectId: project.id,
      taskId: task.id,
      agentId: agent.id,
      agentName: agent.name,
      kind: 'system',
      phase: 'Dispatch',
      summary: `Assigned ${task.code} (${task.title}) to ${agent.name} on ${agent.device_hostname}`,
      method: reason,
      progress: 5
    });
    broadcast('activity:created', act);

    const msg = addMessage({
      projectId: project.id,
      taskId: task.id,
      fromId: 'supervisor',
      fromName: 'Supervisor',
      fromType: 'supervisor',
      toId: agent.id,
      toName: agent.name,
      kind: 'directive',
      content: `Assigned ${task.code}: "${task.title}" -> ${agent.name} (${agent.device_hostname}). ${reason}.`,
      metadata: { taskCode: task.code, requiredSkills: task.required_skills }
    });
    broadcast('message:created', msg);

    const payload = buildTaskAssignmentPayload(project, updatedTask);
    sendToAgent(agent.id, { type: 'task:assign', payload });

    return { task: updatedTask, agent: updatedAgent };
  }

  function autoDispatch(targetProjectId = null) {
    if (getSetting('auto_dispatch', 'true') !== 'true') return 0;

    const projects = targetProjectId
      ? [getProject(targetProjectId)].filter(Boolean)
      : listProjects().filter((p) => p.status === 'active' || p.status === 'at_risk');

    let dispatched = 0;

    for (const project of projects) {
      if (project.status === 'paused' || project.status === 'completed') continue;
      reconcileProjectTasks(project.id);

      const readyTasks = listTasks(project.id)
        .filter((t) => t.status === 'ready')
        .sort((a, b) => (PRIORITY_WEIGHT[b.priority] || 2) - (PRIORITY_WEIGHT[a.priority] || 2));

      for (const task of readyTasks) {
        const supervisorAgentId = getSetting('supervisor_agent_id', '');
        const idleAgents = listAgents().filter(
          (a) =>
            a.status === 'online' &&
            !a.current_task_id &&
            isAgentConnected(a.id) &&
            (!supervisorAgentId || a.id !== supervisorAgentId)
        );
        if (idleAgents.length === 0) break;

        let best = null;
        for (const agent of idleAgents) {
          const evalScore = scoreAgentForTask(agent, task);
          if (!best || evalScore.score > best.score) {
            best = { agent, ...evalScore };
          }
        }

        if (best) {
          const reason = `Skill match [${best.matched.join(', ') || 'available'}] (score ${best.score}) on ${best.agent.device_os}`;
          const res = assignTaskToAgent(task.id, best.agent.id, { reason });
          if (res && !res.error) dispatched++;
        }
      }
    }
    return dispatched;
  }

  function handleAgentDisconnect(agentId, reason = 'Connection closed') {
    const agent = getAgent(agentId);
    if (!agent) return;

    const activeTaskId = agent.current_task_id;
    db.prepare(
      `UPDATE agents SET status = 'offline', current_task_id = NULL,
       current_action = ?, current_method = 'Disconnected from Hub', last_heartbeat = ? WHERE id = ?`
    ).run(`Offline (${reason})`, nowIso(), agentId);

    broadcast('agent:updated', getAgent(agentId));

    if (activeTaskId) {
      const task = getTask(activeTaskId);
      if (task && ['assigned', 'in_progress', 'revision_requested'].includes(task.status)) {
        db.prepare(
          `UPDATE tasks SET status = 'ready', assigned_agent_id = NULL,
           current_step = ?, current_method = 'Awaiting failover device assignment', updated_at = ? WHERE id = ?`
        ).run(`Agent ${agent.name} disconnected — queued for failover reassignment`, nowIso(), task.id);

        broadcast('task:updated', getTask(task.id));

        const alertMsg = addMessage({
          projectId: task.project_id,
          taskId: task.id,
          fromId: 'supervisor',
          fromName: 'Supervisor',
          fromType: 'supervisor',
          toId: 'all',
          toName: 'All Agents',
          kind: 'alert',
          content: `Device agent "${agent.name}" (${agent.device_hostname}) went offline while working on ${task.code}. Returned ${task.code} to the ready queue for automatic failover.`,
          metadata: { failover: true, taskCode: task.code }
        });
        broadcast('message:created', alertMsg);

        const act = addActivity({
          projectId: task.project_id,
          taskId: task.id,
          agentId: 'supervisor',
          agentName: 'Supervisor',
          kind: 'error',
          phase: 'Failover',
          summary: `${agent.name} disconnected during ${task.code} — task re-queued`,
          method: 'Automatic failover scheduler scanning remaining online devices'
        });
        broadcast('activity:created', act);

        // Immediately attempt failover dispatch to another connected device
        setTimeout(() => autoDispatch(task.project_id), 400);
      }
    }
  }

  return {
    reconcileProjectTasks,
    assignTaskToAgent,
    autoDispatch,
    handleAgentDisconnect
  };
}
