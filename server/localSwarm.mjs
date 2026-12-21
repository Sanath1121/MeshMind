import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKER_SCRIPT = path.join(__dirname, '..', 'worker', 'worker.mjs');

const DEFAULT_SWARM_PROFILES = [
  {
    name: 'Atlas-Architect',
    role: 'Systems Architect & Planner',
    skills: 'architecture,planning,devops,systems,fullstack',
    hostname: 'workstation-arch-01',
    osLabel: 'Windows 11 Pro (Local Node)'
  },
  {
    name: 'Nova-Backend',
    role: 'Backend, API & AI Engineer',
    skills: 'backend,database,api,ai,data,fullstack',
    hostname: 'ubuntu-compute-02',
    osLabel: 'Ubuntu 24.04 LTS (Local Node)'
  },
  {
    name: 'Pixel-Frontend',
    role: 'Frontend UI & QA Verifier',
    skills: 'frontend,ui,design,testing,qa,security',
    hostname: 'macbook-studio-03',
    osLabel: 'macOS 15 Sequoia (Local Node)'
  }
];

export function createLocalSwarmManager({ port, getToken }) {
  const children = new Map();

  function spawnLocalWorker(profile) {
    const token = getToken();
    const hubUrl = `http://127.0.0.1:${port}`;
    const args = [
      WORKER_SCRIPT,
      '--hub',
      hubUrl,
      '--token',
      token,
      '--name',
      profile.name,
      '--role',
      profile.role || 'General Agent',
      '--skills',
      profile.skills || 'general',
      '--mode',
      profile.mode || 'auto',
      '--agent-type',
      'local-demo'
    ];
    if (profile.hostname) {
      args.push('--hostname', profile.hostname);
    }
    if (profile.osLabel) {
      args.push('--os-label', profile.osLabel);
    }

    const child = spawn(process.execPath, args, {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env }
    });

    const id = `${profile.name}-${child.pid}`;
    children.set(id, { child, profile, pid: child.pid, startedAt: new Date().toISOString() });

    child.stdout?.on('data', (chunk) => {
      const line = chunk.toString().trim();
      if (line) console.log(`[LocalWorker:${profile.name}] ${line}`);
    });
    child.stderr?.on('data', (chunk) => {
      const line = chunk.toString().trim();
      if (line) console.error(`[LocalWorker:${profile.name}:ERR] ${line}`);
    });
    child.on('exit', () => {
      children.delete(id);
    });

    return { id, pid: child.pid, name: profile.name };
  }

  function spawnDefaultSwarm() {
    const activeNames = new Set(Array.from(children.values()).map((c) => c.profile.name));
    const spawned = [];
    for (const profile of DEFAULT_SWARM_PROFILES) {
      if (!activeNames.has(profile.name)) {
        spawned.push(spawnLocalWorker(profile));
      }
    }
    return spawned;
  }

  function stopAll() {
    let count = 0;
    for (const [id, entry] of children.entries()) {
      try {
        entry.child.kill();
        count++;
      } catch {
        // ignore
      }
      children.delete(id);
    }
    return count;
  }

  function listManaged() {
    return Array.from(children.entries()).map(([id, entry]) => ({
      id,
      pid: entry.pid,
      name: entry.profile.name,
      role: entry.profile.role,
      startedAt: entry.startedAt
    }));
  }

  return {
    spawnLocalWorker,
    spawnDefaultSwarm,
    stopAll,
    listManaged
  };
}
