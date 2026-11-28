// wizard/model.js: templates and the draft → scenario builder for the setup wizard. Pure, no DOM.
// A draft only needs a company name and a decision question; everything else has a sensible default,
// so a board can reach a playable game in minutes and refine later.
//
// The game always has exactly six agents (one per category). The wizard fills each slot from a template: objective,
// what it cares about (weighted meters), what it can see, and its levers. Effects in templates are written in "steps"
// against meter ROLES; one step = STEP_PCT of the meter's range, signed so that +1 is good for the company.

import { CATEGORIES, AGENT_IDS, categoryOf } from '../core/agents.js';

export const STEP_PCT = 0.05;
export const LEVER_LIMIT_FACTOR = 2.5; // a lever may move a meter up to 2.5× its default effect
export const LEVER_SCALE = 0.5;        // template levers are half a step: six agents act every round, so each hit is small

export const METER_TEMPLATES = [
  { key: 'revenue_growth', name: 'Revenue growth', icon: 'trend', role: 'growth', unit: '%', start: 8, min: -10, max: 30, red: 2, amber: 5, good: 15, higherIsBetter: true, explanation: 'Year-on-year revenue growth.' },
  { key: 'margin', name: 'Gross margin', icon: 'percent', role: 'finance', unit: '%', start: 30, min: 10, max: 50, red: 22, amber: 26, good: 36, higherIsBetter: true, explanation: 'Gross margin on sales.' },
  { key: 'retention', name: 'Customer retention', icon: 'heart', role: 'customer', unit: '%', start: 90, min: 60, max: 100, red: 80, amber: 85, good: 95, higherIsBetter: true, explanation: 'Share of customers who stay.' },
  { key: 'market_share', name: 'Market share', icon: 'target', role: 'market', unit: '%', start: 12, min: 0, max: 40, red: 8, amber: 10, good: 18, higherIsBetter: true, explanation: 'Share of the target market.' },
  { key: 'cash', name: 'Cash runway', icon: 'wallet', role: 'cash', unit: 'months', start: 18, min: 0, max: 36, red: 9, amber: 12, good: 24, higherIsBetter: true, explanation: 'Months of cash at current burn.' },
  { key: 'morale', name: 'Team morale', icon: 'people', role: 'people', unit: '/100', start: 60, min: 0, max: 100, red: 40, amber: 50, good: 75, higherIsBetter: true, explanation: 'How the team feels about the plan.' },
  { key: 'capacity', name: 'Delivery capacity', icon: 'gear', role: 'operations', unit: '%', start: 85, min: 40, max: 110, red: 70, amber: 80, good: 100, higherIsBetter: true, explanation: 'Capacity to deliver vs demand.' },
  { key: 'satisfaction', name: 'Customer satisfaction', icon: 'star', role: 'customer', unit: 'NPS', start: 30, min: -50, max: 80, red: 10, amber: 20, good: 50, higherIsBetter: true, explanation: 'Net promoter score.' },
];
export const DEFAULT_METERS = ['revenue_growth', 'margin', 'retention', 'market_share', 'morale', 'capacity'];

// ------------------------------------------------------------------ the six agent templates
// cares: weighted meter ROLES (resolved to your meters when the scenario is built); wants 'down' = happier when it falls.
// levers: kind (fixed vocabulary, see core/agents.js), name, summary, fx = role steps (negative = bad for the company).
export const AGENT_TEMPLATES = {
  competitors: {
    name: 'Main competitors', objective: 'Win share and protect their own margin.', notes: 'Knows your prices and your key accounts from the market.',
    cares: [{ role: 'market', weight: 0.5, wants: 'down' }, { role: 'customer', weight: 0.3, wants: 'down' }, { role: 'growth', weight: 0.2, wants: 'down' }],
    levers: [
      { kind: 'undercut', name: 'Match or undercut your price', summary: 'Quote below you where you are expensive.', fx: { market: -1, finance: -0.5 } },
      { kind: 'leadtime', name: 'Shorten lead times', summary: 'Win on delivery speed.', fx: { market: -1, customer: -0.5 } },
      { kind: 'poach', name: 'Poach key accounts', summary: 'Go after your best customers.', fx: { customer: -1.5, market: -0.5 } },
      { kind: 'copy', name: 'Copy your move', summary: 'Do the same, cheaper.', fx: { growth: -1 } },
    ],
  },
  legislation: {
    name: 'Regulators and trade policy', objective: 'Protect local industry and the public interest.', notes: 'Sees draft rules and trade talks before they are public.',
    cares: [{ role: 'market', weight: 0.4, wants: 'down' }, { role: 'growth', weight: 0.3, wants: 'down' }, { role: 'finance', weight: 0.3, wants: 'down' }],
    levers: [
      { kind: 'tariff', name: 'Change tariffs', summary: 'Raise or keep a duty on your goods.', fx: { finance: -1 } },
      { kind: 'local_content', name: 'Tighten local-content rules', summary: 'Require local production or sourcing.', fx: { growth: -1, cash: -0.5 } },
      { kind: 'approvals', name: 'Slow the approvals', summary: 'Take longer over licences and permits.', fx: { growth: -1 } },
      { kind: 'investigation', name: 'Open an investigation', summary: 'Scrutinise prices or practices.', fx: { finance: -0.5, market: -0.5 } },
      { kind: 'delay', name: 'Delay the decision', summary: 'Not this quarter.', fx: { growth: -0.5 } },
    ],
  },
  customers: {
    name: 'Key customers', objective: 'Lowest total cost and supply security.', notes: 'Knows rival quotes and when their contracts renew.',
    cares: [{ role: 'finance', weight: 0.4, wants: 'down' }, { role: 'operations', weight: 0.35, wants: 'up' }, { role: 'customer', weight: 0.25, wants: 'up' }],
    levers: [
      { kind: 'price_protection', name: 'Ask for price protection', summary: 'Ask in writing for the price they ordered at.', fx: { customer: -0.5, finance: -0.3 } },
      { kind: 'discount_demand', name: 'Demand a discount', summary: 'Show a rival quote and ask for less.', fx: { finance: -1 } },
      { kind: 'switch', name: 'Switch supplier', summary: 'Take the business elsewhere.', fx: { customer: -2, market: -0.5 } },
      { kind: 'follow_leader', name: "Follow a large customer's lead", summary: 'Do what the biggest account does.', fx: { customer: -1.5 } },
      { kind: 'delay_orders', name: 'Delay orders', summary: 'Wait until price or delivery is clear.', fx: { growth: -1 } },
    ],
  },
  employees: {
    name: 'Employees', objective: 'Job security, fair pay and a manageable workload.', notes: 'Knows the workload, who has other offers, and the rumours.',
    cares: [{ role: 'people', weight: 0.5, wants: 'up' }, { role: 'operations', weight: 0.3, wants: 'up' }, { role: 'cash', weight: 0.2, wants: 'up' }],
    levers: [
      { kind: 'resign', name: 'Key people resign', summary: 'Take their skills elsewhere.', fx: { people: -1.5, operations: -1 } },
      { kind: 'move_teams', name: 'Move to other teams', summary: 'Leave the stretched team.', fx: { operations: -1 } },
      { kind: 'slow_down', name: 'Slow down', summary: 'Refuse overtime and extra load.', fx: { operations: -1, growth: -0.5 } },
      { kind: 'rumours', name: 'Leak rumours', summary: 'Say what they fear to the press and each other.', fx: { people: -1 } },
      { kind: 'refuse_relocation', name: 'Refuse relocation', summary: 'Say no to moving for the plan.', fx: { growth: -0.5, operations: -0.5 } },
    ],
  },
  sales: {
    name: 'Sales teams', objective: 'Maximise their own bonus under the current incentive plan.', notes: 'Knows exactly what the incentive plan pays for.',
    cares: [{ role: 'growth', weight: 0.5, wants: 'up' }, { role: 'people', weight: 0.3, wants: 'up' }, { role: 'market', weight: 0.2, wants: 'up' }],
    levers: [
      { kind: 'discount', name: 'Discount to hit volume', summary: 'Give price away to close deals.', fx: { finance: -1.5, growth: 1 } },
      { kind: 'chase_market', name: 'Chase the market that pays best', summary: 'Spend time where the plan pays.', fx: { growth: -0.5, people: -1 } },
      { kind: 'ignore_market', name: 'Ignore the market that does not pay', summary: 'Leave flat-quota work alone.', fx: { growth: -1 } },
      { kind: 'sandbag', name: 'Sandbag the forecast', summary: 'Keep the forecast low to protect the bonus.', fx: { growth: -0.5 } },
    ],
  },
  operations: {
    name: 'Operations', objective: 'Protect plant capacity, service quality and delivery promises.', notes: 'Knows real capacity, backlog and service coverage.',
    cares: [{ role: 'operations', weight: 0.5, wants: 'up' }, { role: 'customer', weight: 0.3, wants: 'up' }, { role: 'cash', weight: 0.2, wants: 'up' }],
    levers: [
      { kind: 'reallocate', name: 'Re-allocate hours and engineers', summary: 'Move people to where the orders are.', fx: { operations: 1, customer: -0.5 } },
      { kind: 'refuse_load', name: 'Refuse new load', summary: 'Say no to volume that cannot be built.', fx: { growth: -1 } },
      { kind: 'delay_shipments', name: 'Delay shipments', summary: 'Let the last orders ship late.', fx: { customer: -1, market: -0.5 } },
      { kind: 'cut_service', name: 'Cut service coverage', summary: 'Free people for the most urgent work.', fx: { customer: -1.5, cash: 0.5 } },
    ],
  },
};

// ------------------------------------------------------------------ later decisions (cards offered after round 1)
// "answers" = the agent whose action makes this card urgent (it moves up the menu when that agent just hurt you).
export const MOVE_TEMPLATES = [
  { key: 'price_down', category: 'pricing', icon: 'tag', name: 'Cut prices 5%', cost: 'Margin', summary: 'Win share back with price.', answers: 'competitors', fx: { finance: -1, market: 1, customer: 0.5 } },
  { key: 'marketing', category: 'growth', icon: 'megaphone', name: 'Marketing push', cost: 'Marketing budget', summary: 'Campaign to defend share.', answers: 'competitors', fx: { cash: -1, growth: 0.5 }, later: { growth: 1 } },
  { key: 'lobby', category: 'partner', icon: 'scale', name: 'Engage the regulator', cost: 'Management time', summary: 'Work with officials on the rules.', answers: 'legislation', fx: { cash: -0.5, growth: 0.5 }, later: { growth: 0.5 } },
  { key: 'partner_deal', category: 'partner', icon: 'handshake', name: 'Local partner on better terms', cost: 'Margin', summary: 'Pay a local partner to carry the rules.', answers: 'legislation', fx: { growth: 0.5, finance: -0.5 } },
  { key: 'service', category: 'service', icon: 'heart', name: 'Customer-success programme', cost: 'Service staff', summary: 'Look after existing customers.', answers: 'customers', fx: { customer: 1, cash: -0.5 } },
  { key: 'retention_offer', category: 'service', icon: 'shield', name: 'Retention discounts', cost: 'Margin', summary: 'Discounts for customers at risk.', answers: 'customers', fx: { customer: 1.5, finance: -0.5 } },
  { key: 'training', category: 'people', icon: 'people', name: 'Train and retain key staff', cost: 'Training budget', summary: 'Keep the people the move depends on.', answers: 'employees', fx: { people: 1, cash: -0.5 } },
  { key: 'reassure', category: 'people', icon: 'flag', name: 'Reassure the team', cost: 'Management time', summary: 'Say what happens to jobs and pay.', answers: 'employees', fx: { people: 1 } },
  { key: 'incentives', category: 'people', icon: 'pen', name: 'Align incentives with the move', cost: 'Plan redesign', summary: 'Pay people for the chosen strategy.', answers: 'sales', once: true, fx: { people: 1.5 } },
  { key: 'hire_sales', category: 'growth', icon: 'people', name: 'Hire salespeople', cost: 'Salaries', summary: 'More sellers for the new push.', answers: 'sales', fx: { cash: -1 }, later: { growth: 1 } },
  { key: 'price_up', category: 'pricing', icon: 'tag', name: 'Raise prices 5%', cost: 'Customer goodwill', summary: 'Recover margin through price.', answers: 'sales', fx: { finance: 1, customer: -1, market: -0.5 } },
  { key: 'ops_invest', category: 'operations', icon: 'gear', name: 'Invest in capacity', cost: 'Capex', summary: 'More people or equipment to deliver.', answers: 'operations', fx: { operations: 1.5, cash: -1 } },
  { key: 'cost_cut', category: 'cost', icon: 'lock', name: 'Cut costs 5%', cost: 'Team strain', summary: 'Savings to fund the move.', answers: 'operations', fx: { cash: 1.5, people: -1, operations: -0.5 } },
];
export const DEFAULT_MOVES = ['price_down', 'marketing', 'lobby', 'service', 'retention_offer', 'training', 'incentives', 'ops_invest'];
const PUSHBACK = { pricing: ['competitors', 'customers'], growth: ['competitors', 'operations'], service: ['sales'], operations: ['employees'], people: ['sales'], partner: ['legislation'], cost: ['employees', 'customers'], other: [], decision: [] };

export const ALT_PROFILES = {
  full: { label: 'Go ahead in full', fx: { growth: 1, cash: -2, operations: -1, people: -0.5 }, later: { growth: 1.5, market: 0.5 } },
  half: { label: 'Smaller version', fx: { growth: 0.5, cash: -1, operations: -0.5 }, later: { growth: 0.75 } },
  wait: { label: 'Wait / status quo', fx: { growth: -0.5, customer: 0.5, people: 0.5 }, later: {} },
  custom: { label: 'Custom (no default effects)', fx: {}, later: {} },
};

export const EVENT_TEMPLATES = [
  { key: 'supply_shock', name: 'Supply shock', turn: 2, summary: 'Input costs jump and deliveries slip.', fx: { finance: -1, operations: -1 } },
  { key: 'demand_surge', name: 'Demand surge', turn: 'random', summary: 'Demand jumps faster than you can deliver.', fx: { growth: 1, operations: -1 } },
  { key: 'new_regulation', name: 'New regulation', turn: 2, summary: 'A rule change adds compliance work.', fx: { operations: -0.5, cash: -0.5 } },
  { key: 'key_customer_loss', name: 'A key customer leaves', turn: 'random', summary: 'A big account moves to a competitor.', fx: { customer: -1.5, growth: -0.5 } },
];
export const DEFAULT_EVENTS = ['supply_shock'];

const ROLE_FALLBACK = { growth: ['growth', 'market'], market: ['market', 'growth', 'customer'], customer: ['customer', 'market'], finance: ['finance', 'cash'], cash: ['cash', 'finance'], people: ['people'], operations: ['operations'] };

const clone = (x) => JSON.parse(JSON.stringify(x));
export const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || 'x';

function draftAgent(cat) {
  const t = AGENT_TEMPLATES[cat.id];
  return {
    id: cat.id, category: cat.id, name: t.name, objective: t.objective, notes: t.notes, factIds: '',
    cares: t.cares.map((c) => ({ ...c })),
    levers: t.levers.map((l) => ({ ...clone(l), id: l.kind, on: true })),
  };
}

export function newDraft() {
  return {
    draftSchema: 2,
    company: { name: '', industry: '', size: '', markets: '', description: '' },
    decision: {
      question: '', move: '', horizon: 'Next year', rounds: 3, roundLabels: '',
      alternatives: [
        { name: 'Go ahead', summary: 'Do the move as proposed.', profile: 'full' },
        { name: 'Smaller version', summary: 'A cheaper, slower version.', profile: 'half' },
        { name: 'Wait', summary: 'Keep things as they are for now.', profile: 'wait' },
      ],
    },
    meters: METER_TEMPLATES.map((m) => ({ ...clone(m), id: m.key, on: DEFAULT_METERS.includes(m.key) })),
    agents: CATEGORIES.map(draftAgent),
    moves: MOVE_TEMPLATES.map((m) => ({ ...clone(m), id: m.key, on: DEFAULT_MOVES.includes(m.key) })),
    assumptions: [], // empty = generate one per meter
    events: EVENT_TEMPLATES.map((e) => ({ ...clone(e), id: e.key, on: DEFAULT_EVENTS.includes(e.key) })),
    facts: [],
  };
}

function meterForRole(meters, role) {
  for (const r of ROLE_FALLBACK[role] || [role]) { const m = meters.find((x) => x.role === r); if (m) return m; }
  return null;
}
const roundTo = (v) => Math.round(v * 1000) / 1000;
function roundFor(m, v) { const d = (m.decimals ?? (Number.isInteger(m.start) ? 0 : 1)) + 1; return Math.round(v * 10 ** d) / 10 ** d; }
// role-steps → concrete effects (merged per meter)
export function stepsToEffects(meters, fx, extra = {}) {
  const per = {};
  for (const [role, steps] of Object.entries(fx || {})) {
    const m = meterForRole(meters, role);
    if (!m || !steps) continue;
    per[m.id] = (per[m.id] || 0) + steps * STEP_PCT * (m.max - m.min) * (m.higherIsBetter === false ? -1 : 1);
  }
  return Object.entries(per).map(([id, delta]) => ({ meter: id, delta: roundFor(meters.find((m) => m.id === id), delta), ...extra }));
}

// Effects shown and editable in the wizard: overrides win over template steps.
export function moveEffectsPreview(meters, mv) {
  if (mv.deltas) return Object.entries(mv.deltas).filter(([, v]) => Number(v)).map(([meter, delta]) => ({ meter, delta: Number(delta) }));
  return stepsToEffects(meters, mv.fx);
}

// Explicit delayed effects (presets): { laterDeltas: { meterId: delta } } apply one round after the card is played.
const laterEffects = (item) => Object.entries(item.laterDeltas || {}).filter(([, v]) => Number(v)).map(([meter, delta]) => ({ meter, delta: Number(delta), delay: 1 }));

export function roundLabelsFor(draft) {
  const n = Math.max(2, Math.min(6, Number(draft.decision.rounds) || 3));
  const given = String(draft.decision.roundLabels || '').split(',').map((x) => x.trim()).filter(Boolean);
  return Array.from({ length: n }, (_, i) => given[i] || `Round ${i + 1}`);
}

// A care row may carry a meter id or only a role; resolve to an enabled meter id (or null).
export function resolveCare(meters, c) {
  if (c.meter && meters.some((m) => m.id === c.meter)) return c.meter;
  return meterForRole(meters, c.role)?.id || null;
}

export function buildScenarioFromDraft(draftIn) {
  const draft = clone(draftIn);
  const name = draft.company.name.trim() || 'Your company';
  const usedIds = new Set();
  const uid = (base) => { let id = slug(base); let i = 2; while (usedIds.has(id)) id = `${slug(base)}_${i++}`; usedIds.add(id); return id; };
  const take = (given, base) => { if (given && !usedIds.has(given)) { usedIds.add(given); return given; } return uid(base); };

  const facts = [...(draft.facts || [])].map((f) => ({ ...f, source: f.source || 'Imported' }));
  const meters = draft.meters.filter((m) => m.on !== false).map((m) => {
    const id = take(m.id, m.name || m.key);
    m.id = id;
    const factId = `input.${id}`;
    facts.push({ id: factId, label: `${m.name}: starting value`, value: Number(m.start), unit: m.unit, source: 'Entered in the setup wizard' });
    return {
      id, name: m.name, icon: m.icon || 'gauge', role: m.role, unit: m.unit || '', start: Number(m.start), min: Number(m.min), max: Number(m.max),
      red: Number(m.red), amber: m.amber === '' || m.amber === undefined ? undefined : Number(m.amber), good: m.good === '' || m.good === undefined ? undefined : Number(m.good),
      higherIsBetter: m.higherIsBetter !== false, explanation: m.explanation || '', ...(m.why ? { why: m.why } : {}), ...(m.formula ? { formula: m.formula } : {}), facts: [factId, ...(m.facts || [])], weight: Number(m.weight) || 1,
    };
  });

  // ---- the six agents
  const agents = AGENT_IDS.map((id) => {
    // A draft agent may be partial (presets): missing fields come from the template; "overrides" patch template levers by kind.
    const given = (draft.agents || []).find((a) => a.category === id) || {};
    const base = draftAgent(categoryOf(id));
    const da = { ...base, ...given };
    if (!given.levers) da.levers = base.levers.map((l) => ({ ...l, ...((given.overrides || {})[l.kind] || {}) }));
    const cat = categoryOf(id);
    const cares = (da.cares || []).map((c) => ({ meter: resolveCare(meters, c), weight: Number(c.weight) || 0, wants: c.wants === 'down' ? 'down' : 'up' })).filter((c) => c.meter);
    const levers = (da.levers || []).filter((l) => l.on !== false).map((l) => {
      const effs = l.deltas ? moveEffectsPreview(meters, l) : stepsToEffects(meters, l.fx).map((e) => ({ ...e, delta: roundTo(e.delta * LEVER_SCALE) }));
      return {
        id: l.id || l.kind, kind: l.kind, name: l.name, summary: l.summary || '',
        ...Object.fromEntries(['headline', 'quote', 'why', 'chain'].filter((k) => l[k]).map((k) => [k, l[k]])),
        effects: effs.map((e) => {
          const lim = Math.round(e.delta * LEVER_LIMIT_FACTOR * 1000) / 1000;
          return { meter: e.meter, min: Math.min(0, lim), max: Math.max(0, lim), delta: e.delta };
        }),
      };
    });
    const factIds = String(da.factIds || '').split(',').map((x) => x.trim()).filter(Boolean);
    const careFacts = cares.map((c) => `input.${c.meter}`);
    return {
      id, category: id, name: da.name || cat.label, short: da.short || da.name || cat.label, objective: da.objective || cat.objective, cares,
      private: { notes: String(da.notes || '').split('\n').map((x) => x.trim()).filter(Boolean), facts: [...new Set([...factIds, ...careFacts])] },
      levers, rules: [],
    };
  });

  // ---- decisions: the opening decision, then one menu per later round whose cards depend on what the agents did
  const options = [];
  const alts = draft.decision.alternatives.filter((a) => (a.name || '').trim());
  alts.forEach((a, i) => {
    const altId = `alt${i + 1}`;
    const prof = ALT_PROFILES[a.profile] || ALT_PROFILES.custom;
    const oid = uid('decide_' + a.name);
    const effects = a.deltas ? [...moveEffectsPreview(meters, a), ...laterEffects(a)] : [...stepsToEffects(meters, prof.fx), ...stepsToEffects(meters, prof.later, { delay: 1 })];
    options.push({ id: oid, name: a.name, category: 'decision', icon: 'flag', alternative: altId, cost: a.cost || '', summary: a.summary || '', description: a.summary || '', effects, facts: [] });
  });
  const pool = [];
  for (const mv of draft.moves.filter((x) => x.on !== false)) {
    const effects = mv.deltas ? [...moveEffectsPreview(meters, mv), ...laterEffects(mv)] : [...stepsToEffects(meters, mv.fx), ...stepsToEffects(meters, mv.later, { delay: 1 })];
    const answers = AGENT_IDS.includes(mv.answers) ? mv.answers : null;
    pool.push({
      id: take(mv.id, mv.name), name: mv.name, category: mv.category, icon: mv.icon || 'dot', cost: mv.cost || '', summary: mv.summary || '', description: mv.description || mv.summary || '',
      effects, facts: [], priority: 10, ...(mv.once ? { once: true } : {}),
      pushback: PUSHBACK[mv.category] || [], ...(answers ? { boost: [{ when: { agentLast: answers, hurt: true }, add: 40 }, { when: { agentLast: answers }, add: 8 }] } : {}),
    });
  }
  pool.push({ id: 'hold', name: 'Hold course', category: 'hold', icon: 'pause', cost: 'No cost', summary: 'Keep current policies and watch the tripwires.', description: 'No new move this round.', effects: [], facts: [], fallback: true });
  const decisions = [
    { id: 'opening', round: 1, question: draft.decision.question, context: draft.decision.move ? `Move being tested: ${draft.decision.move}.` : '', options: options.slice(0, 4) },
    { id: 'later', round: Array.from({ length: Math.max(1, roundLabelsFor(draft).length - 1) }, (_, i) => i + 2), once: false, priority: 1, question: '{round}: what is the big move?', context: 'The cards on the table answer what the six agents just did. Pick one; the rest wait.', options: pool },
  ];

  const assumptions = (draft.assumptions && draft.assumptions.length ? draft.assumptions : meters.map((m) => ({
    meterId: m.id, statement: `${m.name} stays ${m.higherIsBetter ? 'above' : 'below'} ${m.amber ?? m.red} ${m.unit}`.trim() + '.', owner: '', threshold: m.amber ?? m.red,
  }))).filter((a) => a.statement && a.meterId).map((a, i) => {
    const m = meters.find((x) => x.id === a.meterId);
    return { id: `asm${i + 1}`, statement: a.statement, owner: a.owner || '', meter: a.meterId, threshold: Number(a.threshold), direction: m && !m.higherIsBetter ? 'above' : 'below', decision: draft.decision.move || draft.decision.question, facts: m ? m.facts : [] };
  });

  const rounds = roundLabelsFor(draft).length;
  const events = draft.events.filter((e) => e.on !== false).map((e) => ({
    id: take(e.id, e.name), name: e.name, round: e.turn === 'random' ? 'random' : Math.min(Number(e.turn) || 1, rounds),
    summary: e.summary || '', description: e.description || e.summary || '', effects: e.deltas ? moveEffectsPreview(meters, e) : stepsToEffects(meters, e.fx), facts: [],
  }));

  return {
    schemaVersion: 2, id: slug(name), company: { name, industry: draft.company.industry, size: draft.company.size, markets: draft.company.markets, description: draft.company.description },
    decision: { question: draft.decision.question, move: draft.decision.move || (options[0] ? options[0].name : ''), horizon: draft.decision.horizon, rounds, roundLabels: roundLabelsFor(draft) },
    meters, signals: [], agents, decisions, worldRules: [], assumptions, events, facts,
    scoring: { weights: Object.fromEntries(meters.map((m) => [m.id, m.weight])) },
    proposedPath: proposedPath(draft, options, pool, rounds),
    createdWith: 'wizard',
  };
}

// Presets may name the proposal's cards ("proposed": ["Direct launch", "Hire…", …]); otherwise: the first alternative, then hold course.
function proposedPath(draft, options, pool, rounds) {
  const all = [...options, ...pool];
  const byName = (n) => (all.find((o) => o.name === n) || {}).id;
  const named = (draft.proposed || []).map(byName);
  if (named.length && named.every(Boolean)) return Array.from({ length: rounds }, (_, i) => named[i] || 'hold');
  return options[0] ? [options[0].id, ...Array(rounds - 1).fill('hold')] : undefined;
}

// Friendly inline validation per wizard step. Returns { fieldPath: message }.
export function validateStep(draft, step) {
  const e = {};
  const num = (v) => v !== '' && v !== null && v !== undefined && Number.isFinite(Number(v));
  if (step === 1 && !draft.company.name.trim()) e['company.name'] = 'Give the company a name. Everything else is optional.';
  if (step === 2) {
    if (!draft.decision.question.trim()) e['decision.question'] = 'Write the decision as a question, e.g. "Should we enter Germany next year?"';
    const alts = draft.decision.alternatives.filter((a) => (a.name || '').trim());
    if (alts.length < 2) e['decision.alternatives'] = 'Give at least two alternatives (one can be "wait").';
    if (draft.decision.alternatives.length > 4) e['decision.alternatives'] = 'Keep it to four alternatives at most.';
    const t = Number(draft.decision.rounds);
    if (!Number.isInteger(t) || t < 2 || t > 6) e['decision.rounds'] = 'Use 2 to 6 rounds (3 or 4 work best).';
  }
  if (step === 3) {
    const on = draft.meters.filter((m) => m.on !== false);
    if (on.length < 3 || on.length > 7) e.meters = `Pick 3 to 7 meters (now ${on.length}).`;
    draft.meters.forEach((m, i) => {
      if (m.on === false) return;
      if (!String(m.name || '').trim()) e[`meters.${i}.name`] = 'Name this meter.';
      for (const k of ['start', 'min', 'max', 'red']) if (!num(m[k])) e[`meters.${i}.${k}`] = 'Needs a number.';
      if (num(m.min) && num(m.max) && Number(m.min) >= Number(m.max)) e[`meters.${i}.max`] = 'Max must be above min.';
      if (num(m.start) && num(m.min) && num(m.max) && (Number(m.start) < Number(m.min) || Number(m.start) > Number(m.max))) e[`meters.${i}.start`] = 'Start must be between min and max.';
      if (num(m.red) && num(m.min) && num(m.max) && (Number(m.red) < Number(m.min) || Number(m.red) > Number(m.max))) e[`meters.${i}.red`] = 'Red line must be between min and max.';
    });
  }
  if (step === 4) {
    draft.agents.forEach((a, i) => {
      if (!String(a.name || '').trim()) e[`agents.${i}.name`] = 'Name this agent (use real names).';
      if (!String(a.objective || '').trim()) e[`agents.${i}.objective`] = 'One sentence: what does this agent want?';
      if (!(a.levers || []).some((l) => l.on !== false)) e[`agents.${i}.levers`] = 'Keep at least one lever on, or the agent can only watch.';
      (a.cares || []).forEach((c, j) => { if (!num(c.weight) || Number(c.weight) < 0) e[`agents.${i}.cares.${j}.weight`] = 'Needs a number of 0 or more.'; });
    });
  }
  if (step === 5) {
    const on = draft.moves.filter((m) => m.on !== false);
    if (on.length < 2) e.moves = 'Pick at least two later cards.';
    draft.moves.forEach((m, i) => { if (m.on !== false && !String(m.name || '').trim()) e[`moves.${i}.name`] = 'Name this card.'; });
  }
  if (step === 6) {
    (draft.assumptions || []).forEach((a, i) => {
      if (!String(a.statement || '').trim()) e[`assumptions.${i}.statement`] = 'Write the assumption.';
      if (!num(a.threshold)) e[`assumptions.${i}.threshold`] = 'Needs a number.';
    });
  }
  return e;
}

// Default assumptions to show (and edit) in step 6.
export function defaultAssumptions(draft) {
  return draft.meters.filter((m) => m.on !== false).map((m) => {
    const id = m.id;
    const th = m.amber !== undefined && m.amber !== '' ? m.amber : m.red;
    return { meterId: id, statement: `${m.name} stays ${m.higherIsBetter === false ? 'below' : 'above'} ${th}${m.unit && m.unit.length < 3 ? m.unit : ' ' + (m.unit || '')}`.trim() + '.', owner: '', threshold: th };
  });
}

// CSV facts import: header id,label,value,unit,source (quotes allowed).
export function parseFactsCsv(text) {
  const rows = [];
  const lines = String(text).replace(/\r/g, '').split('\n').filter((l) => l.trim());
  const parse = (line) => { const out = []; let cur = ''; let q = false; for (let i = 0; i < line.length; i++) { const c = line[i]; if (q) { if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out.map((x) => x.trim()); };
  const head = parse(lines[0] || '').map((h) => h.toLowerCase());
  const need = ['id', 'label', 'value'];
  const missing = need.filter((h) => !head.includes(h));
  if (missing.length) return { facts: [], error: `CSV needs columns id,label,value (missing: ${missing.join(', ')}).` };
  for (const line of lines.slice(1)) {
    const c = parse(line);
    const get = (k) => c[head.indexOf(k)] ?? '';
    if (!get('id')) continue;
    const v = get('value');
    rows.push({ id: get('id'), label: get('label'), value: v !== '' && Number.isFinite(Number(v)) ? Number(v) : v, unit: get('unit'), source: get('source') || 'Imported CSV' });
  }
  return { facts: rows, error: null };
}
