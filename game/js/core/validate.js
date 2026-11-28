// core/validate.js: scenario normalization + validation.
// normalizeScenario(raw) fills documented defaults and returns { scenario, errors, warnings }.
// Errors make a scenario unplayable; warnings are shown but the game still runs.

import { CONDITION_KEYS } from './base.js';
import { CATEGORIES, AGENT_IDS, HOLD_LEVER, KIND_TEXT } from './agents.js';
import { LIMITS } from './limits.js';

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const ID = /^[A-Za-z0-9_.:-]+$/;
export const METER_ROLES = ['customer', 'market', 'finance', 'cash', 'operations', 'people', 'growth'];

export const DEFAULT_ICONS = {
  meter: { customer: 'heart', market: 'target', finance: 'percent', cash: 'wallet', operations: 'gear', people: 'people', growth: 'trend' },
};

export function normalizeScenario(raw) {
  const errors = [];
  const warnings = [];
  const err = (path, msg) => errors.push({ path, msg });
  const warn = (path, msg) => warnings.push({ path, msg });
  if (!raw || typeof raw !== 'object') return { scenario: null, errors: [{ path: '', msg: 'Not a JSON object.' }], warnings };
  if ((raw.moves || raw.actors) && !raw.agents) {
    return { scenario: null, warnings, errors: [{ path: '', msg: 'This file uses the old format (moves and actors). The game now runs on six agents: see game/README.md and schema/scenario.schema.json, or rebuild it in the setup wizard.' }] };
  }
  const s = JSON.parse(JSON.stringify(raw));
  s.schemaVersion = 2;
  s.id ||= (s.company?.name || 'scenario').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'scenario';
  s.facts ||= [];
  s.signals ||= [];
  s.events ||= [];
  s.assumptions ||= [];
  s.insights ||= [];
  s.decisionPoints ||= [];
  s.worldRules ||= [];
  s.initialFlags ||= {};
  s.scoring ||= {};
  s.scoring.weights ||= {};

  // company
  if (!s.company || !s.company.name) err('company.name', 'Give the company a name.');
  s.company ||= { name: 'Company' };
  s.company.markets = Array.isArray(s.company.markets) ? s.company.markets : String(s.company.markets || '').split(',').map((x) => x.trim()).filter(Boolean);

  // decision frame
  const d = (s.decision ||= {});
  s.decisions ||= [];
  if (!d.question) d.question = (s.decisions.find((x) => x.round === 1) || {}).question || '';
  if (!d.question) err('decision.question', 'Write the decision as a question.');
  d.rounds = isNum(d.rounds) ? Math.round(d.rounds) : 3;
  if (d.rounds < 2 || d.rounds > 6) err('decision.rounds', 'Use between 2 and 6 rounds (3 or 4 work best).');
  d.roundLabels = Array.from({ length: Math.max(d.rounds, 1) }, (_, i) => (d.roundLabels || [])[i] || `Round ${i + 1}`);

  // meters
  s.meters ||= [];
  if (s.meters.length < 1) err('meters', 'Add at least one meter (three to seven work best).');
  else if (s.meters.length < 3 || s.meters.length > 7) warn('meters', 'Three to seven meters work best.');
  const meterIds = new Set();
  s.meters.forEach((m, i) => {
    const p = `meters[${i}]`;
    if (!m.id || !ID.test(m.id)) err(p + '.id', 'Meter id must be letters, digits, - or _.');
    if (meterIds.has(m.id)) err(p + '.id', `Duplicate meter id "${m.id}".`);
    meterIds.add(m.id);
    m.name ||= m.id;
    m.higherIsBetter = m.higherIsBetter !== false;
    for (const k of ['start', 'min', 'max']) if (!isNum(m[k])) err(`${p}.${k}`, `${m.name}: ${k} must be a number.`);
    if (isNum(m.min) && isNum(m.max) && m.min >= m.max) err(p + '.max', `${m.name}: max must be above min.`);
    if (isNum(m.start) && isNum(m.min) && isNum(m.max) && (m.start < m.min || m.start > m.max)) err(p + '.start', `${m.name}: start must be between min and max.`);
    if (m.red !== undefined && m.red !== null && !isNum(m.red)) err(p + '.red', `${m.name}: red threshold must be a number.`);
    m.decimals = isNum(m.decimals) ? m.decimals : (Number.isInteger(m.start) && Number.isInteger(m.min) && Number.isInteger(m.max) ? 0 : 1);
    if (m.role && !METER_ROLES.includes(m.role)) warn(p + '.role', `${m.name}: unknown role "${m.role}"; generic agent behaviour may not find it.`);
    m.icon ||= DEFAULT_ICONS.meter[m.role] || 'gauge';
    m.unit ??= '';
    m.explanation ||= '';
    m.facts ||= [];
  });
  const signalIds = new Set(s.signals.map((x) => x.id));
  s.signals.forEach((x) => { x.name ||= x.id; x.unit ??= ''; x.facts ||= []; x.decimals ??= 1; });
  const factIds = new Set(s.facts.map((f) => f.id));
  const checkFacts = (ids, p) => (ids || []).forEach((id) => { if (!factIds.has(id)) warn(p, `Unknown fact id "${id}".`); });

  // agents: exactly six, one per category, in the fixed order
  s.agents ||= [];
  const byCat = new Map();
  s.agents.forEach((a, i) => {
    const p = `agents[${i}]`;
    a.category ||= a.id;
    if (!AGENT_IDS.includes(a.category)) { err(p + '.category', `Agent category must be one of: ${AGENT_IDS.join(', ')}.`); return; }
    a.id = a.category; // fixed slots: the id is the category
    if (byCat.has(a.id)) { err(p, `Two agents for ${a.id}: the game has exactly one per category.`); return; }
    byCat.set(a.id, a);
  });
  const missing = AGENT_IDS.filter((id) => !byCat.has(id));
  if (missing.length) err('agents', `The game needs exactly six agents. Missing: ${missing.join(', ')}.`);
  s.agents = AGENT_IDS.map((id) => byCat.get(id)).filter(Boolean);
  const agentIds = new Set(s.agents.map((a) => a.id));
  s.agents.forEach((a) => {
    const cat = CATEGORIES.find((c) => c.id === a.id);
    const p = `agents.${a.id}`;
    a.side = cat.side;
    a.icon ||= cat.icon;
    a.name ||= cat.label;
    a.objective ||= cat.objective;
    a.private ||= {};
    a.private.facts ||= [];
    a.private.notes ||= [];
    checkFacts(a.private.facts, p + '.private.facts');
    a.cares ||= [];
    a.cares.forEach((c, j) => {
      if (!meterIds.has(c.meter)) err(`${p}.cares[${j}]`, `${a.name} cares about unknown meter "${c.meter}".`);
      c.weight = isNum(c.weight) && c.weight >= 0 ? c.weight : 1;
      c.wants = c.wants === 'down' ? 'down' : 'up';
    });
    if (!a.cares.length) warn(p + '.cares', `${a.name} cares about nothing yet, so its mood will stay at 50.`);
    a.levers ||= [];
    const leverIds = new Set();
    a.levers.forEach((l, j) => {
      const lp = `${p}.levers[${j}]`;
      if (!l.id || !ID.test(l.id)) err(lp + '.id', 'Lever id must be letters, digits, - or _.');
      if (leverIds.has(l.id)) err(lp + '.id', `Duplicate lever "${l.id}" for ${a.name}.`);
      leverIds.add(l.id);
      l.kind ||= cat.kinds.includes(l.id) ? l.id : 'hold';
      if (l.kind !== 'hold' && !KIND_TEXT[l.kind]) warn(lp + '.kind', `Unknown lever kind "${l.kind}"; generic wording will use "watch and wait".`);
      l.name ||= l.id;
      l.summary ||= '';
      l.effects ||= [];
      l.effects.forEach((e, k) => {
        if (!meterIds.has(e.meter)) err(`${lp}.effects[${k}]`, `Lever "${l.name}" touches unknown meter "${e.meter}".`);
        e.min = isNum(e.min) ? e.min : Math.min(0, e.max ?? 0);
        e.max = isNum(e.max) ? e.max : 0;
        if (e.min > e.max) err(`${lp}.effects[${k}]`, `Lever "${l.name}": min must not exceed max.`);
        if (isNum(e.delta)) e.delta = Math.max(e.min, Math.min(e.max, e.delta));
      });
      for (const sg of l.signals || []) if (!signalIds.has(sg.signal)) err(lp + '.signals', `Lever "${l.name}" sets unknown signal "${sg.signal}".`);
    });
    if (!leverIds.has('hold')) a.levers.push({ ...HOLD_LEVER });
    if (a.levers.filter((l) => l.kind !== 'hold').length < 1) warn(p + '.levers', `${a.name} has no levers: it will only watch.`);
    a.rules ||= [];
  });

  // options and decisions
  const optionIds = new Set();
  s.decisions.forEach((dc, i) => {
    const p = `decisions[${i}]`;
    dc.id ||= `decision${i + 1}`;
    dc.options ||= [];
    if (!dc.question) err(p + '.question', 'Write the decision as a question.');
    if (dc.round === 1 && (dc.options.length < LIMITS.minOptions || dc.options.length > LIMITS.maxOptions)) err(p + '.options', 'The first decision needs two to four options.');
    dc.options.forEach((o, j) => {
      const op = `${p}.options[${j}]`;
      if (!o.id || !ID.test(o.id)) err(op + '.id', 'Option id must be letters, digits, - or _.');
      if (optionIds.has(o.id)) err(op + '.id', `Duplicate option id "${o.id}".`);
      optionIds.add(o.id);
      o.name ||= o.id;
      o.category ||= 'other';
      o.cost ??= '';
      o.effects ||= [];
      o.ongoing ||= [];
      o.pushback ||= [];
      o.facts ||= [];
      o.summary ||= (o.description || '').split(/(?<=\.)\s/)[0].slice(0, 90);
      for (const x of o.pushback) if (!agentIds.has(x)) err(op + '.pushback', `Pushback names unknown agent "${x}".`);
      checkFacts(o.facts, op + '.facts');
    });
  });
  if (!s.decisions.some((x) => x.round === 1)) err('decisions', 'Add the first decision (round: 1) with two to four options.');
  const first = s.decisions.find((x) => x.round === 1);
  if (first) {
    d.question = first.question;
    d.context ||= first.context || '';
  }

  // assumptions
  s.assumptions.forEach((a, i) => {
    const p = `assumptions[${i}]`;
    a.id ||= `asm${i + 1}`;
    if (!a.statement) err(p + '.statement', 'Write the assumption as a statement.');
    if (a.meter && !meterIds.has(a.meter)) err(p + '.meter', `Assumption links to unknown meter "${a.meter}".`);
    if (a.signal && !signalIds.has(a.signal)) err(p + '.signal', `Assumption links to unknown signal "${a.signal}".`);
    if (!a.meter && !a.signal) err(p + '.meter', 'Link the assumption to a meter (or signal).');
    if (!isNum(a.threshold)) err(p + '.threshold', 'Threshold must be a number.');
    if (!a.direction) {
      const m = s.meters.find((x) => x.id === a.meter);
      a.direction = m && !m.higherIsBetter ? 'above' : 'below';
    }
    a.owner ||= '';
    a.facts ||= [];
  });
  for (const m of s.meters) {
    if (m.amber === undefined || m.amber === null) {
      const ths = s.assumptions.filter((a) => a.meter === m.id).map((a) => a.threshold);
      if (ths.length) m.amber = m.higherIsBetter ? Math.max(...ths) : Math.min(...ths);
    }
    if (m.good === undefined || m.good === null) m.good = m.higherIsBetter ? m.max : m.min;
  }

  // events (news before the agents act, or surprises after)
  s.events.forEach((e, i) => {
    const p = `events[${i}]`;
    e.id ||= `event${i + 1}`;
    e.name ||= e.id;
    e.effects ||= [];
    e.facts ||= [];
    if (e.turn !== undefined && e.round === undefined) { e.round = e.turn; delete e.turn; }
    if (e.round !== 'random' && (!isNum(e.round) || e.round < 1 || e.round > d.rounds)) err(p + '.round', `Event "${e.name}": round must be 1–${d.rounds} or "random".`);
  });

  // references inside effects and conditions
  const checkCond = (c, p) => {
    if (!c) return;
    for (const k of Object.keys(c)) if (!CONDITION_KEYS.includes(k)) err(p, `Unknown condition key "${k}".`);
    if (c.all) c.all.forEach((x, j) => checkCond(x, `${p}.all[${j}]`));
    if (c.any) c.any.forEach((x, j) => checkCond(x, `${p}.any[${j}]`));
    if (c.not) checkCond(c.not, `${p}.not`);
    for (const k of ['played', 'playedNow', 'playedBefore', 'notPlayed']) if (c[k] && !optionIds.has(c[k]) && !['hold', 'review'].includes(c[k])) err(p, `Condition refers to unknown option "${c[k]}".`);
    for (const k of ['agent', 'agentLast', 'agentEver']) if (c[k] && !agentIds.has(c[k])) err(p, `Condition refers to unknown agent "${c[k]}".`);
    if (c.meter && !meterIds.has(c.meter)) err(p, `Condition refers to unknown meter "${c.meter}".`);
    if (c.signal && !signalIds.has(c.signal)) err(p, `Condition refers to unknown signal "${c.signal}".`);
  };
  const checkEff = (e, p, { allowSet = true } = {}) => {
    if (e.meter && !meterIds.has(e.meter)) err(p, `Effect on unknown meter "${e.meter}".`);
    if (e.signal && !signalIds.has(e.signal)) err(p, `Effect on unknown signal "${e.signal}".`);
    if (!e.meter && !e.signal) err(p, 'Effect needs a meter (or signal).');
    if (!isNum(e.delta) && !(allowSet && isNum(e.set))) err(p, allowSet ? 'Effect needs a numeric delta or set.' : 'Effect needs a numeric delta.');
    checkCond(e.when, p + '.when');
  };
  s.decisions.forEach((dc) => {
    checkCond(dc.when, `decisions.${dc.id}.when`);
    dc.options.forEach((o) => {
      o.effects.forEach((e, j) => checkEff(e, `options.${o.id}.effects[${j}]`));
      o.ongoing.forEach((e, j) => checkEff(e, `options.${o.id}.ongoing[${j}]`));
      checkCond(o.requires, `options.${o.id}.requires`);
      (o.boost || []).forEach((b, j) => checkCond(b.when, `options.${o.id}.boost[${j}]`));
    });
  });
  s.agents.forEach((a) => a.rules.forEach((r, j) => {
    const p = `agents.${a.id}.rules[${j}]`;
    checkCond(r.when, p + '.when');
    const lever = a.levers.find((l) => l.id === r.lever);
    if (!lever) { err(p, `Rule uses unknown lever "${r.lever}" of ${a.name}.`); return; }
    (r.effects || []).forEach((e, k) => {
      const lim = lever.effects.find((x) => x.meter === e.meter);
      if (!lim) err(`${p}.effects[${k}]`, `Rule effect on "${e.meter}" is not a meter of lever "${lever.name}".`);
      else if (!isNum(e.delta)) err(`${p}.effects[${k}]`, 'Rule effect needs a numeric delta.');
      else if (e.delta < lim.min - 1e-9 || e.delta > lim.max + 1e-9) warn(`${p}.effects[${k}]`, `${a.name}: ${e.meter} ${e.delta} is outside the lever's limits (${lim.min}…${lim.max}) and will be clamped.`);
    });
    for (const x of r.reactsTo || []) if (x !== 'player' && !agentIds.has(x)) err(p + '.reactsTo', `reactsTo names unknown agent "${x}".`);
    checkFacts(r.facts, p + '.facts');
  }));
  s.worldRules.forEach((wr, j) => {
    const p = `worldRules[${j}]`;
    wr.id ||= `world${j + 1}`;
    checkCond(wr.when, p + '.when');
    (wr.effects || []).forEach((e, k) => checkEff({ ...e, signal: undefined }, `${p}.effects[${k}]`));
  });
  s.events.forEach((e) => { checkCond(e.when, `events.${e.id}.when`); e.effects.forEach((x, j) => checkEff(x, `events.${e.id}.effects[${j}]`)); checkFacts(e.facts, `events.${e.id}.facts`); });
  s.insights.forEach((x, j) => { checkCond(x.when, `insights[${j}].when`); checkFacts(x.facts, `insights[${j}].facts`); });
  for (const [k, v] of Object.entries(s.scoring.weights)) { if (!meterIds.has(k)) warn('scoring.weights', `Weight for unknown meter "${k}".`); if (!isNum(v) || v < 0) err('scoring.weights', `Weight for "${k}" must be a non-negative number.`); }
  if (s.proposedPath) s.proposedPath.forEach((id, t) => { if (id && !optionIds.has(id) && !['hold', 'review'].includes(id)) err('proposedPath', `Proposed path round ${t + 1}: unknown option "${id}".`); });

  return { scenario: errors.length ? null : s, draft: s, errors, warnings };
}
