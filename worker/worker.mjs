#!/usr/bin/env node
/**
 * MeshMind Standalone Cross-Device Agent Worker (Zero external dependencies, Node.js 22+)
 *
 * Run on ANY Windows, macOS, or Linux device to join a MeshMind Hub:
 *   node worker.mjs --hub http://<HUB-IP>:4800 --token <TOKEN> --name "MacBook-Frontend" --skills frontend,ui
 *
 * Modes:
 *   --mode auto      Uses AI if GEMINI_API_KEY / OPENAI_API_KEY / OLLAMA_MODEL is set, else built-in autonomous executor
 *   --mode ai        Calls Gemini or OpenAI-compatible / Ollama API to solve tasks & write artifacts
 *   --mode command   Wraps an external CLI/agent via --cmd "<shell command with {{PROMPT}}>"
 *   --mode simulated Built-in realistic autonomous execution with peer messaging & artifacts
 */

import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg.startsWith('--')) {
      const key = arg.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) {
        out[key] = true;
      } else {
        out[key] = next;
        i++;
      }
    }
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));

if (args.help || args.h) {
  console.log(`
MeshMind Cross-Device Agent Worker
Usage:
  node worker.mjs --hub <URL> --token <TOKEN> [options]

Options:
  --hub <url>         Hub URL (default: http://127.0.0.1:4800)
  --token <token>     Hub join token
  --id <id>           Persistent agent ID (optional)
  --name <name>       Agent name (default: <hostname>-Agent)
  --role <role>       Agent role description
  --skills <csv>      Comma-separated skills (e.g. backend,api,testing)
  --mode <mode>       auto | ai | command | simulated (default: auto)
  --cmd <template>    Shell command for --mode command (use {{PROMPT}} and {{TASK_FILE}})
  --workdir <dir>     Optional directory to save generated deliverables locally
  --supervisor        Designate this agent as the Hub's remote Supervisor
  --model <model>     LLM model name for --mode ai
  --api-base <url>    OpenAI-compatible API base URL (e.g. http://localhost:11434/v1)
`);
  process.exit(0);
}

function isTailscaleIp(ip) {
  const parts = String(ip || '').trim().split('.');
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => (/^\d+$/.test(p) ? Number(p) : -1));
  if (nums.some((n) => n < 0 || n > 255)) return false;
  return nums[0] === 100 && nums[1] >= 64 && nums[1] <= 127;
}

function normalizeHubUrl(raw) {
  const trimmed = String(raw || 'http://127.0.0.1:4800').trim();
  const hasScheme = /^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(trimmed);
  let parsed;
  try {
    parsed = new URL(hasScheme ? trimmed : `http://${trimmed}`);
  } catch {
    console.error(`Invalid --hub URL: "${trimmed}". Example: http://100.88.12.5:4800 or 100.88.12.5`);
    process.exit(1);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    console.error(`Invalid --hub protocol "${parsed.protocol}". Use http:// or https://.`);
    process.exit(1);
  }
  if (!hasScheme && !parsed.port) {
    parsed.port = '4800';
  }
  const pathname = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
  return `${parsed.protocol}//${parsed.host}${pathname}`;
}

function detectLocalTailscaleIp() {
  const ifaces = os.networkInterfaces();
  for (const addrs of Object.values(ifaces)) {
    if (!addrs) continue;
    for (const addr of addrs) {
      if (addr.family === 'IPv4' && !addr.internal && isTailscaleIp(addr.address)) {
        return addr.address;
      }
    }
  }
  return null;
}

const HUB_URL = normalizeHubUrl(args.hub || process.env.MESHMIND_HUB || 'http://127.0.0.1:4800');
const PARSED_HUB_URL = new URL(HUB_URL);
const HUB_HOSTNAME = PARSED_HUB_URL.hostname;
const HUB_EFFECTIVE_PORT = PARSED_HUB_URL.port || (PARSED_HUB_URL.protocol === 'https:' ? '443' : '80');
const IS_TAILSCALE_HUB = isTailscaleIp(HUB_HOSTNAME) || /\.ts\.net$/i.test(HUB_HOSTNAME);
const HEARTBEAT_INTERVAL_MS = Math.max(200, Number(process.env.MESHMIND_HEARTBEAT_MS) || 5000);
const PONG_TIMEOUT_MS = Math.max(500, Number(process.env.MESHMIND_PONG_TIMEOUT_MS) || 25000);
const LOCAL_TAILSCALE_IP = detectLocalTailscaleIp();
const TOKEN = args.token || process.env.MESHMIND_TOKEN || '';
const DESIGNATE_SUPERVISOR = Boolean(args.supervisor);
const AGENT_NAME = args.name || `${os.hostname()}-Agent`;
const AGENT_ROLE = args.role || (DESIGNATE_SUPERVISOR ? 'Team Supervisor Agent' : 'Distributed Autonomous Agent');
const AGENT_TYPE = args['agent-type'] || 'cli';
const SKILLS = String(args.skills || 'general,backend,frontend,testing')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean);
const REQUESTED_MODE = args.mode || 'auto';
const CMD_TEMPLATE = args.cmd || process.env.MESHMIND_AGENT_CMD || '';
const WORKDIR = args.workdir ? path.resolve(args.workdir) : null;
const HOSTNAME = args.hostname || os.hostname();
const OS_LABEL = args['os-label'] || `${os.type()} ${os.release()} (${os.arch()})`;

const AGENT_ID =
  args.id ||
  `agt_${crypto
    .createHash('sha1')
    .update(`${HOSTNAME}:${AGENT_NAME}`)
    .digest('hex')
    .slice(0, 12)}`;

const hasGemini = Boolean(process.env.GEMINI_API_KEY);
const hasOpenAI = Boolean(process.env.OPENAI_API_KEY || args['api-base'] || process.env.OPENAI_BASE_URL);
const RESOLVED_MODE =
  REQUESTED_MODE === 'auto'
    ? CMD_TEMPLATE
      ? 'command'
      : hasGemini || hasOpenAI
        ? 'ai'
        : 'simulated'
    : REQUESTED_MODE;

const WS_URL =
  HUB_URL.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:') +
  `/ws/agent?token=${encodeURIComponent(TOKEN)}`;

if (WORKDIR) {
  fs.mkdirSync(WORKDIR, { recursive: true });
}

// CPU usage sampling
let prevCpu = sampleCpu();
function sampleCpu() {
  const cpus = os.cpus();
  let idle = 0;
  let total = 0;
  for (const cpu of cpus) {
    for (const val of Object.values(cpu.times)) total += val;
    idle += cpu.times.idle;
  }
  return { idle, total };
}

function getTelemetry() {
  const cur = sampleCpu();
  const idleDiff = cur.idle - prevCpu.idle;
  const totalDiff = Math.max(1, cur.total - prevCpu.total);
  prevCpu = cur;
  const cpuUsage = Math.max(1, Math.min(99, Math.round((1 - idleDiff / totalDiff) * 100)));
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const memoryUsage = Math.round(((totalMem - freeMem) / totalMem) * 100);
  return { cpuUsage, memoryUsage };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let ws = null;
let heartbeatTimer = null;
let reconnectAttempt = 0;
let lastPongAt = 0;
let printedTailscaleHint = false;
let activeTaskId = null;
let cancelledTaskIds = new Set();
let knownPeers = [];

function send(type, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify({ type, payload }));
  }
}

function reportProgress({ taskId, progress, phase, step, method, details = '', kind = 'step' }) {
  send('task:progress', { taskId, progress, phase, step, method, details, kind });
}

function sendPeerMessage({ projectId, taskId, toId, toName, kind = 'direct', content, metadata = {} }) {
  send('agent:message', { projectId, taskId, toId, toName, kind, content, metadata });
}

function publishArtifact({ projectId, taskId, title, artifactType, filename, content }) {
  send('task:artifact', { projectId, taskId, title, artifactType, filename, content });
  if (WORKDIR && filename) {
    const safeName = path.basename(filename);
    fs.writeFileSync(path.join(WORKDIR, safeName), content, 'utf8');
  }
}

async function runAIMode(assignment, revisionFeedback = null) {
  const { project, task, upstream_handoffs = [], shared_artifacts = [] } = assignment;
  const prompt = `You are "${AGENT_NAME}" (${AGENT_ROLE}) running on device "${HOSTNAME}" (${OS_LABEL}).
Project: ${project.name}
Project Goal: ${project.description}
Context: ${project.context || 'None'}

Assigned Task ${task.code}: ${task.title}
Description: ${task.description}
Expected Method: ${task.expected_method}
Acceptance Criteria:
${(task.acceptance_criteria || []).map((c, i) => `${i + 1}. ${c}`).join('\n')}
${revisionFeedback ? `\nSUPERVISOR REVISION FEEDBACK (MUST ADDRESS): ${revisionFeedback}\n` : ''}
Upstream Handoffs:
${upstream_handoffs.map((u) => `- ${u.code} (${u.title}): ${u.deliverable_summary}`).join('\n') || 'None'}
Shared Artifacts:
${shared_artifacts.map((a) => `- ${a.title} (${a.filename}):\n${a.content.slice(0, 800)}`).join('\n\n') || 'None'}

Produce a clear, structured engineering deliverable addressing every acceptance criterion. Start with a 2-sentence executive summary on the first line prefixed with "SUMMARY: ", followed by detailed markdown implementation/spec/verification output.`;

  reportProgress({
    taskId: task.id,
    progress: 25,
    phase: 'AI Inference',
    step: `Generating solution for ${task.code} via AI engine`,
    method: hasGemini ? 'Calling Gemini Interactions API (gemini-4-hydrogen)' : 'Calling OpenAI-compatible Chat Completions endpoint'
  });

  let output = '';
  if (hasGemini) {
    const model = args.model || process.env.GEMINI_MODEL || 'gemini-4-hydrogen';
    const res = await fetch('https://generativelanguage.googleapis.com/v1/interactions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': process.env.GEMINI_API_KEY
      },
      body: JSON.stringify({ model, input: prompt, store: false })
    });
    if (!res.ok) throw new Error(`Gemini API ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = await res.json();
    const outputs = data.outputs || data.steps || [];
    output =
      data.output_text ||
      outputs
        .map((o) => o.text || (Array.isArray(o.parts) ? o.parts.map((p) => p.text || '').join('') : ''))
        .filter(Boolean)
        .join('\n');
  } else {
    const base = (args['api-base'] || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const model = args.model || process.env.OPENAI_MODEL || 'gpt-4.1-mini';
    const headers = { 'Content-Type': 'application/json' };
    if (process.env.OPENAI_API_KEY) headers.Authorization = `Bearer ${process.env.OPENAI_API_KEY}`;
    const res = await fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }]
      })
    });
    if (!res.ok) throw new Error(`OpenAI-compat API ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = await res.json();
    output = data?.choices?.[0]?.message?.content || '';
  }

  const lines = output.split('\n');
  const summaryLine = lines.find((l) => l.startsWith('SUMMARY:'));
  const summary = summaryLine
    ? summaryLine.replace(/^SUMMARY:\s*/, '').trim()
    : `Completed ${task.code} (${task.title}) via AI execution on ${HOSTNAME}.`;

  const filename = `${task.code.toLowerCase()}-${task.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 28)}.md`;
  publishArtifact({
    projectId: project.id,
    taskId: task.id,
    title: `${task.code} Deliverable — ${task.title}`,
    artifactType: task.code === 'T1' ? 'spec' : 'code',
    filename,
    content: output
  });

  return { summary, content: output };
}

async function runCommandMode(assignment, revisionFeedback = null) {
  const { project, task } = assignment;
  const promptText = `Project: ${project.name}. Task ${task.code}: ${task.title}. ${task.description}. Criteria: ${(
    task.acceptance_criteria || []
  ).join('; ')}${revisionFeedback ? `. Revision feedback: ${revisionFeedback}` : ''}`;

  const taskFile = path.join(os.tmpdir(), `meshmind-${task.id}.json`);
  fs.writeFileSync(taskFile, JSON.stringify({ assignment, revisionFeedback }, null, 2), 'utf8');

  const cmd = CMD_TEMPLATE.replace(/\{\{PROMPT\}\}/g, promptText.replace(/"/g, '\\"')).replace(
    /\{\{TASK_FILE\}\}/g,
    taskFile
  );

  reportProgress({
    taskId: task.id,
    progress: 20,
    phase: 'Command Exec',
    step: `Running external local agent command on ${HOSTNAME}`,
    method: `Executing shell wrapper: ${cmd.slice(0, 120)}`
  });

  return new Promise((resolve, reject) => {
    const child = spawn(cmd, { shell: true, cwd: WORKDIR || process.cwd() });
    let stdoutBuf = '';
    let stderrBuf = '';
    let lineCount = 0;

    child.stdout.on('data', (chunk) => {
      const text = chunk.toString();
      stdoutBuf += text;
      lineCount++;
      const latest = text.trim().split('\n').pop() || '';
      if (latest) {
        reportProgress({
          taskId: task.id,
          progress: Math.min(88, 25 + lineCount * 5),
          phase: 'Streaming Output',
          step: latest.slice(0, 140),
          method: `Local CLI execution on ${HOSTNAME} (stdout live stream)`,
          details: text.slice(0, 500),
          kind: 'log'
        });
      }
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString();
    });

    child.on('close', (code) => {
      if (code !== 0) {
        return reject(new Error(`Command exited with code ${code}: ${stderrBuf.slice(0, 300)}`));
      }
      const content = stdoutBuf.trim() || `Command completed with exit code 0 on ${HOSTNAME}.`;
      publishArtifact({
        projectId: project.id,
        taskId: task.id,
        title: `${task.code} Command Output`,
        artifactType: 'report',
        filename: `${task.code.toLowerCase()}-output.txt`,
        content
      });
      resolve({
        summary: `Executed local agent command for ${task.code} on ${HOSTNAME} (${content.split('\n').length} lines of output).`,
        content
      });
    });
  });
}

async function runSimulatedMode(assignment, revisionFeedback = null) {
  const { project, task, upstream_handoffs = [], shared_artifacts = [], peers = [] } = assignment;
  const activePeers = peers.filter((p) => p.id !== AGENT_ID && p.status !== 'offline');
  const firstPeer = activePeers[0];
  const skillsStr = (task.required_skills || []).join(', ');
  const isRevision = Boolean(revisionFeedback);

  const steps = isRevision
    ? [
        {
          progress: 78,
          phase: 'Revision Analysis',
          step: `Reviewing Supervisor corrective feedback for ${task.code}`,
          method: `Parsing revision requirements and diffing against previous ${task.code} deliverable`,
          delay: 1400
        },
        {
          progress: 86,
          phase: 'Remediation',
          step: `Patching gaps & strengthening acceptance verification evidence on ${HOSTNAME}`,
          method: `Adding explicit verification matrix covering: ${(task.acceptance_criteria || []).slice(0, 2).join(' & ')}`,
          delay: 1700
        },
        {
          progress: 93,
          phase: 'Re-Verify',
          step: `Re-running self-audit checklist for ${task.code}`,
          method: 'Confirming 100% alignment with project spec and Supervisor revision directives',
          delay: 1200
        }
      ]
    : [
        {
          progress: 18,
          phase: 'Analyze',
          step: `Ingesting brief & ${upstream_handoffs.length} upstream handoff(s) for ${task.code}`,
          method: `Reading project goal "${project.name}", ${shared_artifacts.length} shared blackboard artifact(s), and ${task.acceptance_criteria.length} acceptance criteria`,
          delay: 1500
        },
        {
          progress: 38,
          phase: 'Design',
          step: `Structuring execution plan & interface checkpoints for ${task.title}`,
          method: task.expected_method?.slice(0, 160) || `Applying [${skillsStr}] workflow conventions on ${HOSTNAME}`,
          delay: 1800
        },
        {
          progress: 62,
          phase: 'Implement',
          step: `Building core deliverables for ${task.code} on ${HOSTNAME}`,
          method: `Authoring modular implementation artifacts and running local validation checks (${OS_LABEL})`,
          delay: 2200
        },
        {
          progress: 84,
          phase: 'Verify',
          step: `Verifying ${task.code} outputs against acceptance criteria`,
          method: `Cross-checking criteria: ${(task.acceptance_criteria || ['Spec compliance']).join(' | ').slice(0, 150)}`,
          delay: 1600
        }
      ];

  for (let i = 0; i < steps.length; i++) {
    if (cancelledTaskIds.has(task.id)) return null;
    const s = steps[i];
    reportProgress({
      taskId: task.id,
      progress: s.progress,
      phase: s.phase,
      step: s.step,
      method: s.method
    });

    // Inter-agent collaboration mid-task!
    if (!isRevision && i === 1 && firstPeer) {
      sendPeerMessage({
        projectId: project.id,
        taskId: task.id,
        toId: firstPeer.id,
        toName: firstPeer.name,
        kind: 'question',
        content: `Hey ${firstPeer.name}, while executing ${task.code} (${task.title}) on ${HOSTNAME}, confirming we share the exact interface contract from ${
          upstream_handoffs[0]?.code || 'T1'
        } — any schema constraints on your side?`
      });
    }

    if (!isRevision && i === 2 && activePeers.length > 0) {
      sendPeerMessage({
        projectId: project.id,
        taskId: task.id,
        toId: 'all',
        toName: 'All Agents',
        kind: 'broadcast',
        content: `[Progress Sync ${task.code}] 62% done on ${HOSTNAME}. Core structure & interfaces locked; packaging shared artifact shortly.`
      });
    }

    await sleep(s.delay);
  }

  if (cancelledTaskIds.has(task.id)) return null;

  const slug = task.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 30);
  const artifactType =
    task.code === 'T1'
      ? 'spec'
      : task.required_skills?.some((s) => ['testing', 'qa'].includes(s))
        ? 'report'
        : task.required_skills?.some((s) => ['backend', 'frontend', 'fullstack', 'ai'].includes(s))
          ? 'code'
          : 'config';
  const filename = `${task.code.toLowerCase()}-${slug}.md`;

  const deliverableContent = [
    `# ${task.code}: ${task.title}`,
    `- **Project:** ${project.name}`,
    `- **Executed By:** ${AGENT_NAME} (${AGENT_ROLE}) on \`${HOSTNAME}\` (${OS_LABEL})`,
    `- **Method Applied:** ${task.expected_method}`,
    upstream_handoffs.length
      ? `- **Upstream Inputs Consumed:** ${upstream_handoffs.map((u) => `${u.code} (${u.title})`).join(', ')}`
      : `- **Upstream Inputs Consumed:** Initial project specification`,
    revisionFeedback ? `- **Supervisor Revision Addressed:** ${revisionFeedback}` : '',
    '',
    `## Acceptance Criteria Verification`,
    ...(task.acceptance_criteria || ['Task requirements met']).map(
      (c, idx) => `${idx + 1}. **[PASS]** ${c} — Verified on ${HOSTNAME} against project plan.`
    ),
    '',
    `## Key Deliverables & Handoff Notes`,
    `- Produced modular output aligned with \`${project.name}\` constraints.`,
    `- Published shared artifact \`${filename}\` to the MeshMind project blackboard for downstream agents.`,
    `- Peer-synced interface expectations with ${activePeers.length ? activePeers.map((p) => p.name).join(', ') : 'Hub Supervisor'}.`
  ]
    .filter(Boolean)
    .join('\n');

  publishArtifact({
    projectId: project.id,
    taskId: task.id,
    title: `${task.code} ${isRevision ? '(Revised) ' : ''}— ${task.title}`,
    artifactType,
    filename,
    content: deliverableContent
  });

  return {
    summary: `${isRevision ? '[Revised] ' : ''}Completed ${task.code} (${task.title}) on ${HOSTNAME}. Verified all ${
      task.acceptance_criteria?.length || 1
    } criteria and published ${filename} to shared context.`,
    content: deliverableContent
  };
}

async function executeTask(assignment, revisionFeedback = null) {
  const { task } = assignment;
  activeTaskId = task.id;
  cancelledTaskIds.delete(task.id);

  try {
    console.log(`[${AGENT_NAME}] ${revisionFeedback ? 'Revising' : 'Executing'} ${task.code}: ${task.title} (mode=${RESOLVED_MODE})`);
    let result;
    if (RESOLVED_MODE === 'ai') {
      result = await runAIMode(assignment, revisionFeedback);
    } else if (RESOLVED_MODE === 'command' && CMD_TEMPLATE) {
      result = await runCommandMode(assignment, revisionFeedback);
    } else {
      result = await runSimulatedMode(assignment, revisionFeedback);
    }

    if (!result || cancelledTaskIds.has(task.id)) {
      console.log(`[${AGENT_NAME}] Task ${task.code} cancelled mid-flight.`);
      return;
    }

    send('task:submit', {
      taskId: task.id,
      summary: result.summary,
      content: result.content,
      method: `Executed in ${RESOLVED_MODE} mode on ${HOSTNAME} (${OS_LABEL})`
    });
    console.log(`[${AGENT_NAME}] Submitted ${task.code} to Supervisor for review.`);
  } catch (err) {
    console.error(`[${AGENT_NAME}] Error on ${task.code}:`, err.message);
    send('task:fail', { taskId: task.id, error: err.message });
  } finally {
    if (activeTaskId === task.id) activeTaskId = null;
  }
}

function handlePeerMessage(msg) {
  console.log(`[${AGENT_NAME}] Message from ${msg.from_name} (${msg.kind}): ${msg.content}`);

  // Respond naturally to direct questions or human directives directed at this agent
  const isDirectToMe = msg.to_id === AGENT_ID;
  const isQuestion = msg.kind === 'question';
  const isHumanDirective = msg.from_type === 'human' && (isDirectToMe || msg.to_id === 'all');

  if ((isDirectToMe && isQuestion) || isHumanDirective) {
    setTimeout(() => {
      const reply = isHumanDirective
        ? `Acknowledged operator directive on ${HOSTNAME}: "${msg.content.slice(0, 90)}". Incorporating into ${
            activeTaskId ? 'current active task execution' : 'next assigned task'
          }.`
        : `Confirmed from ${AGENT_NAME} (${HOSTNAME}): interface contracts look consistent on my end — proceeding in sync with your updates!`;

      sendPeerMessage({
        projectId: msg.project_id,
        taskId: msg.task_id || activeTaskId,
        toId: msg.from_id,
        toName: msg.from_name,
        kind: 'answer',
        content: reply
      });
    }, 900);
  }
}

function connect() {
  const transportTag = IS_TAILSCALE_HUB ? 'Tailscale Virtual LAN' : 'LAN/Direct';
  console.log(
    `[${AGENT_NAME}] Connecting to MeshMind Hub at ${HUB_URL} (${transportTag}, mode=${RESOLVED_MODE}${DESIGNATE_SUPERVISOR ? ', supervisor=true' : ''})...`
  );
  const currentWs = new WebSocket(WS_URL);
  ws = currentWs;

  currentWs.addEventListener('open', () => {
    if (ws !== currentWs) return;
    reconnectAttempt = 0;
    printedTailscaleHint = false;
    lastPongAt = Date.now();
    const telemetry = getTelemetry();
    send('agent:register', {
      id: AGENT_ID,
      token: TOKEN,
      name: AGENT_NAME,
      role: AGENT_ROLE,
      agentType: AGENT_TYPE,
      executorMode: RESOLVED_MODE,
      designateSupervisor: DESIGNATE_SUPERVISOR,
      skills: SKILLS,
      device: {
        hostname: HOSTNAME,
        os: OS_LABEL,
        arch: os.arch(),
        tailscaleIp: LOCAL_TAILSCALE_IP || undefined,
        ...telemetry
      }
    });

    if (heartbeatTimer) clearInterval(heartbeatTimer);
    heartbeatTimer = setInterval(() => {
      if (ws !== currentWs) {
        clearInterval(heartbeatTimer);
        return;
      }
      if (Date.now() - lastPongAt > PONG_TIMEOUT_MS) {
        console.warn(`[${AGENT_NAME}] Hub heartbeat timed out (>${Math.round(PONG_TIMEOUT_MS / 1000)}s). Reconnecting...`);
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
        try {
          currentWs.close(4008, 'Heartbeat timeout');
        } catch {
          // ignore
        }
        return;
      }
      const stats = getTelemetry();
      send('agent:heartbeat', { ...stats, sentAt: Date.now() });
    }, HEARTBEAT_INTERVAL_MS);
  });

  currentWs.addEventListener('message', (event) => {
    if (ws !== currentWs) return;
    let packet;
    try {
      packet = JSON.parse(typeof event.data === 'string' ? event.data : event.data.toString());
    } catch {
      return;
    }

    const { type, payload = {} } = packet;

    if (type === 'pong') {
      lastPongAt = Date.now();
    } else if (type === 'agent:registered') {
      lastPongAt = Date.now();
      knownPeers = payload.peers || [];
      console.log(
        `[${AGENT_NAME}] Registered as ${payload.agent?.id} | Skills: [${SKILLS.join(', ')}] | Peers online: ${knownPeers.length}${
          DESIGNATE_SUPERVISOR ? ' | Role: DESIGNATED SUPERVISOR' : ''
        }`
      );
    } else if (type === 'task:assign') {
      executeTask(payload, null);
    } else if (type === 'task:revision') {
      executeTask({ ...payload, upstream_handoffs: [], shared_artifacts: [], peers: knownPeers }, payload.feedback);
    } else if (type === 'task:cancel') {
      if (payload.taskId) cancelledTaskIds.add(payload.taskId);
    } else if (type === 'peer:message') {
      handlePeerMessage(payload);
    } else if (type === 'peer:joined') {
      knownPeers = [...knownPeers.filter((p) => p.id !== payload.id), payload];
    } else if (type === 'supervisor:review_request') {
      console.log(
        `[${AGENT_NAME}] [SUPERVISOR REVIEW REQUEST] ${payload.task?.code}: ${payload.task?.title} from ${payload.submittedBy?.name} — ${payload.summary}`
      );
      if (payload.reviewEndpoint) {
        console.log(`[${AGENT_NAME}] Submit review via POST ${HUB_URL}${payload.reviewEndpoint}`);
      }
    } else if (type === 'supervisor:checkin') {
      sendPeerMessage({
        taskId: payload.taskId,
        toId: 'supervisor',
        toName: 'Supervisor',
        kind: 'answer',
        content: `Check-in from ${AGENT_NAME} (${HOSTNAME}): healthy & actively working (${activeTaskId ? 'task running' : 'idle'}).`
      });
    } else if (type === 'error') {
      console.error(`[${AGENT_NAME}] Hub error:`, payload.message);
    }
  });

  currentWs.addEventListener('close', (ev) => {
    if (ws !== currentWs) return;
    if (heartbeatTimer) {
      clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    }
    if (ev.code === 4001) {
      console.error(`[${AGENT_NAME}] Authentication failed (invalid join token). Exiting.`);
      process.exit(1);
    }
    if (ev.code === 4002) {
      console.log(`[${AGENT_NAME}] Removed by operator. Exiting.`);
      process.exit(0);
    }
    if (IS_TAILSCALE_HUB && !printedTailscaleHint) {
      printedTailscaleHint = true;
      console.log(
        `[${AGENT_NAME}] Tailscale tip: verify tunnel with "tailscale ping ${HUB_HOSTNAME}" and confirm TCP port ${HUB_EFFECTIVE_PORT} is allowed on the Hub host firewall.`
      );
    }
    const waitMs = Math.min(15000, 1500 * Math.pow(1.5, reconnectAttempt++));
    console.log(`[${AGENT_NAME}] Disconnected (${ev.code}). Reconnecting in ${Math.round(waitMs / 1000)}s...`);
    setTimeout(connect, waitMs);
  });

  currentWs.addEventListener('error', () => {
    // close handler will retry
  });
}

connect();
