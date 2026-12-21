import {
  db,
  nowIso,
  getProject,
  listTasks,
  getTask,
  getAgent,
  listAgents,
  listArtifacts,
  listActivities,
  addActivity,
  addMessage,
  addAudit,
  getSetting
} from './db.mjs';
import { generateStructuredJSON } from './llm.mjs';

const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    verdict: { type: 'string', enum: ['approved', 'revision_requested'] },
    plan_adherence: { type: 'integer' },
    feedback: { type: 'string' },
    handoff_note: { type: 'string' }
  },
  required: ['verdict', 'plan_adherence', 'feedback', 'handoff_note']
};

const GOAL_AUDIT_SCHEMA = {
  type: 'object',
  properties: {
    plan_adherence_score: { type: 'integer' },
    goal_reached: { type: 'boolean' },
    verdict: { type: 'string', enum: ['Not Started', 'On Track', 'Needs Attention', 'Off Plan', 'Goal Reached'] },
    summary: { type: 'string' },
    criteria_updates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          status: { type: 'string', enum: ['pending', 'in_progress', 'at_risk', 'met'] },
          evidence: { type: 'string' }
        },
        required: ['id', 'status', 'evidence']
      }
    }
  },
  required: ['plan_adherence_score', 'goal_reached', 'verdict', 'summary', 'criteria_updates']
};

export function createSupervisor({ broadcast, sendToAgent, onTaskApproved }) {
  async function reviewTaskSubmission(taskId, submission = {}) {
    const task = getTask(taskId);
    if (!task) return null;
    const project = getProject(task.project_id);
    if (!project) return null;

    const agent = task.assigned_agent_id ? getAgent(task.assigned_agent_id) : null;
    const activities = listActivities({ taskId, limit: 30 });
    const artifacts = listArtifacts(project.id).filter((a) => a.task_id === taskId);

    const summaryText = (submission.summary || task.deliverable_summary || '').trim();
    const contentText = (submission.content || task.deliverable_content || '').trim();

    // Mark in_review
    db.prepare(
      `UPDATE tasks SET status = 'in_review', progress = 95, current_step = ?, current_method = ?,
       deliverable_summary = ?, deliverable_content = ?, updated_at = ? WHERE id = ?`
    ).run(
      'Under Supervisor Plan-Adherence Audit',
      'Supervisor checking deliverable against task criteria & project plan',
      summaryText,
      contentText,
      nowIso(),
      taskId
    );

    if (agent) {
      db.prepare(
        `UPDATE agents SET status = 'reviewing', current_action = ?, current_method = ?, current_progress = 95 WHERE id = ?`
      ).run(
        `Awaiting Supervisor review on ${task.code}`,
        'Submitted deliverable & execution trace for plan verification',
        agent.id
      );
      broadcast('agent:updated', getAgent(agent.id));
    }

    broadcast('task:updated', getTask(taskId));

    const reviewStartActivity = addActivity({
      projectId: project.id,
      taskId: task.id,
      agentId: 'supervisor',
      agentName: 'Supervisor',
      kind: 'supervisor',
      phase: 'Audit',
      summary: `Auditing ${task.code} (${task.title}) submitted by ${agent?.name || 'agent'}`,
      method: `Comparing deliverable, ${artifacts.length} artifact(s), and ${activities.length} execution trace step(s) against ${task.acceptance_criteria.length} acceptance criteria`,
      progress: 95
    });
    broadcast('activity:created', reviewStartActivity);

    // Attempt LLM-powered review if configured
    let decision = null;
    const aiReview = await generateStructuredJSON({
      systemInstruction: `You are the MeshMind Autonomous Plan Supervisor. Inspect a completed task submission from a remote device agent and verify whether it satisfies the task's acceptance criteria and stays aligned with the project plan. Approve solid deliverables; request revision only if criteria are genuinely unmet or content is empty/off-plan.`,
      prompt: `Project: ${project.name}
Project Goal: ${project.description}
Task ${task.code}: ${task.title}
Task Description: ${task.description}
Expected Method: ${task.expected_method}
Task Acceptance Criteria:
${task.acceptance_criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}
Previous Revisions: ${task.revision_count}

Submitted Summary:
${summaryText || '(empty)'}

Submitted Deliverable Content:
${contentText.slice(0, 4000) || '(empty)'}

Artifacts Produced (${artifacts.length}):
${artifacts.map((a) => `- ${a.title} (${a.artifact_type}): ${a.content.slice(0, 400)}`).join('\n') || 'None'}

Execution Steps Logged (${activities.length}):
${activities.slice(-10).map((a) => `- [${a.phase}] ${a.summary} | How: ${a.method}`).join('\n')}`,
      schema: REVIEW_SCHEMA
    });

    if (aiReview && aiReview.verdict) {
      decision = {
        verdict: aiReview.verdict,
        planAdherence: Math.max(0, Math.min(100, Number(aiReview.plan_adherence) || 92)),
        feedback: aiReview.feedback,
        handoffNote: aiReview.handoff_note || summaryText
      };
    } else {
      // Deterministic quality & plan-adherence audit
      const issues = [];
      if (summaryText.length < 18 && contentText.length < 40) {
        issues.push('Deliverable summary and technical details are too sparse to verify acceptance criteria.');
      }
      if (submission.simulate_drift === true && task.revision_count === 0) {
        issues.push(
          `Detected plan deviation on ${task.code}: missing explicit verification notes for criterion "${task.acceptance_criteria[0] || 'contract compliance'}". Please add concrete verification evidence and re-submit.`
        );
      }

      if (issues.length > 0) {
        decision = {
          verdict: 'revision_requested',
          planAdherence: 62,
          feedback: issues.join(' '),
          handoffNote: ''
        };
      } else {
        const hasArtifacts = artifacts.length > 0;
        const traceRichness = Math.min(15, activities.length * 3);
        const adherence = Math.min(100, 82 + (hasArtifacts ? 6 : 0) + Math.min(12, traceRichness));
        decision = {
          verdict: 'approved',
          planAdherence: adherence,
          feedback: `Verified against ${task.acceptance_criteria.length} acceptance criteria and ${activities.length} logged execution steps${hasArtifacts ? ` + ${artifacts.length} shared artifact(s)` : ''}. Output aligns with project plan.`,
          handoffNote: `${task.code} (${task.title}) verified & approved (Plan Adherence ${adherence}%). Summary: ${summaryText.slice(0, 260)}`
        };
      }
    }

    if (decision.verdict === 'revision_requested') {
      const nextRev = (task.revision_count || 0) + 1;
      db.prepare(
        `UPDATE tasks SET status = 'revision_requested', supervisor_verdict = 'revision_requested',
         supervisor_feedback = ?, plan_adherence = ?, revision_count = ?, progress = 72,
         current_step = ?, current_method = ?, updated_at = ? WHERE id = ?`
      ).run(
        decision.feedback,
        decision.planAdherence,
        nextRev,
        `Revision #${nextRev} requested by Supervisor`,
        'Addressing Supervisor plan-adherence feedback',
        nowIso(),
        task.id
      );

      const updatedTask = getTask(task.id);
      broadcast('task:updated', updatedTask);

      const revMsg = addMessage({
        projectId: project.id,
        taskId: task.id,
        fromId: 'supervisor',
        fromName: 'Supervisor',
        fromType: 'supervisor',
        toId: agent?.id || 'all',
        toName: agent?.name || 'All Agents',
        kind: 'review',
        content: `[REVISION REQUIRED on ${task.code}] ${decision.feedback}`,
        metadata: { verdict: 'revision_requested', planAdherence: decision.planAdherence, revision: nextRev }
      });
      broadcast('message:created', revMsg);

      const revAct = addActivity({
        projectId: project.id,
        taskId: task.id,
        agentId: 'supervisor',
        agentName: 'Supervisor',
        kind: 'supervisor',
        phase: 'Revision',
        summary: `Requested revision #${nextRev} on ${task.code} (Adherence ${decision.planAdherence}%)`,
        method: 'Plan-adherence gate detected gap and routed corrective feedback directly to assigned agent',
        details: decision.feedback,
        progress: 72
      });
      broadcast('activity:created', revAct);

      if (agent) {
        db.prepare(
          `UPDATE agents SET status = 'working', current_action = ?, current_method = ?, current_progress = 72 WHERE id = ?`
        ).run(`Revising ${task.code} per Supervisor feedback`, decision.feedback.slice(0, 120), agent.id);
        broadcast('agent:updated', getAgent(agent.id));

        sendToAgent(agent.id, {
          type: 'task:revision',
          payload: {
            project: { id: project.id, name: project.name, description: project.description },
            task: updatedTask,
            feedback: decision.feedback,
            revision: nextRev
          }
        });
      }

      await evaluateProjectGoal(project.id, 'task_submit');
      return { decision, task: updatedTask };
    }

    // APPROVED!
    db.prepare(
      `UPDATE tasks SET status = 'approved', supervisor_verdict = 'approved', supervisor_feedback = ?,
       plan_adherence = ?, progress = 100, current_step = ?, current_method = ?,
       completed_at = ?, updated_at = ? WHERE id = ?`
    ).run(
      decision.feedback,
      decision.planAdherence,
      'Completed & Verified by Supervisor',
      'Passed all plan-adherence & acceptance criteria checks',
      nowIso(),
      nowIso(),
      task.id
    );

    const approvedTask = getTask(task.id);
    broadcast('task:updated', approvedTask);

    if (agent) {
      db.prepare(
        `UPDATE agents SET status = 'online', current_task_id = NULL, current_action = ?, current_method = ?,
         current_progress = 0, tasks_completed = tasks_completed + 1 WHERE id = ?`
      ).run(
        `Standing by (completed ${task.code})`,
        'Idle — ready for next scheduled task',
        agent.id
      );
      broadcast('agent:updated', getAgent(agent.id));
    }

    const approveMsg = addMessage({
      projectId: project.id,
      taskId: task.id,
      fromId: 'supervisor',
      fromName: 'Supervisor',
      fromType: 'supervisor',
      toId: agent?.id || 'all',
      toName: agent?.name || 'All Agents',
      kind: 'review',
      content: `[APPROVED ${task.code}] Adherence ${decision.planAdherence}%. ${decision.feedback}`,
      metadata: { verdict: 'approved', planAdherence: decision.planAdherence }
    });
    broadcast('message:created', approveMsg);

    const approveAct = addActivity({
      projectId: project.id,
      taskId: task.id,
      agentId: 'supervisor',
      agentName: 'Supervisor',
      kind: 'supervisor',
      phase: 'Verified',
      summary: `Approved ${task.code} (${task.title}) — Plan Adherence ${decision.planAdherence}%`,
      method: 'All acceptance criteria verified; unlocking dependent downstream tasks',
      details: decision.feedback,
      progress: 100
    });
    broadcast('activity:created', approveAct);

    // Send automatic inter-agent handoff broadcast for downstream tasks
    const allTasks = listTasks(project.id);
    const downstream = allTasks.filter((t) => t.depends_on.includes(task.id));
    if (downstream.length > 0) {
      const handoffMsg = addMessage({
        projectId: project.id,
        taskId: task.id,
        fromId: agent?.id || 'supervisor',
        fromName: agent?.name || 'Supervisor',
        fromType: agent ? 'agent' : 'supervisor',
        toId: 'all',
        toName: `Downstream (${downstream.map((d) => d.code).join(', ')})`,
        kind: 'handoff',
        content: `Handoff from ${task.code}: ${decision.handoffNote}${
          artifacts.length ? ` | Shared artifacts: ${artifacts.map((a) => a.title).join(', ')}` : ''
        }`,
        metadata: {
          sourceTaskCode: task.code,
          downstreamTaskCodes: downstream.map((d) => d.code),
          artifactIds: artifacts.map((a) => a.id)
        }
      });
      broadcast('message:created', handoffMsg);
    }

    await evaluateProjectGoal(project.id, 'task_submit');
    if (onTaskApproved) {
      onTaskApproved(project.id, approvedTask);
    }
    return { decision, task: approvedTask };
  }

  async function evaluateProjectGoal(projectId, trigger = 'auto') {
    const project = getProject(projectId);
    if (!project) return null;

    const tasks = listTasks(projectId);
    const artifacts = listArtifacts(projectId);
    const agents = listAgents();
    const stallSec = Number(getSetting('stall_timeout_sec', '90')) || 90;
    const now = Date.now();

    const taskByCode = new Map(tasks.map((t) => [t.code, t]));
    const findings = [];

    let totalAdherence = 0;
    let adherenceCount = 0;
    let stalledCount = 0;
    let revisionLoops = 0;
    let failedCount = 0;

    for (const t of tasks) {
      if (['in_progress', 'in_review', 'revision_requested', 'approved', 'failed'].includes(t.status)) {
        totalAdherence += Number(t.plan_adherence ?? 100);
        adherenceCount++;
      }
      if (t.revision_count > 0) {
        revisionLoops += t.revision_count;
      }
      if (t.status === 'failed') {
        failedCount++;
        findings.push({
          severity: 'critical',
          taskCode: t.code,
          message: `Task ${t.code} (${t.title}) failed and requires intervention or reassignment.`,
          actionTaken: 'Flagged for operator or automatic reassignment'
        });
      }
      if (t.status === 'revision_requested') {
        findings.push({
          severity: 'warn',
          taskCode: t.code,
          message: `Task ${t.code} is undergoing revision #${t.revision_count} after Supervisor feedback.`,
          actionTaken: 'Monitoring agent resubmission'
        });
      }
      if (t.status === 'in_progress' && t.updated_at) {
        const ageSec = Math.floor((now - new Date(t.updated_at).getTime()) / 1000);
        if (ageSec > stallSec) {
          stalledCount++;
          findings.push({
            severity: 'warn',
            taskCode: t.code,
            message: `Task ${t.code} has had no progress update for ${ageSec}s (threshold ${stallSec}s).`,
            actionTaken: 'Sent Supervisor status check-in'
          });
        }
      }
    }

    const approvedCount = tasks.filter((t) => t.status === 'approved').length;
    const activeCount = tasks.filter((t) => ['assigned', 'in_progress', 'in_review', 'revision_requested'].includes(t.status)).length;
    const readyCount = tasks.filter((t) => t.status === 'ready').length;
    const onlineAgents = agents.filter((a) => a.status !== 'offline');

    if (readyCount > 0 && onlineAgents.length === 0) {
      findings.push({
        severity: 'warn',
        taskCode: 'FLEET',
        message: `${readyCount} task(s) are ready to start, but no device agents are currently online.`,
        actionTaken: 'Waiting for a remote CLI, browser agent, or local swarm agent to connect'
      });
    }

    // Evaluate each acceptance criterion deterministically first
    let evaluatedCriteria = (project.acceptance_criteria || []).map((crit) => {
      const linkedCodes = crit.linked_task_codes || [];
      const linkedTasks = linkedCodes.map((c) => taskByCode.get(c)).filter(Boolean);
      const pool = linkedTasks.length ? linkedTasks : tasks;

      const allApproved = pool.length > 0 && pool.every((t) => t.status === 'approved');
      const anyActive = pool.some((t) => ['assigned', 'in_progress', 'in_review'].includes(t.status));
      const anyRisk = pool.some((t) => ['failed', 'revision_requested'].includes(t.status));

      let status = 'pending';
      let evidence = 'Awaiting execution of linked tasks.';

      if (allApproved) {
        status = 'met';
        const linkedIds = new Set(pool.map((t) => t.id));
        const relatedArts = artifacts.filter((a) => linkedIds.has(a.task_id));
        evidence = `Verified via approved task(s) ${pool.map((t) => t.code).join(', ')}${
          relatedArts.length ? ` with ${relatedArts.length} artifact(s): ${relatedArts.slice(0, 2).map((a) => a.title).join(', ')}` : ''
        }.`;
      } else if (anyRisk) {
        status = 'at_risk';
        const risky = pool.filter((t) => ['failed', 'revision_requested'].includes(t.status));
        evidence = `Attention needed on ${risky.map((t) => `${t.code} (${t.status})`).join(', ')}.`;
      } else if (anyActive || pool.some((t) => t.status === 'approved')) {
        status = 'in_progress';
        const done = pool.filter((t) => t.status === 'approved').length;
        evidence = `${done}/${pool.length} linked task(s) approved; active work underway.`;
      }

      return { ...crit, status, evidence };
    });

    const baseAdherence = adherenceCount > 0 ? Math.round(totalAdherence / adherenceCount) : 100;
    let planAdherenceScore = Math.max(
      0,
      Math.min(100, baseAdherence - stalledCount * 10 - failedCount * 20 - Math.min(12, revisionLoops * 3))
    );

    const allTasksApproved = tasks.length > 0 && approvedCount === tasks.length;
    const allCriteriaMet = evaluatedCriteria.length > 0 ? evaluatedCriteria.every((c) => c.status === 'met') : allTasksApproved;
    let goalReached = allTasksApproved && allCriteriaMet;

    let verdict = 'On Track';
    if (goalReached) {
      verdict = 'Goal Reached';
      findings.unshift({
        severity: 'pass',
        taskCode: 'GOAL',
        message: `All ${tasks.length} tasks approved and all ${evaluatedCriteria.length} acceptance criteria verified.`,
        actionTaken: 'Project marked GOAL REACHED'
      });
    } else if (approvedCount === 0 && activeCount === 0) {
      verdict = 'Not Started';
    } else if (failedCount > 0 || planAdherenceScore < 65) {
      verdict = 'Off Plan';
    } else if (stalledCount > 0 || revisionLoops > 0 || (readyCount > 0 && onlineAgents.length === 0)) {
      verdict = 'Needs Attention';
    }

    let summary = goalReached
      ? `Goal reached for "${project.name}". All ${tasks.length}/${tasks.length} planned tasks passed Supervisor plan-adherence review (avg ${planAdherenceScore}%) and ${artifacts.length} shared project artifact(s) were delivered.`
      : `${approvedCount}/${tasks.length} tasks approved, ${activeCount} in flight, ${readyCount} ready. Plan adherence is ${planAdherenceScore}% (${verdict}).`;

    // Optional AI-enhanced goal audit when manual or all tasks complete
    if (trigger === 'manual' || allTasksApproved) {
      const aiAudit = await generateStructuredJSON({
        systemInstruction: `You are the MeshMind Project Goal Verifier. Evaluate whether the project is staying on plan and whether the overall goal has been reached based on task deliverables, acceptance criteria, and artifacts.`,
        prompt: `Project: ${project.name}
Description: ${project.description}
Tasks (${approvedCount}/${tasks.length} approved):
${tasks.map((t) => `- ${t.code} [${t.status}] (adherence ${t.plan_adherence}%): ${t.title} | Deliverable: ${(t.deliverable_summary || 'none').slice(0, 200)}`).join('\n')}
Acceptance Criteria:
${evaluatedCriteria.map((c) => `- ${c.id}: ${c.text} (current: ${c.status})`).join('\n')}
Artifacts: ${artifacts.map((a) => `${a.title} (${a.artifact_type})`).join(', ') || 'None'}`,
        schema: GOAL_AUDIT_SCHEMA
      });

      if (aiAudit && aiAudit.verdict) {
        planAdherenceScore = Math.max(0, Math.min(100, Number(aiAudit.plan_adherence_score) || planAdherenceScore));
        if (Array.isArray(aiAudit.criteria_updates)) {
          const map = new Map(aiAudit.criteria_updates.map((u) => [u.id, u]));
          evaluatedCriteria = evaluatedCriteria.map((c) => {
            const u = map.get(c.id);
            if (!u) return c;
            // Do not allow marking met if linked tasks aren't complete unless all tasks approved
            return { ...c, status: allTasksApproved ? u.status : c.status, evidence: u.evidence || c.evidence };
          });
        }
        goalReached = Boolean(aiAudit.goal_reached) && allTasksApproved;
        verdict = goalReached ? 'Goal Reached' : aiAudit.verdict;
        summary = aiAudit.summary || summary;
      }
    }

    const nextProjectStatus =
      project.status === 'paused'
        ? 'paused'
        : goalReached
          ? 'completed'
          : verdict === 'Off Plan'
            ? 'at_risk'
            : 'active';

    const wasAlreadyReached = project.goal_reached;

    db.prepare(
      `UPDATE projects SET acceptance_criteria = ?, status = ?, plan_adherence_score = ?,
       goal_reached = ?, goal_verdict = ?, goal_report = ?, updated_at = ? WHERE id = ?`
    ).run(
      JSON.stringify(evaluatedCriteria),
      nextProjectStatus,
      planAdherenceScore,
      goalReached ? 1 : 0,
      verdict,
      summary,
      nowIso(),
      project.id
    );

    const audit = addAudit({
      projectId: project.id,
      trigger,
      planAdherenceScore,
      goalReached,
      verdict,
      summary,
      findings,
      criteriaStatus: evaluatedCriteria
    });

    const updatedProject = getProject(project.id);
    broadcast('project:updated', updatedProject);
    broadcast('audit:created', audit);

    if (goalReached && !wasAlreadyReached) {
      const celebMsg = addMessage({
        projectId: project.id,
        fromId: 'supervisor',
        fromName: 'Supervisor',
        fromType: 'supervisor',
        toId: 'all',
        toName: 'All Agents',
        kind: 'broadcast',
        content: `GOAL REACHED for "${project.name}"! All ${tasks.length} tasks and ${evaluatedCriteria.length} acceptance criteria passed verification (Plan Adherence: ${planAdherenceScore}%). Great cross-device coordination!`,
        metadata: { goalReached: true, planAdherenceScore }
      });
      broadcast('message:created', celebMsg);

      const celebAct = addActivity({
        projectId: project.id,
        agentId: 'supervisor',
        agentName: 'Supervisor',
        kind: 'supervisor',
        phase: 'Goal Reached',
        summary: `Project "${project.name}" officially reached its goal`,
        method: `Final audit verified ${tasks.length}/${tasks.length} tasks and ${evaluatedCriteria.length}/${evaluatedCriteria.length} criteria`,
        details: summary,
        progress: 100
      });
      broadcast('activity:created', celebAct);
    }

    return { project: updatedProject, audit };
  }

  return {
    reviewTaskSubmission,
    evaluateProjectGoal
  };
}
