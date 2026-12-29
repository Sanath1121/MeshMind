import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  isTailscaleIp,
  isPrivateLanIp,
  classifyInterface,
  normalizeHubUrl,
  getNetworkEndpoints
} from '../server/network.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.join(__dirname, '..');

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForHealth(baseUrl, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return await res.json();
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Hub at ${baseUrl} did not become healthy within ${timeoutMs}ms`);
}

async function waitUntil(fn, timeoutMs = 8000, intervalMs = 150) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = await fn();
    if (val) return val;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error(`Condition not met within ${timeoutMs}ms`);
}

async function api(baseUrl, endpoint, { method = 'GET', body, token } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers['X-MeshMind-Token'] = token;
  const res = await fetch(`${baseUrl}${endpoint}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, ok: res.ok, data };
}

// ==================== UNIT TESTS: network.mjs ====================

test('isTailscaleIp validates RFC 6598 100.64.0.0/10 boundaries accurately', () => {
  assert.equal(isTailscaleIp('100.64.0.0'), true);
  assert.equal(isTailscaleIp('100.64.0.1'), true);
  assert.equal(isTailscaleIp('100.88.12.5'), true);
  assert.equal(isTailscaleIp('100.127.255.255'), true);

  assert.equal(isTailscaleIp('100.63.255.255'), false);
  assert.equal(isTailscaleIp('100.128.0.0'), false);
  assert.equal(isTailscaleIp('192.168.1.10'), false);
  assert.equal(isTailscaleIp('10.0.0.5'), false);
  assert.equal(isTailscaleIp('100.88.12.999'), false);
  assert.equal(isTailscaleIp('not-an-ip'), false);
  assert.equal(isTailscaleIp(''), false);
  assert.equal(isTailscaleIp(null), false);
});

test('isPrivateLanIp & classifyInterface distinguish Tailscale vs LAN vs other', () => {
  assert.equal(isPrivateLanIp('192.168.0.42'), true);
  assert.equal(isPrivateLanIp('10.10.0.1'), true);
  assert.equal(isPrivateLanIp('172.16.5.1'), true);
  assert.equal(isPrivateLanIp('172.31.255.1'), true);
  assert.equal(isPrivateLanIp('172.32.0.1'), false);
  assert.equal(isPrivateLanIp('100.88.12.5'), false);

  assert.equal(classifyInterface('Tailscale', '100.88.12.5'), 'tailscale');
  assert.equal(classifyInterface('utun4', '100.101.2.3'), 'tailscale');
  assert.equal(classifyInterface('Wi-Fi', '192.168.1.25'), 'lan');
  assert.equal(classifyInterface('Ethernet', '203.0.113.5'), 'other');
});

test('normalizeHubUrl handles bare Tailscale IPs, ports, MagicDNS, HTTPS, empty, and invalid inputs', () => {
  assert.equal(normalizeHubUrl('', 4800), '');
  assert.equal(normalizeHubUrl('   ', 4800), '');
  assert.equal(normalizeHubUrl('100.88.12.5', 4800), 'http://100.88.12.5:4800');
  assert.equal(normalizeHubUrl('100.88.12.5:5500', 4800), 'http://100.88.12.5:5500');
  assert.equal(normalizeHubUrl('http://100.88.12.5:4800///', 4800), 'http://100.88.12.5:4800');
  assert.equal(normalizeHubUrl('jaswanth-pc.tail123.ts.net', 4800), 'http://jaswanth-pc.tail123.ts.net:4800');
  assert.equal(normalizeHubUrl('https://mesh.example.ts.net/', 4800), 'https://mesh.example.ts.net');

  assert.throws(() => normalizeHubUrl('ftp://100.88.12.5:4800', 4800), /http:\/\/ or https:\/\//);
  assert.throws(() => normalizeHubUrl('http://[::1', 4800), /Invalid Hub URL/);
});

test('getNetworkEndpoints detects Tailscale and LAN interfaces and prioritizes recommendedRemoteUrl', () => {
  const fakeIfaces = {
    Loopback: [{ address: '127.0.0.1', family: 'IPv4', internal: true }],
    'Wi-Fi': [{ address: '192.168.1.44', family: 'IPv4', internal: false }],
    Tailscale: [{ address: '100.88.12.5', family: 'IPv4', internal: false }],
    vEthernet: [{ address: '172.24.0.1', family: 'IPv4', internal: false }]
  };

  const ep = getNetworkEndpoints(4800, { networkInterfaces: fakeIfaces });
  assert.equal(ep.tailscaleDetected, true);
  assert.equal(ep.tailscaleIp, '100.88.12.5');
  assert.equal(ep.tailscaleUrl, 'http://100.88.12.5:4800');
  assert.equal(ep.tailscaleWsUrl, 'ws://100.88.12.5:4800/ws/agent');
  assert.equal(ep.primaryLanUrl, 'http://192.168.1.44:4800');
  assert.equal(ep.recommendedRemoteUrl, 'http://100.88.12.5:4800');
  assert.equal(ep.interfaces[0].kind, 'tailscale');
  assert.match(ep.firewallCommand, /LocalPort 4800/);

  // Custom URL overrides Tailscale for recommendedRemoteUrl
  const epCustom = getNetworkEndpoints(4800, {
    networkInterfaces: fakeIfaces,
    customHubUrl: 'jaswanth-pc.tail999.ts.net'
  });
  assert.equal(epCustom.customHubUrl, 'http://jaswanth-pc.tail999.ts.net:4800');
  assert.equal(epCustom.recommendedRemoteUrl, 'http://jaswanth-pc.tail999.ts.net:4800');

  // Without Tailscale, falls back cleanly to LAN
  const noTs = getNetworkEndpoints(4800, {
    networkInterfaces: { 'Wi-Fi': [{ address: '192.168.1.44', family: 'IPv4', internal: false }] }
  });
  assert.equal(noTs.tailscaleDetected, false);
  assert.equal(noTs.tailscaleIp, null);
  assert.equal(noTs.recommendedRemoteUrl, 'http://192.168.1.44:4800');
});

// ==================== INTEGRATION TESTS: Live Hub + Team + Worker ====================

test('Live Hub integration: Tailscale settings, 3-laptop Supervisor workflow, and WebSocket worker.mjs', async (t) => {
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'meshmind-test-'));
  const dbPath = path.join(tmpDir, 'test.sqlite');

  const hubProc = spawn(process.execPath, [path.join(ROOT_DIR, 'server', 'index.mjs')], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      PORT: String(port),
      HOST: '127.0.0.1',
      MESHMIND_DB_PATH: dbPath
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const childProcs = [hubProc];
  t.after(() => {
    for (const p of childProcs) {
      if (p && !p.killed) {
        try {
          p.kill();
        } catch {
          // ignore
        }
      }
    }
    setTimeout(() => {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {
        // ignore on Windows locked file
      }
    }, 300);
  });

  const health = await waitForHealth(baseUrl);
  assert.equal(health.ok, true);
  assert.equal(health.network.port, port);

  // 1. Bootstrap, /worker.mjs download, & Tailscale diagnostic endpoint
  const workerRes = await fetch(`${baseUrl}/worker.mjs`);
  assert.equal(workerRes.status, 200);
  const workerSource = await workerRes.text();
  assert.match(workerSource, /--supervisor/);

  const boot = await api(baseUrl, '/api/bootstrap');
  assert.equal(boot.status, 200);
  const token = boot.data.settings.hub_token;
  assert.ok(token.startsWith('mm_'));

  const tsProbe = await api(baseUrl, '/api/network/tailscale');
  assert.equal(tsProbe.status, 200);
  assert.ok(tsProbe.data.tailscale);
  assert.match(tsProbe.data.tailscale.firewallCommand, new RegExp(`LocalPort ${port}`));

  // Connect real Dashboard WebSocket to verify live settings:updated & network:updated broadcasts
  const dashEvents = [];
  const dashWs = new WebSocket(`ws://127.0.0.1:${port}/ws/dashboard`);
  await new Promise((resolve, reject) => {
    dashWs.addEventListener('open', resolve, { once: true });
    dashWs.addEventListener('error', reject, { once: true });
  });
  dashWs.addEventListener('message', (ev) => {
    try {
      dashEvents.push(JSON.parse(ev.data.toString()));
    } catch {
      // ignore
    }
  });
  t.after(() => {
    try {
      dashWs.close();
    } catch {
      // ignore
    }
  });

  // 2. Settings: public_hub_url normalization & validation
  const badUrlRes = await api(baseUrl, '/api/settings', {
    method: 'PATCH',
    body: { public_hub_url: 'ftp://100.88.12.5' }
  });
  assert.equal(badUrlRes.status, 400);

  const setTsRes = await api(baseUrl, '/api/settings', {
    method: 'PATCH',
    body: { public_hub_url: '100.88.12.5' }
  });
  assert.equal(setTsRes.status, 200);
  assert.equal(setTsRes.data.settings.public_hub_url, `http://100.88.12.5:${port}`);
  assert.equal(setTsRes.data.network.recommendedRemoteUrl, `http://100.88.12.5:${port}`);

  await waitUntil(
    () =>
      dashEvents.some((e) => e.event === 'settings:updated' && e.data.public_hub_url === `http://100.88.12.5:${port}`) &&
      dashEvents.some((e) => e.event === 'network:updated' && e.data.customHubUrl === `http://100.88.12.5:${port}`)
  );

  // Clear custom URL cleanly
  const clearTsRes = await api(baseUrl, '/api/settings', {
    method: 'PATCH',
    body: { public_hub_url: '' }
  });
  assert.equal(clearTsRes.status, 200);
  assert.equal(clearTsRes.data.settings.public_hub_url, '');

  // 3. Token enforcement on /api/agent-api/*
  const unauth = await api(baseUrl, '/api/agent-api/register', {
    method: 'POST',
    body: { id: 'agt_bad', name: 'Bad' },
    token: 'wrong_token'
  });
  assert.equal(unauth.status, 401);

  // 4. Register 3-laptop / 4-agent team (Jaswanth-Supervisor + Jaswanth-Dev + Sanath-Dev + Umesh-Dev)
  const supReg = await api(baseUrl, '/api/agent-api/register', {
    method: 'POST',
    token,
    body: {
      id: 'agt_jaswanth_sup',
      name: 'Jaswanth-Supervisor',
      role: 'Team Supervisor',
      skills: ['planning', 'architecture', 'review', 'qa'],
      designateSupervisor: true,
      device: { hostname: 'jaswanth-laptop', os: 'Windows 11' }
    }
  });
  assert.equal(supReg.status, 201);

  const settingsAfterSup = await api(baseUrl, '/api/settings');
  assert.equal(settingsAfterSup.data.settings.supervisor_agent_id, 'agt_jaswanth_sup');

  for (const dev of [
    { id: 'agt_jaswanth_dev', name: 'Jaswanth-Dev', skills: ['architecture', 'backend', 'api'], host: 'jaswanth-laptop' },
    { id: 'agt_sanath_dev', name: 'Sanath-Dev', skills: ['frontend', 'ui', 'fullstack'], host: 'sanath-laptop' },
    { id: 'agt_umesh_dev', name: 'Umesh-Dev', skills: ['testing', 'qa', 'backend'], host: 'umesh-laptop' }
  ]) {
    const r = await api(baseUrl, '/api/agent-api/register', {
      method: 'POST',
      token,
      body: {
        id: dev.id,
        name: dev.name,
        role: 'Developer Agent',
        skills: dev.skills,
        device: { hostname: dev.host, os: 'Windows 11' }
      }
    });
    assert.equal(r.status, 201);
  }

  // 5. Create project & verify Supervisor is excluded from worker auto-dispatch
  const prjRes = await api(baseUrl, '/api/projects', {
    method: 'POST',
    body: {
      name: 'Tailscale Remote Team Sprint',
      description: 'Build and test a distributed feature across 3 laptops over Tailscale.',
      acceptanceCriteria: ['Architecture spec locked', 'Implementation verified'],
      autoStart: true
    }
  });
  assert.equal(prjRes.status, 201);
  const projectId = prjRes.data.project.id;

  const assignedTask = await waitUntil(async () => {
    const p = await api(baseUrl, `/api/projects/${projectId}`);
    return p.data.tasks.find((t) => t.status === 'assigned' || t.status === 'in_progress');
  });
  assert.notEqual(assignedTask.assigned_agent_id, 'agt_jaswanth_sup', 'Supervisor must not be auto-dispatched worker tasks');

  const assignedDevId = assignedTask.assigned_agent_id;

  // 6. Send "To: Supervisor" message from Sanath-Dev -> routed to Jaswanth-Supervisor inbox
  const msgToSup = await api(baseUrl, '/api/agent-api/agt_sanath_dev/message', {
    method: 'POST',
    token,
    body: { projectId, toId: 'supervisor', kind: 'question', content: 'Ready on Tailscale 100.x — any priority changes?' }
  });
  assert.equal(msgToSup.status, 201);
  assert.match(msgToSup.data.message.to_name, /Jaswanth-Supervisor/);

  const supPoll1 = await api(baseUrl, '/api/agent-api/agt_jaswanth_sup/poll', { token });
  assert.ok(supPoll1.data.events.some((e) => e.type === 'peer:message' && e.payload.content.includes('Tailscale 100.x')));

  // 7. Dev agent submits task -> routed to remote Supervisor (in_review)
  const submit1 = await api(baseUrl, `/api/agent-api/${assignedDevId}/submit`, {
    method: 'POST',
    token,
    body: {
      taskId: assignedTask.id,
      summary: 'Initial draft deliverable',
      content: '# Draft spec'
    }
  });
  assert.equal(submit1.status, 200);
  assert.equal(submit1.data.routedToSupervisor, 'agt_jaswanth_sup');
  assert.equal(submit1.data.task.status, 'in_review');

  const supPoll2 = await api(baseUrl, '/api/agent-api/agt_jaswanth_sup/poll', { token });
  assert.ok(supPoll2.data.events.some((e) => e.type === 'supervisor:review_request' && e.payload.task.id === assignedTask.id));

  // 8. Unauthorized non-supervisor cannot call /review or /assign
  const forbiddenReview = await api(baseUrl, '/api/agent-api/agt_sanath_dev/review', {
    method: 'POST',
    token,
    body: { taskId: assignedTask.id, verdict: 'approved' }
  });
  assert.equal(forbiddenReview.status, 403);

  const forbiddenAssign = await api(baseUrl, '/api/agent-api/agt_sanath_dev/assign', {
    method: 'POST',
    token,
    body: { taskId: assignedTask.id, agentId: 'agt_umesh_dev' }
  });
  assert.equal(forbiddenAssign.status, 403);

  // 9. Designated Supervisor requests revision -> worker gets task:revision
  const revRes = await api(baseUrl, '/api/agent-api/agt_jaswanth_sup/review', {
    method: 'POST',
    token,
    body: {
      taskId: assignedTask.id,
      verdict: 'revision_requested',
      planAdherence: 70,
      feedback: 'Add concrete API contract section'
    }
  });
  assert.equal(revRes.status, 200);
  assert.equal(revRes.data.task.status, 'revision_requested');

  const devPoll = await api(baseUrl, `/api/agent-api/${assignedDevId}/poll`, { token });
  assert.ok(devPoll.data.events.some((e) => e.type === 'task:revision' && e.payload.feedback.includes('API contract')));

  // 10. Dev re-submits -> Supervisor approves -> downstream handoff + tasks unlocked
  const submit2 = await api(baseUrl, `/api/agent-api/${assignedDevId}/submit`, {
    method: 'POST',
    token,
    body: {
      taskId: assignedTask.id,
      summary: 'Updated spec with full API contracts',
      content: '# Complete Spec\n## API Contracts\n...'
    }
  });
  assert.equal(submit2.status, 200);

  const approveRes = await api(baseUrl, '/api/agent-api/agt_jaswanth_sup/review', {
    method: 'POST',
    token,
    body: {
      taskId: assignedTask.id,
      verdict: 'approved',
      planAdherence: 100,
      feedback: 'Verified API contracts — approved!'
    }
  });
  assert.equal(approveRes.status, 200);
  assert.equal(approveRes.data.task.status, 'approved');

  const prjAfterApprove = await api(baseUrl, `/api/projects/${projectId}`);
  assert.ok(
    prjAfterApprove.data.messages.some((m) => m.kind === 'handoff' && m.task_id === assignedTask.id),
    'Expected downstream handoff message after remote Supervisor approval'
  );

  // 11. Deleting designated Supervisor clears supervisor_agent_id cleanly
  const delSup = await api(baseUrl, '/api/agents/agt_jaswanth_sup', { method: 'DELETE' });
  assert.equal(delSup.status, 200);
  const settingsAfterDel = await api(baseUrl, '/api/settings');
  assert.equal(settingsAfterDel.data.settings.supervisor_agent_id, '');

  // 12. Real WebSocket worker.mjs with bare host:port & --supervisor flag
  const workerProc = spawn(
    process.execPath,
    [
      path.join(ROOT_DIR, 'worker', 'worker.mjs'),
      '--hub',
      `127.0.0.1:${port}`,
      '--token',
      token,
      '--name',
      'WS-Supervisor-Node',
      '--skills',
      'review,planning',
      '--supervisor'
    ],
    { cwd: ROOT_DIR, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  childProcs.push(workerProc);

  const wsAgent = await waitUntil(async () => {
    const b = await api(baseUrl, '/api/bootstrap');
    return b.data.agents.find((a) => a.name === 'WS-Supervisor-Node' && a.status === 'online');
  });
  assert.equal(wsAgent.name, 'WS-Supervisor-Node');

  const settingsAfterWsSup = await api(baseUrl, '/api/settings');
  assert.equal(settingsAfterWsSup.data.settings.supervisor_agent_id, wsAgent.id);

  // 13. Invalid --hub protocol in worker.mjs exits non-zero cleanly
  const badWorkerExit = await new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(ROOT_DIR, 'worker', 'worker.mjs'), '--hub', 'ftp://100.88.12.5'], {
      cwd: ROOT_DIR,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stderr = '';
    p.stderr.on('data', (c) => {
      stderr += c.toString();
    });
    p.on('close', (code) => resolve({ code, stderr }));
  });
  assert.equal(badWorkerExit.code, 1);
  assert.match(badWorkerExit.stderr, /Invalid --hub protocol/);
});
