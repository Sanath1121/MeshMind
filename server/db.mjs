import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = process.env.MESHMIND_DB_PATH || path.join(DATA_DIR, 'meshmind.sqlite');
export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    context TEXT DEFAULT '',
    acceptance_criteria TEXT DEFAULT '[]',
    status TEXT DEFAULT 'active',
    plan_summary TEXT DEFAULT '',
    plan_adherence_score INTEGER DEFAULT 100,
    goal_reached INTEGER DEFAULT 0,
    goal_verdict TEXT DEFAULT 'In Progress',
    goal_report TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    code TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    expected_method TEXT DEFAULT '',
    acceptance_criteria TEXT DEFAULT '[]',
    required_skills TEXT DEFAULT '[]',
    depends_on TEXT DEFAULT '[]',
    priority TEXT DEFAULT 'medium',
    status TEXT DEFAULT 'pending',
    assigned_agent_id TEXT,
    progress INTEGER DEFAULT 0,
    current_step TEXT DEFAULT '',
    current_method TEXT DEFAULT '',
    deliverable_summary TEXT DEFAULT '',
    deliverable_content TEXT DEFAULT '',
    supervisor_verdict TEXT DEFAULT 'pending',
    supervisor_feedback TEXT DEFAULT '',
    plan_adherence INTEGER DEFAULT 100,
    revision_count INTEGER DEFAULT 0,
    started_at TEXT,
    completed_at TEXT,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS agents (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT DEFAULT 'General Agent',
    agent_type TEXT DEFAULT 'cli',
    executor_mode TEXT DEFAULT 'auto',
    skills TEXT DEFAULT '[]',
    device_hostname TEXT DEFAULT 'unknown',
    device_os TEXT DEFAULT 'unknown',
    device_arch TEXT DEFAULT '',
    device_ip TEXT DEFAULT '',
    cpu_usage REAL DEFAULT 0,
    memory_usage REAL DEFAULT 0,
    latency_ms INTEGER DEFAULT 0,
    status TEXT DEFAULT 'online',
    current_project_id TEXT,
    current_task_id TEXT,
    current_action TEXT DEFAULT 'Standing by for task assignment',
    current_method TEXT DEFAULT 'Idle — polling hub task scheduler',
    current_progress INTEGER DEFAULT 0,
    tasks_completed INTEGER DEFAULT 0,
    last_heartbeat TEXT NOT NULL,
    connected_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS activities (
    id TEXT PRIMARY KEY,
    project_id TEXT,
    task_id TEXT,
    agent_id TEXT,
    agent_name TEXT DEFAULT 'System',
    kind TEXT DEFAULT 'step',
    phase TEXT DEFAULT 'Execution',
    summary TEXT NOT NULL,
    method TEXT DEFAULT '',
    details TEXT DEFAULT '',
    progress INTEGER,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    project_id TEXT,
    task_id TEXT,
    from_id TEXT NOT NULL,
    from_name TEXT NOT NULL,
    from_type TEXT DEFAULT 'agent',
    to_id TEXT NOT NULL,
    to_name TEXT NOT NULL,
    kind TEXT DEFAULT 'direct',
    content TEXT NOT NULL,
    metadata TEXT DEFAULT '{}',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS artifacts (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    task_id TEXT,
    agent_id TEXT,
    agent_name TEXT DEFAULT 'System',
    title TEXT NOT NULL,
    artifact_type TEXT DEFAULT 'note',
    filename TEXT DEFAULT '',
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS audits (
    id TEXT PRIMARY KEY,
    project_id TEXT NOT NULL,
    trigger TEXT DEFAULT 'auto',
    plan_adherence_score INTEGER DEFAULT 100,
    goal_reached INTEGER DEFAULT 0,
    verdict TEXT DEFAULT 'On Track',
    summary TEXT DEFAULT '',
    findings TEXT DEFAULT '[]',
    criteria_status TEXT DEFAULT '[]',
    created_at TEXT NOT NULL,
    FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_tasks_project ON tasks(project_id);
  CREATE INDEX IF NOT EXISTS idx_activities_project ON activities(project_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_activities_agent ON activities(agent_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_messages_project ON messages(project_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_artifacts_project ON artifacts(project_id, created_at);
  CREATE INDEX IF NOT EXISTS idx_audits_project ON audits(project_id, created_at);
`);

export function uid(prefix = 'id') {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

export function nowIso() {
  return new Date().toISOString();
}

export function safeJsonParse(str, fallback) {
  if (!str) return fallback;
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

const DEFAULT_SETTINGS = {
  hub_token: () => `mm_${crypto.randomBytes(12).toString('hex')}`,
  llm_provider: () => (process.env.GEMINI_API_KEY ? 'gemini' : process.env.OPENAI_API_KEY ? 'openai' : 'builtin'),
  llm_api_key: () => process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY || '',
  llm_model: () => (process.env.GEMINI_API_KEY ? 'gemini-4-hydrogen' : 'gpt-4.1-mini'),
  llm_base_url: () => process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
  auto_dispatch: () => 'true',
  auto_review: () => 'true',
  stall_timeout_sec: () => '90',
  supervisor_agent_id: () => '',
  public_hub_url: () => process.env.MESHMIND_PUBLIC_URL || ''
};

export function initSettings() {
  const getStmt = db.prepare('SELECT value FROM settings WHERE key = ?');
  const setStmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
  for (const [key, defaultFn] of Object.entries(DEFAULT_SETTINGS)) {
    const row = getStmt.get(key);
    if (!row) {
      setStmt.run(key, defaultFn());
    }
  }
}

initSettings();

export function getSetting(key, fallback = '') {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

export function setSetting(key, value) {
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, String(value ?? ''));
}

export function getAllSettings({ maskSecret = false } = {}) {
  const rows = db.prepare('SELECT key, value FROM settings').all();
  const out = {};
  for (const r of rows) {
    if (maskSecret && r.key === 'llm_api_key') {
      out.has_api_key = Boolean(r.value);
      out.llm_api_key_masked = r.value ? `${r.value.slice(0, 6)}••••${r.value.slice(-4)}` : '';
    } else {
      out[r.key] = r.value;
    }
  }
  return out;
}

export function hydrateProject(row) {
  if (!row) return null;
  return {
    ...row,
    acceptance_criteria: safeJsonParse(row.acceptance_criteria, []),
    goal_reached: Boolean(row.goal_reached)
  };
}

export function hydrateTask(row) {
  if (!row) return null;
  return {
    ...row,
    acceptance_criteria: safeJsonParse(row.acceptance_criteria, []),
    required_skills: safeJsonParse(row.required_skills, []),
    depends_on: safeJsonParse(row.depends_on, [])
  };
}

export function hydrateAgent(row) {
  if (!row) return null;
  return {
    ...row,
    skills: safeJsonParse(row.skills, [])
  };
}

export function hydrateMessage(row) {
  if (!row) return null;
  return {
    ...row,
    metadata: safeJsonParse(row.metadata, {})
  };
}

export function hydrateAudit(row) {
  if (!row) return null;
  return {
    ...row,
    goal_reached: Boolean(row.goal_reached),
    findings: safeJsonParse(row.findings, []),
    criteria_status: safeJsonParse(row.criteria_status, [])
  };
}

export function listProjects() {
  return db.prepare('SELECT * FROM projects ORDER BY updated_at DESC').all().map(hydrateProject);
}

export function getProject(id) {
  return hydrateProject(db.prepare('SELECT * FROM projects WHERE id = ?').get(id));
}

export function listTasks(projectId) {
  return db
    .prepare('SELECT * FROM tasks WHERE project_id = ? ORDER BY rowid ASC')
    .all(projectId)
    .map(hydrateTask);
}

export function getTask(taskId) {
  return hydrateTask(db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId));
}

export function listAgents() {
  return db
    .prepare(
      `SELECT * FROM agents ORDER BY CASE WHEN status = 'offline' THEN 1 ELSE 0 END, connected_at DESC`
    )
    .all()
    .map(hydrateAgent);
}

export function getAgent(agentId) {
  return hydrateAgent(db.prepare('SELECT * FROM agents WHERE id = ?').get(agentId));
}

export function addActivity({
  projectId = null,
  taskId = null,
  agentId = null,
  agentName = 'System',
  kind = 'step',
  phase = 'Execution',
  summary,
  method = '',
  details = '',
  progress = null
}) {
  const item = {
    id: uid('act'),
    project_id: projectId,
    task_id: taskId,
    agent_id: agentId,
    agent_name: agentName,
    kind,
    phase,
    summary,
    method,
    details,
    progress,
    created_at: nowIso()
  };
  db.prepare(
    `INSERT INTO activities (id, project_id, task_id, agent_id, agent_name, kind, phase, summary, method, details, progress, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    item.id,
    item.project_id,
    item.task_id,
    item.agent_id,
    item.agent_name,
    item.kind,
    item.phase,
    item.summary,
    item.method,
    item.details,
    item.progress,
    item.created_at
  );
  return item;
}

export function listActivities({ projectId = null, agentId = null, taskId = null, limit = 150 } = {}) {
  const clauses = [];
  const params = [];
  if (projectId) {
    clauses.push('project_id = ?');
    params.push(projectId);
  }
  if (agentId) {
    clauses.push('agent_id = ?');
    params.push(agentId);
  }
  if (taskId) {
    clauses.push('task_id = ?');
    params.push(taskId);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  params.push(limit);
  return db
    .prepare(`SELECT * FROM activities ${where} ORDER BY created_at DESC LIMIT ?`)
    .all(...params)
    .reverse();
}

export function addMessage({
  projectId = null,
  taskId = null,
  fromId,
  fromName,
  fromType = 'agent',
  toId = 'all',
  toName = 'All Agents',
  kind = 'direct',
  content,
  metadata = {}
}) {
  const msg = {
    id: uid('msg'),
    project_id: projectId,
    task_id: taskId,
    from_id: fromId,
    from_name: fromName,
    from_type: fromType,
    to_id: toId,
    to_name: toName,
    kind,
    content,
    metadata,
    created_at: nowIso()
  };
  db.prepare(
    `INSERT INTO messages (id, project_id, task_id, from_id, from_name, from_type, to_id, to_name, kind, content, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    msg.id,
    msg.project_id,
    msg.task_id,
    msg.from_id,
    msg.from_name,
    msg.from_type,
    msg.to_id,
    msg.to_name,
    msg.kind,
    msg.content,
    JSON.stringify(msg.metadata),
    msg.created_at
  );
  return msg;
}

export function listMessages(projectId, limit = 200) {
  if (projectId) {
    return db
      .prepare('SELECT * FROM messages WHERE project_id = ? OR project_id IS NULL ORDER BY created_at DESC LIMIT ?')
      .all(projectId, limit)
      .reverse()
      .map(hydrateMessage);
  }
  return db
    .prepare('SELECT * FROM messages ORDER BY created_at DESC LIMIT ?')
    .all(limit)
    .reverse()
    .map(hydrateMessage);
}

export function addArtifact({
  projectId,
  taskId = null,
  agentId = null,
  agentName = 'System',
  title,
  artifactType = 'note',
  filename = '',
  content
}) {
  const art = {
    id: uid('art'),
    project_id: projectId,
    task_id: taskId,
    agent_id: agentId,
    agent_name: agentName,
    title,
    artifact_type: artifactType,
    filename,
    content,
    created_at: nowIso()
  };
  db.prepare(
    `INSERT INTO artifacts (id, project_id, task_id, agent_id, agent_name, title, artifact_type, filename, content, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    art.id,
    art.project_id,
    art.task_id,
    art.agent_id,
    art.agent_name,
    art.title,
    art.artifact_type,
    art.filename,
    art.content,
    art.created_at
  );
  return art;
}

export function listArtifacts(projectId) {
  return db
    .prepare('SELECT * FROM artifacts WHERE project_id = ? ORDER BY created_at DESC')
    .all(projectId);
}

export function addAudit({
  projectId,
  trigger = 'auto',
  planAdherenceScore,
  goalReached,
  verdict,
  summary,
  findings = [],
  criteriaStatus = []
}) {
  const audit = {
    id: uid('aud'),
    project_id: projectId,
    trigger,
    plan_adherence_score: planAdherenceScore,
    goal_reached: Boolean(goalReached),
    verdict,
    summary,
    findings,
    criteria_status: criteriaStatus,
    created_at: nowIso()
  };
  db.prepare(
    `INSERT INTO audits (id, project_id, trigger, plan_adherence_score, goal_reached, verdict, summary, findings, criteria_status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    audit.id,
    audit.project_id,
    audit.trigger,
    audit.plan_adherence_score,
    audit.goal_reached ? 1 : 0,
    audit.verdict,
    audit.summary,
    JSON.stringify(audit.findings),
    JSON.stringify(audit.criteria_status),
    audit.created_at
  );
  return audit;
}

export function listAudits(projectId, limit = 25) {
  return db
    .prepare('SELECT * FROM audits WHERE project_id = ? ORDER BY created_at DESC LIMIT ?')
    .all(projectId, limit)
    .map(hydrateAudit);
}
