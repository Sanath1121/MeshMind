import React, { useEffect, useState } from 'react';
import { X, Settings, Save } from 'lucide-react';
import { apiFetch } from '../api.js';

export default function SettingsModal({ open, onClose, settings, network, agents = [], onUpdated, onToast }) {
  const [form, setForm] = useState({
    llm_provider: 'builtin',
    llm_api_key: '',
    llm_model: 'gemini-4-hydrogen',
    llm_base_url: 'https://api.openai.com/v1',
    auto_dispatch: 'true',
    auto_review: 'true',
    stall_timeout_sec: '90',
    supervisor_agent_id: '',
    public_hub_url: ''
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (settings && open) {
      setForm({
        llm_provider: settings.llm_provider || 'builtin',
        llm_api_key: '__KEEP__',
        llm_model: settings.llm_model || 'gemini-4-hydrogen',
        llm_base_url: settings.llm_base_url || 'https://api.openai.com/v1',
        auto_dispatch: settings.auto_dispatch || 'true',
        auto_review: settings.auto_review || 'true',
        stall_timeout_sec: settings.stall_timeout_sec || '90',
        supervisor_agent_id: settings.supervisor_agent_id || '',
        public_hub_url: settings.public_hub_url || ''
      });
    }
  }, [settings, open]);

  if (!open) return null;

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const data = await apiFetch('/api/settings', { method: 'PATCH', body: form });
      onUpdated(data.settings, data.network);
      onToast('Orchestrator settings saved');
      onClose();
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg rounded-2xl border border-slate-700/80 bg-[#0e121b] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Settings className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-bold text-white">Orchestrator &amp; AI Planner Settings</h2>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-5 space-y-4">
          <div>
            <label className="text-xs font-medium text-slate-300 block mb-1">
              Planner &amp; Supervisor Intelligence Engine
            </label>
            <select
              value={form.llm_provider}
              onChange={(e) => {
                const next = e.target.value;
                setForm({
                  ...form,
                  llm_provider: next,
                  llm_model: next === 'gemini' ? 'gemini-4-hydrogen' : next === 'openai' ? 'gpt-4.1-mini' : form.llm_model
                });
              }}
              className="w-full px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white focus:border-cyan-500 outline-none"
            >
              <option value="builtin">Built-in Smart Engine (Works offline, zero API key needed)</option>
              <option value="gemini">Google Gemini API (@google/genai — gemini-4-hydrogen / gemini-4-neon)</option>
              <option value="openai">OpenAI-Compatible / Local Ollama</option>
            </select>
          </div>

          {form.llm_provider !== 'builtin' && (
            <>
              <div>
                <label className="text-xs font-medium text-slate-300 block mb-1">
                  API Key {settings?.has_api_key && <span className="text-emerald-400 font-mono">({settings.llm_api_key_masked} saved)</span>}
                </label>
                <input
                  type="password"
                  value={form.llm_api_key === '__KEEP__' ? '' : form.llm_api_key}
                  onChange={(e) => setForm({ ...form, llm_api_key: e.target.value })}
                  placeholder={settings?.has_api_key ? 'Leave blank to keep existing key' : 'Paste API key (optional for local Ollama)'}
                  className="w-full px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white focus:border-cyan-500 outline-none"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-medium text-slate-300 block mb-1">Model Name</label>
                  <input
                    value={form.llm_model}
                    onChange={(e) => setForm({ ...form, llm_model: e.target.value })}
                    placeholder="gemini-4-hydrogen"
                    className="w-full px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs font-mono text-white focus:border-cyan-500 outline-none"
                  />
                </div>
                {form.llm_provider === 'openai' && (
                  <div>
                    <label className="text-xs font-medium text-slate-300 block mb-1">Base URL</label>
                    <input
                      value={form.llm_base_url}
                      onChange={(e) => setForm({ ...form, llm_base_url: e.target.value })}
                      placeholder="http://localhost:11434/v1"
                      className="w-full px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs font-mono text-white focus:border-cyan-500 outline-none"
                    />
                  </div>
                )}
              </div>
            </>
          )}

          <div className="pt-2 border-t border-slate-800 space-y-2.5">
            <div>
              <label className="text-xs font-medium text-slate-300 block mb-1">
                Designated Supervisor Agent
              </label>
              <select
                value={form.supervisor_agent_id}
                onChange={(e) => setForm({ ...form, supervisor_agent_id: e.target.value })}
                className="w-full px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs text-white focus:border-cyan-500 outline-none"
              >
                <option value="">Built-in Hub Supervisor (Default)</option>
                {agents.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name} ({a.device_hostname}) — {a.status}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-slate-500 mt-1">
                Routes all &quot;To: Supervisor&quot; messages and task review requests directly to the chosen agent, and excludes it from automatic worker dispatch.
              </p>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-300 block mb-1">
                Remote / Tailscale Hub URL (Optional Override)
              </label>
              <input
                value={form.public_hub_url}
                onChange={(e) => setForm({ ...form, public_hub_url: e.target.value })}
                placeholder={network?.tailscaleUrl || 'http://100.x.y.z:4800 or http://host.tailnet.ts.net:4800'}
                className="w-full px-3 py-2 rounded-lg bg-[#090b10] border border-slate-700 text-xs font-mono text-emerald-200 focus:border-cyan-500 outline-none"
              />
              <p className="text-[11px] text-slate-500 mt-1">
                Used as the default Hub URL in Connect Devices commands for remote teammates over Tailscale (100.x.y.z) or MagicDNS. Leave blank to auto-detect.
              </p>
            </div>

            <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
              <span>Auto-dispatch ready tasks to matching online device agents</span>
              <input
                type="checkbox"
                checked={form.auto_dispatch === 'true'}
                onChange={(e) => setForm({ ...form, auto_dispatch: e.target.checked ? 'true' : 'false' })}
                className="accent-cyan-500"
              />
            </label>

            <label className="flex items-center justify-between text-xs text-slate-300 cursor-pointer">
              <span>Supervisor auto-reviews task submissions for plan adherence</span>
              <input
                type="checkbox"
                checked={form.auto_review === 'true'}
                onChange={(e) => setForm({ ...form, auto_review: e.target.checked ? 'true' : 'false' })}
                className="accent-cyan-500"
              />
            </label>

            <div className="flex items-center justify-between text-xs text-slate-300">
              <span>Stall detection timeout (seconds)</span>
              <input
                type="number"
                min={15}
                max={3600}
                value={form.stall_timeout_sec}
                onChange={(e) => setForm({ ...form, stall_timeout_sec: e.target.value })}
                className="w-24 px-2.5 py-1 rounded-lg bg-[#090b10] border border-slate-700 text-xs font-mono text-white text-right outline-none"
              />
            </div>
          </div>

          <div className="pt-3 flex items-center justify-end gap-2 border-t border-slate-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Save className="w-3.5 h-3.5" /> {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
