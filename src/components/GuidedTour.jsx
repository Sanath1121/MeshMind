import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, Compass, X } from 'lucide-react';

export const TOUR_STORAGE_KEY = 'meshmind_tour_v1_seen';

export const TOUR_STEPS = [
  {
    id: 'projects',
    selector: '[data-tour="projects"]',
    tab: 'overview',
    badge: 'Projects',
    title: 'Create & Switch Projects',
    description:
      'Click "+ New" to describe what you want to build (or pick a starter template). MeshMind automatically breaks it into a wave-ordered Task DAG and dispatches tasks to connected laptops.',
    tip: 'Click any project below to switch views, or hover to delete old runs.'
  },
  {
    id: 'overview',
    selector: '[data-tour="nav-overview"]',
    tab: 'overview',
    badge: 'Mission Control',
    title: 'Live Status, Plan Adherence & Goal Verdict',
    description:
      'Your bird’s-eye command center: watch Goal Progress %, Plan Adherence %, every teammate’s live "What is happening" and "How it is being done" cards, and the Goal Verification Checklist.',
    tip: 'Use "Verify Plan & Goal" anytime to run an instant Supervisor audit.'
  },
  {
    id: 'plan',
    selector: '[data-tour="nav-plan"]',
    tab: 'plan',
    badge: 'Task Plan & DAG',
    title: 'Dependency Graph, Reassign & Review Gate',
    description:
      'Inspect how tasks unlock in parallel waves. Click any task box to view its requirements and artifacts, reassign it to another laptop, or manually Approve / Request Revision.',
    tip: 'You can also click "+ Add Task" here to insert custom tasks mid-project.'
  },
  {
    id: 'agents',
    selector: '[data-tour="nav-agents"]',
    tab: 'agents',
    badge: 'Agent Fleet & Trace',
    title: 'See Connected Teammates & Live Traces',
    description:
      'Every connected laptop, CLI worker, or Browser Agent shows up here with its OS, IP, skills, CPU/RAM, and purple SUPERVISOR badge. Click an agent to inspect its step-by-step trace or send a direct instruction.',
    tip: 'Offline agents can be removed here to keep your team roster clean.'
  },
  {
    id: 'comms',
    selector: '[data-tour="nav-comms"]',
    tab: 'comms',
    badge: 'Inter-Agent Comms',
    title: 'Where All Agent Replies & Directives Appear',
    description:
      'Every reply from remote AI agents, automatic dependency handoffs, and Supervisor reviews streams here live. Use the bottom bar to message a specific agent (e.g. pause/resume) or broadcast to everyone.',
    tip: 'Use the filter pills (Agent-to-Agent, Handoffs, Reviews, Alerts) to focus quickly.'
  },
  {
    id: 'connect',
    selector: '[data-tour="nav-connect"]',
    tab: 'connect',
    badge: 'Connect Devices',
    title: 'Tailscale Virtual LAN & 1-Click AI Agent Prompts',
    description:
      'Switch between Tailscale (Remote 100.x.y.z), Same Wi-Fi / LAN, or Custom URL. Copy ready-made prompts for Claude/Antigravity/Cursor (Developer or Supervisor), zero-dependency CLI commands, or open a Browser Agent tab.',
    tip: 'AI agents can also read /api/agent-guide (or /llms.txt) to onboard themselves!'
  },
  {
    id: 'settings',
    selector: '[data-tour="settings"]',
    tab: 'connect',
    badge: 'Settings',
    title: 'Designated Supervisor & AI Engine Controls',
    description:
      'Open the gear icon to pick a connected agent as your Designated Supervisor (routing all "To: Supervisor" messages and task reviews to it), configure Gemini / OpenAI / Ollama, or save your default Tailscale Hub URL.',
    tip: 'You can replay this tour anytime using the "?" button next to Settings.'
  }
];

export default function GuidedTour({ open, onClose, onNavigate }) {
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState(null);

  const step = TOUR_STEPS[stepIndex] || TOUR_STEPS[0];

  useEffect(() => {
    if (!open) return;
    setStepIndex(0);
  }, [open]);

  useEffect(() => {
    if (!open || !step) return;
    if (step.tab && onNavigate) {
      onNavigate(step.tab);
    }

    function measure() {
      const el = document.querySelector(step.selector);
      if (el) {
        const r = el.getBoundingClientRect();
        setTargetRect({
          top: r.top,
          left: r.left,
          width: r.width,
          height: r.height,
          right: r.right,
          bottom: r.bottom
        });
      } else {
        setTargetRect(null);
      }
    }

    const timer = setTimeout(measure, 60);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, stepIndex, step, onNavigate]);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(e) {
      if (e.key === 'Escape') {
        handleFinish();
      } else if (e.key === 'ArrowRight') {
        if (stepIndex < TOUR_STEPS.length - 1) setStepIndex((i) => i + 1);
        else handleFinish();
      } else if (e.key === 'ArrowLeft') {
        if (stepIndex > 0) setStepIndex((i) => i - 1);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  if (!open) return null;

  function handleFinish() {
    try {
      localStorage.setItem(TOUR_STORAGE_KEY, 'true');
    } catch {
      // ignore storage errors
    }
    onClose();
  }

  // Position floating card cleanly to the right of the sidebar target, clamped inside viewport
  const cardWidth = 370;
  const cardHeightEstimate = 250;
  let cardStyle = {
    top: '50%',
    left: '50%',
    transform: 'translate(-50%, -50%)'
  };

  if (targetRect && typeof window !== 'undefined' && window.innerWidth >= 680) {
    const preferredLeft = targetRect.right + 18;
    const maxLeft = window.innerWidth - cardWidth - 16;
    const left = Math.max(16, Math.min(preferredLeft, maxLeft));
    const preferredTop = targetRect.top - 12;
    const maxTop = window.innerHeight - cardHeightEstimate - 16;
    const top = Math.max(16, Math.min(preferredTop, maxTop));
    cardStyle = { top: `${top}px`, left: `${left}px` };
  }

  const isLast = stepIndex === TOUR_STEPS.length - 1;

  return (
    <div className="fixed inset-0 z-50 pointer-events-auto" role="dialog" aria-modal="true" aria-label="MeshMind Interactive Tour">
      {/* Backdrop */}
      <div className="fixed inset-0 bg-black/55 backdrop-blur-[1px]" onClick={handleFinish} />

      {/* Spotlight highlight around target element */}
      {targetRect && (
        <div
          className="fixed rounded-xl border-2 border-cyan-400 shadow-[0_0_0_4px_rgba(34,211,238,0.18),0_0_28px_rgba(34,211,238,0.35)] pointer-events-none transition-all duration-200"
          style={{
            top: `${Math.max(4, targetRect.top - 4)}px`,
            left: `${Math.max(4, targetRect.left - 4)}px`,
            width: `${targetRect.width + 8}px`,
            height: `${targetRect.height + 8}px`
          }}
        />
      )}

      {/* Floating Tour Card */}
      <div
        className="fixed w-[370px] max-w-[calc(100vw-2rem)] rounded-2xl border border-cyan-500/40 bg-[#0e131e] shadow-2xl shadow-black/70 overflow-hidden transition-all duration-200"
        style={cardStyle}
      >
        <div className="px-4 py-3 border-b border-slate-800/90 flex items-center justify-between bg-gradient-to-r from-cyan-500/10 to-indigo-500/10">
          <div className="flex items-center gap-2">
            <Compass className="w-4 h-4 text-cyan-400" />
            <span className="text-[11px] font-mono uppercase tracking-wider text-cyan-300 font-semibold">
              {step.badge} · Step {stepIndex + 1} / {TOUR_STEPS.length}
            </span>
          </div>
          <button
            type="button"
            onClick={handleFinish}
            title="Skip tour (Esc)"
            className="p-1 rounded text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-2.5">
          <h3 className="text-sm font-bold text-white">{step.title}</h3>
          <p className="text-xs text-slate-300 leading-relaxed">{step.description}</p>
          {step.tip && (
            <div className="rounded-lg bg-[#090c13] border border-slate-800 px-3 py-2 text-[11px] text-cyan-200/90">
              <strong className="text-cyan-400">Tip:</strong> {step.tip}
            </div>
          )}
        </div>

        <div className="px-4 py-3 border-t border-slate-800/90 bg-[#0a0d14] flex items-center justify-between gap-2">
          {/* Step Dots */}
          <div className="flex items-center gap-1.5">
            {TOUR_STEPS.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                aria-label={`Go to step ${idx + 1}: ${s.title}`}
                onClick={() => setStepIndex(idx)}
                className={`h-1.5 rounded-full transition-all cursor-pointer ${
                  idx === stepIndex ? 'w-5 bg-cyan-400' : idx < stepIndex ? 'w-2 bg-emerald-400/70' : 'w-1.5 bg-slate-700'
                }`}
              />
            ))}
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={handleFinish}
              className="px-2.5 py-1.5 rounded-lg text-[11px] text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              Skip
            </button>
            {stepIndex > 0 && (
              <button
                type="button"
                onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> Back
              </button>
            )}
            <button
              type="button"
              onClick={() => (isLast ? handleFinish() : setStepIndex((i) => i + 1))}
              className="px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              {isLast ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5" /> Finish
                </>
              ) : (
                <>
                  Next <ArrowRight className="w-3.5 h-3.5" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
