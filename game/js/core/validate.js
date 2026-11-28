// core/validate.js: scenario normalization + validation, and validation of live-AI reaction payloads.
// normalizeScenario(raw) fills documented defaults and returns { scenario, errors, warnings }.
// Errors make a scenario unplayable; warnings are shown but the game still runs.

import { CONDITION_KEYS } from './engine.js';
import { ACTOR_TYPES, METER_ROLES } from './templates.js';
import { LIMITS } from './limits.js';

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const ID = /^[A-Za-z0-9_.:-]+$/;

export const DEFAULT_ICONS = {
  meter: { customer: 'heart', market: 'target', finance: 'percent', cash: 'wallet', operations: 'gear', people: 'people', growth: 'trend' },
  actor: { competitor: 'swords', customer: 'cart', regulator: 'scale', partner: 'handshake', employees: 'people', sales: 'megaphone', operations: 'gear', finance: 'wallet', other: 'dot' },
};

export function normalizeScenario(raw) {
  const errors = [];
  const warnings = [];
  const err = (path, msg) => errors.push({ path, msg });
  const warn = (path, msg) => warnings.push({ path, msg });
  if (!raw || typeof raw !== 'object') return { scenario: null, errors: [{ path: '', msg: 'Not a JSON object.' }], warnings };
  const s = JSON.parse(JSON.stringify(raw));
  s.schemaVersion ??= 1;
  s.id ||= (s.company?.name || 'scenario').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'scenario';
  s.settings ||= {};
  s.facts ||= [];
  s.signals ||= [];
  s.events ||= [];
  s.assumptions ||= [];
  s.insights ||= [];
  s.decisionPoints ||= [];
  s.initialFlags ||= {};
  s.scoring ||= {};
  s.scoring.weights ||= {};

  // company
  if (!s.company || !s.company.name) err('company.name', 'Give the company a name.');
  s.company ||= { name: 'Company' };
  s.company.markets = Array.isArray(s.company.markets) ? s.company.markets : String(s.company.markets || '').split(',').map((x) => x.trim()).filter(Boolean);

  // decision
  const d = (s.decision ||= {});
  if (!d.question) err('decision.question', 'Write the decision as a question.');
  d.alternatives ||= [];
  d.turns = isNum(d.turns) ? Math.round(d.turns) : 3;
  if (d.turns < 1 || d.turns > 8) err('decision.turns', 'Use between 1 and 8 turns.');
  d.turnLabels = Array.from({ length: d.turns }, (_, i) => (d.turnLabels || [])[i] || `Round ${i + 1}`);
  d.movesPerTurn = isNum(d.movesPerTurn) ? d.movesPerTurn : 2;
  d.chooseInTurn = isNum(d.chooseInTurn) ? d.chooseInTurn : 1;
  if (d.alternatives.length && (d.alternatives.length < 2 || d.alternatives.length > 4)) warn('decision.alternatives', 'Two to four alternatives work best.');

  // meters
  s.meters ||= [];
  if (s.meters.length < 1) err('meters', 'Add at least one meter (three to six work best).');
  else if (s.meters.length < 3 || s.meters.length > 6) warn('meters', 'Three to six meters work best.');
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
    if (m.role && !METER_ROLES.includes(m.role)) warn(p + '.role', `${m.name}: unknown role "${m.role}"; generic reactions may not find it.`);
    m.icon ||= DEFAULT_ICONS.meter[m.role] || 'gauge';
    m.unit ??= '';
    m.explanation ||= '';
    m.facts ||= [];
  });
  const signalIds = new Set(s.signals.map((x) => x.id));
  s.signals.forEach((x) => { x.name ||= x.id; x.unit ??= ''; x.facts ||= []; x.decimals ??= 1; });

  // actors
  s.actors ||= [];
  if (s.actors.length < 1) err('actors', 'Add at least one actor who will react.');
  const actorIds = new Set();
  s.actors.forEach((a, i) => {
    const p = `actors[${i}]`;
    if (!a.id || !ID.test(a.id)) err(p + '.id', 'Actor id must be letters, digits, - or _.');
    if (actorIds.has(a.id)) err(p + '.id', `Duplicate actor id "${a.id}".`);
    actorIds.add(a.id);
    a.name ||= a.id;
    if (!ACTOR_TYPES.includes(a.type)) { warn(p + '.type', `${a.name}: unknown type "${a.type}", treated as "other".`); a.type = 'other'; }
    a.side = a.side === 'inside' || a.side === 'outside' ? a.side : (['employees', 'sales', 'operations', 'finance'].includes(a.type) ? 'inside' : 'outside');
    a.icon ||= DEFAULT_ICONS.actor[a.type];
    a.levers ||= [];
    a.reactions ||= [];
    a.facts ||= [];
    if (a.watches && !meterIds.has(a.watches)) warn(p + '.watches', `${a.name} watches unknown meter "${a.watches}".`);
  });

  // moves
  s.moves ||= [];
  if (s.moves.length < 1) err('moves', 'Add at least one move.');
  const moveIds = new Set();
  s.moves.forEach((m, i) => {
    const p = `moves[${i}]`;
    if (!m.id || !ID.test(m.id)) err(p + '.id', 'Move id must be letters, digits, - or _.');
    if (moveIds.has(m.id)) err(p + '.id', `Duplicate move id "${m.id}".`);
    moveIds.add(m.id);
    m.name ||= m.id;
    m.category ||= 'other';
    m.effects ||= [];
    m.ongoing ||= [];
    m.facts ||= [];
    m.cost ??= '';
    m.summary ||= (m.description || '').split(/(?<=\.)\s/)[0].slice(0, 90);
  });
  // alternatives ↔ moves
  d.alternatives.forEach((a, i) => {
    a.id ||= `alt${i + 1}`;
    a.name ||= a.id;
    const mv = s.moves.find((m) => m.id === a.moveId) || s.moves.find((m) => m.alternative === a.id);
    if (!mv) err(`decision.alternatives[${i}]`, `Alternative "${a.name}" needs a move (moveId).`);
    else { mv.alternative = a.id; a.moveId = mv.id; mv.turns ||= [d.chooseInTurn]; mv.category ||= 'decision'; }
  });
  for (const m of s.moves) if (m.alternative && !d.alternatives.some((a) => a.id === m.alternative)) err(`moves.${m.id}`, `Move "${m.name}" points at unknown alternative "${m.alternative}".`);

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
  // amber line: the meter's own amber, else the tightest linked assumption threshold
  for (const m of s.meters) {
    if (m.amber === undefined || m.amber === null) {
      const ths = s.assumptions.filter((a) => a.meter === m.id).map((a) => a.threshold);
      if (ths.length) m.amber = m.higherIsBetter ? Math.max(...ths) : Math.min(...ths);
    }
    if (m.good === undefined || m.good === null) m.good = m.higherIsBetter ? m.max : m.min;
  }

  // events
  s.events.forEach((e, i) => {
    const p = `events[${i}]`;
    e.id ||= `event${i + 1}`;
    e.name ||= e.id;
    e.effects ||= [];
    e.facts ||= [];
    if (e.turn !== 'random' && (!isNum(e.turn) || e.turn < 1 || e.turn > d.turns)) err(p + '.turn', `Event "${e.name}": turn must be 1–${d.turns} or "random".`);
  });

  // references inside effects and conditions
  const factIds = new Set(s.facts.map((f) => f.id));
  const checkCond = (c, p) => {
    if (!c) return;
    for (const k of Object.keys(c)) if (!CONDITION_KEYS.includes(k)) err(p, `Unknown condition key "${k}".`);
    if (c.all) c.all.forEach((x, j) => checkCond(x, `${p}.all[${j}]`));
    if (c.any) c.any.forEach((x, j) => checkCond(x, `${p}.any[${j}]`));
    if (c.not) checkCond(c.not, `${p}.not`);
    for (const k of ['played', 'playedNow', 'playedBefore', 'notPlayed']) if (c[k] && !moveIds.has(c[k])) err(p, `Condition refers to unknown move "${c[k]}".`);
    if (c.meter && !meterIds.has(c.meter)) err(p, `Condition refers to unknown meter "${c.meter}".`);
    if (c.signal && !signalIds.has(c.signal)) err(p, `Condition refers to unknown signal "${c.signal}".`);
  };
  const checkEff = (e, p) => {
    if (e.meter && !meterIds.has(e.meter)) err(p, `Effect on unknown meter "${e.meter}".`);
    if (e.signal && !signalIds.has(e.signal)) err(p, `Effect on unknown signal "${e.signal}".`);
    if (!e.meter && !e.signal) err(p, 'Effect needs a meter (or signal).');
    if (!isNum(e.delta) && !isNum(e.set)) err(p, 'Effect needs a numeric delta or set.');
    if (e.actor && !actorIds.has(e.actor)) err(p, `Effect attributed to unknown actor "${e.actor}".`);
    checkCond(e.when, p + '.when');
  };
  const checkFacts = (ids, p) => (ids || []).forEach((id) => { if (!factIds.has(id)) warn(p, `Unknown fact id "${id}".`); });
  s.moves.forEach((m) => { m.effects.forEach((e, j) => checkEff(e, `moves.${m.id}.effects[${j}]`)); m.ongoing.forEach((e, j) => checkEff(e, `moves.${m.id}.ongoing[${j}]`)); checkCond(m.requires, `moves.${m.id}.requires`); checkFacts(m.facts, `moves.${m.id}.facts`); (m.excludes || []).forEach((x) => { if (!moveIds.has(x)) err(`moves.${m.id}.excludes`, `Unknown move "${x}".`); }); });
  s.actors.forEach((a) => a.reactions.forEach((r, j) => { checkCond(r.when, `actors.${a.id}.reactions[${j}].when`); (r.effects || []).forEach((e, k) => checkEff(e, `actors.${a.id}.reactions[${j}].effects[${k}]`)); checkFacts(r.facts, `actors.${a.id}.reactions[${j}].facts`); }));
  s.events.forEach((e) => { checkCond(e.when, `events.${e.id}.when`); e.effects.forEach((x, j) => checkEff(x, `events.${e.id}.effects[${j}]`)); checkFacts(e.facts, `events.${e.id}.facts`); });
  s.insights.forEach((x, j) => { checkCond(x.when, `insights[${j}].when`); checkFacts(x.facts, `insights[${j}].facts`); });
  for (const [k, v] of Object.entries(s.scoring.weights)) { if (!meterIds.has(k)) warn('scoring.weights', `Weight for unknown meter "${k}".`); if (!isNum(v) || v < 0) err('scoring.weights', `Weight for "${k}" must be a non-negative number.`); }
  if (s.proposedPath) s.proposedPath.forEach((turn, t) => (turn || []).forEach((id) => { if (!moveIds.has(id)) err('proposedPath', `Proposed path turn ${t + 1}: unknown move "${id}".`); }));

  return { scenario: errors.length ? null : s, draft: s, errors, warnings };
}

// ------------------------------------------------------------------ live AI reactions
// Expected payload: { reactions: [{ actorId, quote, detail, effects: [{ meter, delta, reason }], facts: [ids] }] }
// Unknown actors/meters are dropped, deltas clamped to LIMITS, text trimmed, unknown fact ids removed.
export function validateAiReactions(scn, payload) {
  const problems = [];
  if (!payload || !Array.isArray(payload.reactions)) return { cards: null, problems: ['Response has no "reactions" array.'] };
  const seen = new Set();
  const facts = new Set((scn.facts || []).map((f) => f.id));
  const cards = [];
  for (const r of payload.reactions.slice(0, LIMITS.aiMaxCards)) {
    const actor = scn.actors.find((a) => a.id === r.actorId);
    if (!actor) { problems.push(`Unknown actor "${r.actorId}" dropped.`); continue; }
    if (seen.has(actor.id)) { problems.push(`Second card for ${actor.id} dropped.`); continue; }
    seen.add(actor.id);
    if (typeof r.quote !== 'string' || !r.quote.trim()) { problems.push(`Card for ${actor.id} has no quote; dropped.`); continue; }
    const effects = [];
    for (const e of (Array.isArray(r.effects) ? r.effects : []).slice(0, LIMITS.aiMaxEffectsPerCard)) {
      const m = scn.meters.find((x) => x.id === e.meter);
      if (!m || !isNum(e.delta)) { problems.push(`Invalid effect for ${actor.id} dropped.`); continue; }
      const lim = LIMITS.reactionMaxDeltaPct * (m.max - m.min);
      const delta = Math.max(-lim, Math.min(lim, e.delta));
      if (delta !== e.delta) problems.push(`${actor.id}: ${m.id} ${e.delta} clamped to ${Math.round(delta * 100) / 100}.`);
      effects.push({ meter: m.id, delta, label: String(e.reason || '').slice(0, 120) });
    }
    const cited = (Array.isArray(r.facts) ? r.facts : []).filter((id) => facts.has(id));
    cards.push({
      actor: actor.id, quote: r.quote.trim().slice(0, LIMITS.aiMaxQuoteChars), detail: String(r.detail || '').slice(0, LIMITS.aiMaxDetailChars),
      effects, facts: cited, source: 'ai',
    });
  }
  if (!cards.length) return { cards: null, problems: [...problems, 'No valid reactions.'] };
  return { cards, problems };
}

// JSON schema the live-AI server asks the model to follow (structured outputs).
export const AI_REACTION_SCHEMA = {
  type: 'object', additionalProperties: false, required: ['reactions'],
  properties: {
    reactions: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false, required: ['actorId', 'quote', 'detail', 'effects', 'facts'],
        properties: {
          actorId: { type: 'string' }, quote: { type: 'string' }, detail: { type: 'string' },
          effects: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['meter', 'delta', 'reason'], properties: { meter: { type: 'string' }, delta: { type: 'number' }, reason: { type: 'string' } } } },
          facts: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
};
