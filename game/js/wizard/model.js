// wizard/model.js: templates and the draft → scenario builder for the setup wizard. Pure, no DOM.
// A draft only needs a company name and a decision question; everything else has a sensible default,
// so a board can reach a playable game in minutes and refine later.

// Effects in templates are written in "steps" against meter ROLES; one step = STEP_PCT of the meter's range,
// signed so that +1 is good for the company. The builder turns them into concrete meter deltas.
export const STEP_PCT = 0.05;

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
export const DEFAULT_METERS = ['revenue_growth', 'margin', 'retention', 'cash', 'morale'];

export const ACTOR_TEMPLATES = [
  { key: 'competitor', type: 'competitor', name: 'Main competitor', goal: 'Protect their market share', cares: 'Price, key accounts', levers: 'Price cuts, campaigns' },
  { key: 'customer', type: 'customer', name: 'Key customers', goal: 'Good value and reliable service', cares: 'Price, quality, support', levers: 'Switching, renewals' },
  { key: 'regulator', type: 'regulator', name: 'Regulator', goal: 'Fair competition and compliance', cares: 'Rules, consumer protection', levers: 'Reviews, rulings' },
  { key: 'partner', type: 'partner', name: 'Main partner or distributor', goal: 'Grow their own margin', cares: 'Terms, volume', levers: 'What they push, terms' },
  { key: 'employees', type: 'employees', name: 'Employees', goal: 'Fair workload and pay', cares: 'Workload, job security', levers: 'Effort, staying or leaving' },
  { key: 'sales', type: 'sales', name: 'Sales team', goal: 'Hit targets', cares: 'Commission, territory', levers: 'Where they spend time' },
  { key: 'operations', type: 'operations', name: 'Operations', goal: 'Deliver on time', cares: 'Capacity, staffing', levers: 'Overtime, priorities' },
  { key: 'finance', type: 'finance', name: 'CFO / Finance', goal: 'Protect margin and cash', cares: 'Budget, forecast', levers: 'Approvals' },
];
export const DEFAULT_ACTORS = ['competitor', 'customer', 'partner', 'employees', 'finance'];

export const MOVE_TEMPLATES = [
  { key: 'price_up', category: 'pricing', icon: 'tag', name: 'Raise prices 5%', cost: 'Customer goodwill', summary: 'Recover margin through price.', fx: { finance: 1, customer: -1, market: -0.5 } },
  { key: 'price_down', category: 'pricing', icon: 'tag', name: 'Cut prices 5%', cost: 'Margin', summary: 'Win share with price.', fx: { finance: -1, market: 1, customer: 0.5 } },
  { key: 'marketing', category: 'growth', icon: 'megaphone', name: 'Marketing push', cost: 'Marketing budget', summary: 'Campaign to win new customers.', fx: { cash: -1, growth: 0.5 }, later: { growth: 1 } },
  { key: 'hire_sales', category: 'growth', icon: 'people', name: 'Hire salespeople', cost: 'Salaries', summary: 'More sellers for the new push.', fx: { cash: -1 }, later: { growth: 1 } },
  { key: 'ops_invest', category: 'operations', icon: 'gear', name: 'Invest in capacity', cost: 'Capex', summary: 'More people or equipment to deliver.', fx: { operations: 1.5, cash: -1 } },
  { key: 'service', category: 'service', icon: 'heart', name: 'Customer-success programme', cost: 'Service staff', summary: 'Look after existing customers.', fx: { customer: 1, cash: -0.5 } },
  { key: 'retention_offer', category: 'service', icon: 'shield', name: 'Retention discounts', cost: 'Margin', summary: 'Discounts for customers at risk.', fx: { customer: 1, finance: -0.5 } },
  { key: 'partner_deal', category: 'partner', icon: 'handshake', name: 'Better partner terms', cost: 'Margin', summary: 'Pay partners more to push you.', fx: { growth: 0.5, finance: -0.5 } },
  { key: 'incentives', category: 'people', icon: 'pen', name: 'Align incentives with the move', cost: 'Plan redesign', summary: 'Pay people for the chosen strategy.', fx: { people: 1.5 }, turns: [1] },
  { key: 'cost_cut', category: 'cost', icon: 'lock', name: 'Cut costs 5%', cost: 'Team strain', summary: 'Savings to fund the move.', fx: { cash: 1.5, people: -1, operations: -0.5 } },
  { key: 'training', category: 'people', icon: 'people', name: 'Train and retain key staff', cost: 'Training budget', summary: 'Keep the people the move depends on.', fx: { people: 1, cash: -0.5 } },
];
export const DEFAULT_MOVES = ['price_up', 'marketing', 'ops_invest', 'service', 'incentives', 'cost_cut'];

export const ALT_PROFILES = {
  full: { label: 'Go ahead in full', fx: { growth: 1, cash: -2, operations: -1, people: -0.5 }, later: { growth: 1.5, market: 0.5 } },
  half: { label: 'Smaller version', fx: { growth: 0.5, cash: -1, operations: -0.5 }, later: { growth: 0.75 } },
  wait: { label: 'Wait / status quo', fx: { growth: -0.5, customer: 0.5, people: 0.5 }, later: {} },
  custom: { label: 'Custom (no default effects)', fx: {}, later: {} },
};

export const EVENT_TEMPLATES = [
  { key: 'competitor_response', name: 'Competitor answers your move', turn: 1, summary: 'A rival matches or undercuts you.', fx: { market: -1, growth: -0.5 } },
  { key: 'supply_shock', name: 'Supply shock', turn: 2, summary: 'Input costs jump and deliveries slip.', fx: { finance: -1, operations: -1 } },
  { key: 'key_customer_loss', name: 'A key customer leaves', turn: 'random', summary: 'A big account moves to a competitor.', fx: { customer: -1.5, growth: -0.5 } },
  { key: 'regulation', name: 'New regulation', turn: 2, summary: 'A rule change adds compliance work.', fx: { operations: -0.5, cash: -0.5 } },
  { key: 'demand_surge', name: 'Demand surge', turn: 'random', summary: 'Demand jumps faster than you can deliver.', fx: { growth: 1, operations: -1 } },
  { key: 'key_person_leaves', name: 'Key person resigns', turn: 'random', summary: 'Someone the plan depends on leaves.', fx: { people: -1, operations: -1 } },
];
export const DEFAULT_EVENTS = ['competitor_response', 'supply_shock', 'key_customer_loss'];

const ROLE_FALLBACK = { growth: ['growth', 'market'], market: ['market', 'growth', 'customer'], customer: ['customer', 'market'], finance: ['finance', 'cash'], cash: ['cash', 'finance'], people: ['people'], operations: ['operations'] };

const clone = (x) => JSON.parse(JSON.stringify(x));
export const slug = (s) => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 32) || 'x';

export function newDraft() {
  return {
    company: { name: '', industry: '', size: '', markets: '', description: '' },
    decision: {
      question: '', move: '', horizon: 'Next year', turns: 3, turnLabels: '', movesPerTurn: 2,
      alternatives: [
        { name: 'Go ahead', summary: 'Do the move as proposed.', profile: 'full' },
        { name: 'Smaller version', summary: 'A cheaper, slower version.', profile: 'half' },
        { name: 'Wait', summary: 'Keep things as they are for now.', profile: 'wait' },
      ],
    },
    meters: METER_TEMPLATES.map((m) => ({ ...clone(m), id: m.key, on: DEFAULT_METERS.includes(m.key) })),
    actors: ACTOR_TEMPLATES.map((a) => ({ ...clone(a), id: a.key, on: DEFAULT_ACTORS.includes(a.key) })),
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

export function turnLabelsFor(draft) {
  const n = Math.max(1, Math.min(8, Number(draft.decision.turns) || 3));
  const given = String(draft.decision.turnLabels || '').split(',').map((x) => x.trim()).filter(Boolean);
  return Array.from({ length: n }, (_, i) => given[i] || `Round ${i + 1}`);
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
      higherIsBetter: m.higherIsBetter !== false, explanation: m.explanation || '', facts: [factId], weight: Number(m.weight) || 1,
    };
  });

  const actors = draft.actors.filter((a) => a.on !== false).map((a) => ({
    id: take(a.id, a.name || a.key), name: a.name, type: a.type, goal: a.goal || '', cares: a.cares || '',
    levers: String(a.levers || '').split(',').map((x) => x.trim()).filter(Boolean), reactions: [],
  }));

  const alternatives = [];
  const moves = [];
  draft.decision.alternatives.filter((a) => (a.name || '').trim()).forEach((a, i) => {
    const altId = `alt${i + 1}`;
    const prof = ALT_PROFILES[a.profile] || ALT_PROFILES.custom;
    const mid = uid('decide_' + a.name);
    const effects = a.deltas ? moveEffectsPreview(meters, a) : [...stepsToEffects(meters, prof.fx), ...stepsToEffects(meters, prof.later, { delay: 1 })];
    moves.push({ id: mid, name: a.name, category: 'decision', icon: 'flag', alternative: altId, cost: a.cost || '', summary: a.summary || '', description: a.summary || '', effects, facts: [] });
    alternatives.push({ id: altId, name: a.name, summary: a.summary || '', moveId: mid });
  });
  for (const mv of draft.moves.filter((x) => x.on !== false)) {
    const effects = mv.deltas ? moveEffectsPreview(meters, mv) : [...stepsToEffects(meters, mv.fx), ...stepsToEffects(meters, mv.later, { delay: 1 })];
    moves.push({ id: take(mv.id, mv.name), name: mv.name, category: mv.category, icon: mv.icon || 'dot', cost: mv.cost || '', summary: mv.summary || '', description: mv.description || mv.summary || '', effects, facts: [], ...(mv.turns ? { turns: mv.turns } : {}) });
  }

  const assumptions = (draft.assumptions && draft.assumptions.length ? draft.assumptions : meters.map((m) => ({
    meterId: m.id, statement: `${m.name} stays ${m.higherIsBetter ? 'above' : 'below'} ${m.amber ?? m.red} ${m.unit}`.trim() + '.', owner: '', threshold: m.amber ?? m.red,
  }))).filter((a) => a.statement && a.meterId).map((a, i) => {
    const m = meters.find((x) => x.id === a.meterId);
    return { id: `asm${i + 1}`, statement: a.statement, owner: a.owner || '', meter: a.meterId, threshold: Number(a.threshold), direction: m && !m.higherIsBetter ? 'above' : 'below', decision: draft.decision.move || draft.decision.question, facts: m ? m.facts : [] };
  });

  const events = draft.events.filter((e) => e.on !== false).map((e) => ({
    id: take(e.id, e.name), name: e.name, turn: e.turn === 'random' ? 'random' : Math.min(Number(e.turn) || 1, Number(draft.decision.turns) || 3),
    summary: e.summary || '', description: e.description || e.summary || '', effects: e.deltas ? moveEffectsPreview(meters, e) : stepsToEffects(meters, e.fx), facts: [],
  }));

  const firstAlt = moves.find((m) => m.alternative);
  return {
    schemaVersion: 1, id: slug(name), company: { name, industry: draft.company.industry, size: draft.company.size, markets: draft.company.markets, description: draft.company.description },
    decision: { question: draft.decision.question, move: draft.decision.move || (firstAlt ? firstAlt.name : ''), alternatives, horizon: draft.decision.horizon, turns: Number(draft.decision.turns) || 3, turnLabels: turnLabelsFor(draft), movesPerTurn: Number(draft.decision.movesPerTurn) || 2, chooseInTurn: 1 },
    meters, signals: [], actors, moves, assumptions, events, facts,
    settings: { genericReactions: true }, scoring: { weights: Object.fromEntries(meters.map((m) => [m.id, m.weight])) },
    proposedPath: firstAlt ? [[firstAlt.id]] : undefined,
    createdWith: 'wizard',
  };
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
    const t = Number(draft.decision.turns);
    if (!Number.isInteger(t) || t < 1 || t > 6) e['decision.turns'] = 'Use 1 to 6 turns (3 is a good default).';
  }
  if (step === 3) {
    const on = draft.meters.filter((m) => m.on !== false);
    if (on.length < 3 || on.length > 6) e.meters = `Pick 3 to 6 meters (now ${on.length}).`;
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
    const on = draft.actors.filter((a) => a.on !== false);
    if (on.length < 2) e.actors = 'Pick at least two actors who will react.';
    draft.actors.forEach((a, i) => { if (a.on !== false && !String(a.name || '').trim()) e[`actors.${i}.name`] = 'Name this actor.'; });
  }
  if (step === 5) {
    const on = draft.moves.filter((m) => m.on !== false);
    if (on.length < 2) e.moves = 'Pick at least two moves besides the decision.';
    draft.moves.forEach((m, i) => { if (m.on !== false && !String(m.name || '').trim()) e[`moves.${i}.name`] = 'Name this move.'; });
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
