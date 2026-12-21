import { generateStructuredJSON } from './llm.mjs';

const PLAN_SCHEMA = {
  type: 'object',
  properties: {
    plan_summary: { type: 'string' },
    acceptance_criteria: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          linked_task_codes: { type: 'array', items: { type: 'string' } }
        },
        required: ['text', 'linked_task_codes']
      }
    },
    tasks: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          code: { type: 'string' },
          title: { type: 'string' },
          description: { type: 'string' },
          expected_method: { type: 'string' },
          acceptance_criteria: { type: 'array', items: { type: 'string' } },
          required_skills: { type: 'array', items: { type: 'string' } },
          depends_on_codes: { type: 'array', items: { type: 'string' } },
          priority: { type: 'string', enum: ['critical', 'high', 'medium', 'low'] }
        },
        required: [
          'code',
          'title',
          'description',
          'expected_method',
          'acceptance_criteria',
          'required_skills',
          'depends_on_codes',
          'priority'
        ]
      }
    }
  },
  required: ['plan_summary', 'acceptance_criteria', 'tasks']
};

function detectDomains(text) {
  const lower = text.toLowerCase();
  return {
    frontend: /(ui|web|frontend|dashboard|react|vue|next|mobile|app|page|interface|design|screen|client|site|portal)/.test(lower),
    backend: /(api|backend|server|database|sql|postgres|mongo|auth|endpoint|rest|graphql|sync|websocket|service|node|python|go)/.test(lower),
    ai: /(ai|llm|agent|model|ml|rag|embedding|chat|recommend|vision|nlp|predict|analytics|pipeline|data)/.test(lower),
    infra: /(deploy|docker|k8s|ci|cd|cloud|aws|cli|iot|edge|device|hardware|sync|network|security|monitor)/.test(lower)
  };
}

function buildSmartFallbackPlan({ name, description, context, userCriteria = [] }) {
  const combined = `${name} ${description} ${context}`;
  const domains = detectDomains(combined);
  const shortName = name.trim() || 'Project';
  const ctxNote = context?.trim() ? `Align strictly with provided context: ${context.trim().slice(0, 180)}.` : 'Use clean modular conventions and explicit interface contracts.';

  const tasks = [];

  tasks.push({
    code: 'T1',
    title: `System Architecture & Interface Spec for ${shortName}`,
    description: `Analyze the requirements for "${shortName}" (${description.slice(0, 220)}) and author the canonical system architecture, data models, API/event contracts, and shared directory structure so downstream device agents can work in parallel without merge conflicts.`,
    expected_method: `Break down core user flows, define JSON/API schemas and module boundaries, publish an architecture spec artifact to the shared blackboard, and broadcast contract handoffs to implementation agents. ${ctxNote}`,
    acceptance_criteria: [
      'Architecture blueprint covers all core components and data flows',
      'Explicit module/API interface contracts published as a shared artifact',
      'Edge cases, security constraints, and integration points are documented'
    ],
    required_skills: ['architecture', 'planning', 'general'],
    depends_on_codes: [],
    priority: 'critical'
  });

  const parallelCodes = [];
  let idx = 2;

  if (domains.backend || (!domains.frontend && !domains.ai && !domains.infra)) {
    const code = `T${idx++}`;
    parallelCodes.push(code);
    tasks.push({
      code,
      title: `Core Backend Services, Storage & APIs`,
      description: `Implement the core domain logic, persistent data layer, validation rules, and service endpoints specified in T1 for "${shortName}". Handle authentication, error handling, and real-time state updates cleanly.`,
      expected_method: `Read the T1 interface contract artifact, build modular service handlers and schema migrations, verify endpoints with unit/integration assertions, and share API contract examples with frontend/QA agents.`,
      acceptance_criteria: [
        'All core API routes and business logic match the T1 contract',
        'Persistence layer handles CRUD, validation, and failure recovery',
        'API contract verification summary published for downstream agents'
      ],
      required_skills: ['backend', 'database', 'api'],
      depends_on_codes: ['T1'],
      priority: 'high'
    });
  }

  if (domains.frontend || !domains.infra) {
    const code = `T${idx++}`;
    parallelCodes.push(code);
    tasks.push({
      code,
      title: `Interactive User Interface & Client Workflows`,
      description: `Build the user-facing experience for "${shortName}" based on T1 specifications: primary views, state management, interactive controls, responsive layouts, loading/error states, and real-time updates.`,
      expected_method: `Consume the T1 UX/API specification, assemble reusable UI components and state bindings, coordinate directly with the backend agent on payload shapes, and produce UI verification notes.`,
      acceptance_criteria: [
        'Primary user flows and interactive controls are implemented end-to-end',
        'UI cleanly handles live updates, empty states, and error recovery',
        'Responsive layout and accessibility checks pass across screen sizes'
      ],
      required_skills: ['frontend', 'ui', 'design'],
      depends_on_codes: ['T1'],
      priority: 'high'
    });
  }

  if (domains.ai) {
    const code = `T${idx++}`;
    parallelCodes.push(code);
    tasks.push({
      code,
      title: `Intelligence, Automation & Data Pipeline`,
      description: `Develop the AI/data processing pipeline for "${shortName}", including structured prompts/models, deterministic fallbacks, telemetry scoring, and safe guardrail checks.`,
      expected_method: `Design structured input/output schemas from T1, implement inference/analytics pipeline with timeout & fallback safeguards, run evaluation test cases, and publish benchmark metrics.`,
      acceptance_criteria: [
        'Structured outputs validate cleanly against defined schemas',
        'Graceful fallback handles latency, rate limits, or missing external keys',
        'Sample evaluation suite confirms output quality and determinism'
      ],
      required_skills: ['ai', 'data', 'backend'],
      depends_on_codes: ['T1'],
      priority: 'high'
    });
  }

  if (domains.infra || parallelCodes.length < 2) {
    const code = `T${idx++}`;
    parallelCodes.push(code);
    tasks.push({
      code,
      title: `Runtime Configuration, Packaging & Operations`,
      description: `Configure build tooling, environment management, cross-device/network readiness, logging, and deployment runbooks for "${shortName}".`,
      expected_method: `Review T1 operational requirements, author configuration templates, health-check hooks, and startup scripts, and verify clean repeatable startup.`,
      acceptance_criteria: [
        'Reproducible build and startup workflow documented and verified',
        'Health checks, structured logs, and environment defaults are configured',
        'Security and network binding defaults are safe and explicit'
      ],
      required_skills: ['devops', 'systems', 'backend'],
      depends_on_codes: ['T1'],
      priority: 'medium'
    });
  }

  const integrationCode = `T${idx++}`;
  tasks.push({
    code: integrationCode,
    title: `Cross-Module Integration & End-to-End Wiring`,
    description: `Wire together all outputs produced in ${parallelCodes.join(', ')} for "${shortName}", resolve contract discrepancies through peer agent communication, and validate unified end-to-end behavior.`,
    expected_method: `Collect all upstream artifacts from ${parallelCodes.join(', ')}, verify payload and type compatibility across boundaries, resolve any mismatches with owning agents, and publish an integration report.`,
    acceptance_criteria: [
      `All deliverables from ${parallelCodes.join(', ')} integrate cleanly with zero contract mismatches`,
      'End-to-end user journey works continuously across all modules',
      'Integration manifest and known-issues log published'
    ],
    required_skills: ['fullstack', 'backend', 'frontend'],
    depends_on_codes: parallelCodes,
    priority: 'critical'
  });

  const qaCode = `T${idx++}`;
  tasks.push({
    code: qaCode,
    title: `Verification, Quality Audit & Goal Sign-off`,
    description: `Execute comprehensive QA verification against every project acceptance criterion for "${shortName}", check edge cases, performance, and reliability, and compile final goal readiness evidence.`,
    expected_method: `Audit integrated output from ${integrationCode} against the original project brief and acceptance checklist, execute edge-case & regression validations, and submit a Goal Readiness Certificate artifact.`,
    acceptance_criteria: [
      'Every project-level acceptance criterion has concrete pass evidence',
      'No critical defects, regressions, or unresolved blockers remain',
      'Final release & goal verification report submitted to Supervisor'
    ],
    required_skills: ['testing', 'qa', 'security'],
    depends_on_codes: [integrationCode],
    priority: 'critical'
  });

  const criteria =
    userCriteria.length > 0
      ? userCriteria.map((text, i) => ({
          id: `crit_${i + 1}`,
          text,
          status: 'pending',
          evidence: '',
          linked_task_codes: i === 0 ? ['T1', parallelCodes[0]] : i === userCriteria.length - 1 ? [integrationCode, qaCode] : [parallelCodes[i % parallelCodes.length], qaCode]
        }))
      : [
          {
            id: 'crit_1',
            text: `Clear system architecture and interface contracts established for ${shortName}`,
            status: 'pending',
            evidence: '',
            linked_task_codes: ['T1']
          },
          {
            id: 'crit_2',
            text: `Core functional components (${parallelCodes.join(', ')}) implemented and peer-coordinated`,
            status: 'pending',
            evidence: '',
            linked_task_codes: parallelCodes
          },
          {
            id: 'crit_3',
            text: `All modules integrated end-to-end with verified cross-component contracts`,
            status: 'pending',
            evidence: '',
            linked_task_codes: [integrationCode]
          },
          {
            id: 'crit_4',
            text: `Quality audit confirms goal readiness with zero unresolved critical blockers`,
            status: 'pending',
            evidence: '',
            linked_task_codes: [qaCode]
          }
        ];

  return {
    engine: 'builtin-smart-planner',
    plan_summary: `Decomposed "${shortName}" into a ${tasks.length}-task dependency DAG across 4 execution waves: Architecture (T1) -> Parallel Build (${parallelCodes.join(', ')}) -> Integration (${integrationCode}) -> QA Goal Sign-off (${qaCode}).`,
    acceptance_criteria: criteria,
    tasks
  };
}

export async function planProject({ name, description, context = '', acceptanceCriteria = [] }) {
  const cleanCriteria = acceptanceCriteria
    .map((c) => (typeof c === 'string' ? c.trim() : c?.text?.trim()))
    .filter(Boolean);

  const systemInstruction = `You are the Principal Technical Architect and Multi-Agent Orchestration Planner inside MeshMind.
Given a software/engineering project brief, decompose it into 5 to 7 well-scoped, concrete tasks arranged as a valid Directed Acyclic Graph (DAG) with task codes T1, T2, ... so multiple autonomous agents running on separate devices can collaborate in parallel and hand off artifacts cleanly.
Rules:
- T1 should have empty depends_on_codes and produce the shared architecture/contract spec.
- Middle tasks should run in parallel whenever possible and declare clear required_skills from: architecture, planning, backend, database, api, frontend, ui, ai, data, devops, systems, fullstack, testing, qa, security, general.
- Include an explicit integration task and a final QA/goal-verification task.
- Each task must have a concrete expected_method explaining HOW the agent should execute and verify it.
- Map each project acceptance criterion to the exact task codes (linked_task_codes) that prove it.`;

  const prompt = `Project Name: ${name}
Project Goal & Description:
${description}

Technical Context / Constraints:
${context || 'None specified'}

User-Provided Acceptance Criteria:
${cleanCriteria.length ? cleanCriteria.map((c, i) => `${i + 1}. ${c}`).join('\n') : 'Generate 4-5 measurable acceptance criteria covering architecture, core implementation, integration, and verification.'}`;

  const aiPlan = await generateStructuredJSON({
    systemInstruction,
    prompt,
    schema: PLAN_SCHEMA
  });

  if (aiPlan && Array.isArray(aiPlan.tasks) && aiPlan.tasks.length >= 2) {
    const validCodes = new Set(aiPlan.tasks.map((t) => t.code));
    const normalizedTasks = aiPlan.tasks.map((t, i) => ({
      code: t.code || `T${i + 1}`,
      title: t.title,
      description: t.description,
      expected_method: t.expected_method || 'Execute according to project spec and publish deliverable artifact.',
      acceptance_criteria: Array.isArray(t.acceptance_criteria) ? t.acceptance_criteria : [],
      required_skills: Array.isArray(t.required_skills) && t.required_skills.length ? t.required_skills : ['general'],
      depends_on_codes: (Array.isArray(t.depends_on_codes) ? t.depends_on_codes : []).filter(
        (c) => validCodes.has(c) && c !== t.code
      ),
      priority: ['critical', 'high', 'medium', 'low'].includes(t.priority) ? t.priority : 'medium'
    }));

    const criteria = (Array.isArray(aiPlan.acceptance_criteria) && aiPlan.acceptance_criteria.length
      ? aiPlan.acceptance_criteria
      : cleanCriteria.map((text) => ({ text, linked_task_codes: [normalizedTasks[normalizedTasks.length - 1].code] }))
    ).map((c, i) => ({
      id: `crit_${i + 1}`,
      text: c.text,
      status: 'pending',
      evidence: '',
      linked_task_codes: (c.linked_task_codes || []).filter((code) => validCodes.has(code))
    }));

    return {
      engine: 'ai-planner',
      plan_summary: aiPlan.plan_summary || `AI-generated ${normalizedTasks.length}-task execution DAG for ${name}.`,
      acceptance_criteria: criteria,
      tasks: normalizedTasks
    };
  }

  return buildSmartFallbackPlan({ name, description, context, userCriteria: cleanCriteria });
}
