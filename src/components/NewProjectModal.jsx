import React, { useState } from 'react';
import { X, Rocket, Sparkles } from 'lucide-react';
import { apiFetch } from '../api.js';

const PRESETS = [
  {
    label: 'Realtime Team SaaS App',
    name: 'PulseBoard Collaborative Workspace',
    description:
      'Build a real-time collaborative project board web application with role-based auth, live WebSocket task synchronization, REST API, PostgreSQL persistence, and automated end-to-end tests.',
    context: 'Frontend: React + Tailwind. Backend: Node.js + WebSocket + SQLite/Postgres. Must handle concurrent edits cleanly.',
    criteria:
      'Shared architecture & WebSocket event contract documented\nBackend API and persistent database layer handle CRUD + real-time sync\nInteractive frontend workspace renders live multi-user updates cleanly\nEnd-to-end integration and QA sign-off pass with zero critical blockers'
  },
  {
    label: 'AI Support Triage Pipeline',
    name: 'Sentinel AI Ticket Triage Engine',
    description:
      'Build an intelligent multi-channel customer support triage platform with AI intent classification, priority routing, knowledge-base retrieval, live operator dashboard, and accuracy benchmarks.',
    context: 'Structured JSON AI outputs with deterministic fallback when offline; REST ingestion + live web dashboard.',
    criteria:
      'Data pipeline and ticket classification schema defined\nAI triage service routes tickets with schema validation and fallback safety\nOperator review dashboard displays live queue & override controls\nEvaluation harness verifies classification reliability and integration'
  },
  {
    label: 'Multi-Device IoT Telemetry Hub',
    name: 'EdgePulse Device Telemetry Platform',
    description:
      'Build a distributed edge-device monitoring platform that collects live CPU/temperature/network metrics from remote devices, detects anomalies in real time, triggers alerts, and visualizes fleet health.',
    context: 'Lightweight edge collector CLI + central WebSocket aggregator + live web dashboard + Docker deployment configs.',
    criteria:
      'Telemetry protocol & anomaly thresholds specified\nCentral aggregator ingests live multi-device streams reliably\nFleet monitoring dashboard displays live metrics and alerts\nDeployment config and end-to-end verification pass'
  }
];

export default function NewProjectModal({ open, onClose, onCreated, onToast }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [context, setContext] = useState('');
  const [criteriaText, setCriteriaText] = useState('');
  const [autoStart, setAutoStart] = useState(true);
  const [loading, setLoading] = useState(false);

  if (!open) return null;

  function applyPreset(p) {
    setName(p.name);
    setDescription(p.description);
    setContext(p.context);
    setCriteriaText(p.criteria);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!name.trim() || !description.trim()) return;
    setLoading(true);
    try {
      const acceptanceCriteria = criteriaText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const data = await apiFetch('/api/projects', {
        method: 'POST',
        body: { name, description, context, acceptanceCriteria, autoStart }
      });
      onToast(`Project planned into ${data.tasks.length} tasks (${data.engine})`);
      onCreated(data);
      setName('');
      setDescription('');
      setContext('');
      setCriteriaText('');
      onClose();
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-700/80 bg-[#0e121b] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Rocket className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-bold text-white">Create &amp; Decompose New Project</h2>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* Quick Starters */}
          <div>
            <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 mb-2 flex items-center gap-1">
              <Sparkles className="w-3 h-3 text-cyan-400" /> Quick Starter Templates
            </div>
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <button
                  type="button"
                  key={p.label}
                  onClick={() => applyPreset(p)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800/80 hover:bg-slate-700 border border-slate-700 text-xs text-slate-200 transition-colors cursor-pointer"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-300 block mb-1">Project Name *</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Real-Time Inventory & Order Platform"
              required
              className="w-full px-3.5 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-sm text-white focus:border-cyan-500 outline-none"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-slate-300 block mb-1">
              What to Build &amp; Project Goal *
            </label>
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              rows={3}
              required
              placeholder="Describe the product, core features, target users, and what success looks like..."
              className="w-full px-3.5 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white focus:border-cyan-500 outline-none leading-relaxed"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-slate-300 block mb-1">
              Technical Context, Stack &amp; Constraints (Optional)
            </label>
            <textarea
              value={context}
              onChange={(e) => setContext(e.target.value)}
              rows={2}
              placeholder="Tech stack, repo structure, performance/security requirements, device constraints..."
              className="w-full px-3.5 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white focus:border-cyan-500 outline-none"
            />
          </div>

          <div>
            <label className="text-xs font-medium text-slate-300 block mb-1">
              Goal Acceptance Criteria (One per line — leave blank to auto-generate)
            </label>
            <textarea
              value={criteriaText}
              onChange={(e) => setCriteriaText(e.target.value)}
              rows={3}
              placeholder={'API endpoints pass contract validation\nUI supports real-time updates\nEnd-to-end tests pass with zero critical issues'}
              className="w-full px-3.5 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs font-mono text-slate-200 focus:border-cyan-500 outline-none"
            />
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={autoStart}
              onChange={(e) => setAutoStart(e.target.checked)}
              className="accent-cyan-500"
            />
            Immediately dispatch ready tasks to connected device agents after planning
          </label>

          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading || !name.trim() || !description.trim()}
              className="px-5 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              <Rocket className="w-3.5 h-3.5" />
              {loading ? 'Decomposing Plan...' : 'Plan & Launch Project'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
