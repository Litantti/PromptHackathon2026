// core/engine.js: the generic, deterministic simulation engine. No DOM, no company-specific code.
// Everything about a company comes from a scenario object (see schema/scenario.schema.json).
//
// A turn has three phases:
//   beginTurn()   start-phase events, delayed + ongoing effects, then the chosen moves
//   reactions     ruleReactions() (scenario rules, then generic templates) or validated AI reactions
//   finishTurn()  reaction effects (all "set" effects before deltas), tripwire alerts, end-phase events
// playTurn() runs all three with rule-based reactions; simulations and the path search use it.

import { templateReaction, stateReaction } from './templates.js';

import { LIMITS } from './limits.js';
export { LIMITS };

const clone = (x) => JSON.parse(JSON.stringify(x));
export const roundTo = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;

// ------------------------------------------------------------------ lookups
export const meterOf = (scn, id) => scn.meters.find((m) => m.id === id);
export const signalOf = (scn, id) => (scn.signals || []).find((m) => m.id === id);
export const moveOf = (scn, id) => scn.moves.find((m) => m.id === id);
export const actorOf = (scn, id) => scn.actors.find((a) => a.id === id);
export const factOf = (scn, id) => (scn.facts || []).find((f) => f.id === id);
export const turnLabel = (scn, t) => scn.decision.turnLabels[t - 1] || `Round ${t}`;

// Is value v worse than threshold th for this meter (or for an assumption's direction)?
export function worse(v, th, higherIsBetter) { return higherIsBetter ? v < th : v > th; }
export function band(m, v) {
  if (v === null || v === undefined) return 'none';
  const x = roundTo(v, m.decimals ?? 0);
  if (m.red !== undefined && m.red !== null && worse(x, m.red, m.higherIsBetter)) return 'red';
  if (m.amber !== undefined && m.amber !== null && worse(x, m.amber, m.higherIsBetter)) return 'amber';
  return 'green';
}

// Deterministic hash, used to place "random" events.
export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// ------------------------------------------------------------------ conditions
// Condition language (all keys documented in README and the schema):
//   {all:[…]} {any:[…]} {not:c}
//   {flag:k} {flag:k, is:v}         flags set by moves/events ("sets")
//   {played:id} {playedNow:id} {playedBefore:id} {notPlayed:id}
//   {turn:n} {turnAtLeast:n} {turnAtMost:n}
//   {meter:id, below:x} {meter:id, above:x} {signal:id, below:x} {signal:id, above:x}
//   {alternative:id} {event:id} {alerted:assumptionId}
export const CONDITION_KEYS = ['all', 'any', 'not', 'flag', 'is', 'played', 'playedNow', 'playedBefore', 'notPlayed',
  'turn', 'turnAtLeast', 'turnAtMost', 'meter', 'signal', 'below', 'above', 'alternative', 'event', 'alerted'];

export function test(c, s) {
  if (!c) return true;
  if (c.all) return c.all.every((x) => test(x, s));
  if (c.any) return c.any.some((x) => test(x, s));
  if (c.not) return !test(c.not, s);
  const t = s.turn;
  if ('flag' in c) return 'is' in c ? s.flags[c.flag] === c.is : !!s.flags[c.flag];
  if ('played' in c) return s.played.some((p) => p.id === c.played);
  if ('playedNow' in c) return (s.now || []).includes(c.playedNow);
  if ('playedBefore' in c) return s.played.some((p) => p.id === c.playedBefore && p.turn < t);
  if ('notPlayed' in c) return !s.played.some((p) => p.id === c.notPlayed);
  if ('turn' in c) return t === c.turn;
  if ('turnAtLeast' in c) return t >= c.turnAtLeast;
  if ('turnAtMost' in c) return t <= c.turnAtMost;
  if ('meter' in c || 'signal' in c) {
    const v = 'meter' in c ? s.meters[c.meter] : s.signals[c.signal];
    if ('below' in c) return v < c.below;
    if ('above' in c) return v > c.above;
    return false;
  }
  if ('alternative' in c) return s.alternative === c.alternative;
  if ('event' in c) return s.fired.events.includes(c.event);
  if ('alerted' in c) return s.fired.alerts.includes(c.alerted);
  throw new Error('Unknown condition: ' + JSON.stringify(c));
}

// ------------------------------------------------------------------ game state
export function createGame(scn) {
  const meters = {};
  for (const m of scn.meters) meters[m.id] = m.start;
  const signals = {};
  for (const x of scn.signals || []) signals[x.id] = x.start;
  const eventTurns = {};
  for (const e of scn.events || []) {
    eventTurns[e.id] = e.turn === 'random' ? 1 + (hash(scn.id + ':' + e.id) % scn.decision.turns) : e.turn;
  }
  return {
    turn: 1, meters, signals, flags: { ...(scn.initialFlags || {}) }, played: [], pending: [],
    alternative: null, fired: { events: [], alerts: [] }, eventTurns, history: [], startMeters: { ...meters }, startSignals: { ...signals },
  };
}

export function isOver(scn, s) { return s.turn > scn.decision.turns; }

// ------------------------------------------------------------------ move availability
export function moveBlocked(scn, s, m) {
  if (m.turns && !m.turns.includes(s.turn)) {
    return m.turns.length === 1 ? `Only in ${turnLabel(scn, m.turns[0])}` : `Only in ${m.turns.map((t) => turnLabel(scn, t)).join(', ')}`;
  }
  if (m.once && s.played.some((p) => p.id === m.id)) return 'Already played';
  if (m.requires && !test(m.requires, s)) return m.requiresHint || 'Not available yet';
  return null;
}

export function validateSelection(scn, s, ids) {
  const alts = ids.filter((id) => moveOf(scn, id)?.alternative);
  const others = ids.filter((id) => !moveOf(scn, id)?.alternative);
  const chooseNow = scn.decision.alternatives.length > 0 && s.turn === scn.decision.chooseInTurn && !s.alternative;
  if (chooseNow && alts.length !== 1) return `Choose one option: ${scn.decision.question}`;
  if (!chooseNow && alts.length) return 'The decision has already been made.';
  if (others.length > scn.decision.movesPerTurn) return `At most ${scn.decision.movesPerTurn} moves besides the decision.`;
  for (const id of ids) {
    const m = moveOf(scn, id);
    if (!m) return 'Unknown move ' + id;
    const b = moveBlocked(scn, s, m);
    if (b) return `${m.name}: ${b}`;
    for (const x of m.excludes || []) if (ids.includes(x)) return `${m.name} cannot be combined with ${moveOf(scn, x).name}.`;
  }
  return null;
}

// ------------------------------------------------------------------ effects
function applyEffect(scn, w, eff, source) {
  const kind = eff.meter ? 'meter' : 'signal';
  const id = eff.meter || eff.signal;
  const def = kind === 'meter' ? meterOf(scn, id) : signalOf(scn, id);
  if (!def) throw new Error(`Effect targets unknown ${kind} ${id}`);
  const bag = kind === 'meter' ? w.meters : w.signals;
  const before = bag[id];
  let after = eff.set !== undefined ? eff.set : before + eff.delta;
  if (kind === 'meter') after = Math.max(def.min, Math.min(def.max, after));
  bag[id] = after;
  return { kind, id, before, after, delta: after - before, set: eff.set !== undefined, label: eff.label || '', actor: eff.actor || source.actor || null, source: source.type, sourceId: source.id, card: source.card ?? null, facts: eff.facts || [] };
}

// Apply a batch: "set" effects first, then deltas (so a reset never wipes a delta from the same phase).
function applyBatch(scn, w, items) {
  const out = [];
  for (const pass of ['set', 'delta']) {
    for (const { eff, source } of items) {
      if ((eff.set !== undefined) !== (pass === 'set')) continue;
      // Delayed effects are scheduled unconditionally; their "when" is tested when they fall due.
      if (eff.delay) { w.pending.push({ turn: w.turn + eff.delay, eff: { ...eff, delay: 0 }, source }); continue; }
      if (!test(eff.when, w)) continue;
      out.push(applyEffect(scn, w, eff, source));
    }
  }
  return out;
}

function fireEvents(scn, w, phase) {
  const fired = [];
  for (const e of scn.events || []) {
    if ((e.phase || 'end') !== phase) continue;
    if (w.eventTurns[e.id] !== w.turn || !test(e.when, w) || w.fired.events.includes(e.id)) continue;
    const applied = applyBatch(scn, w, (e.effects || []).map((eff) => ({ eff, source: { type: 'event', id: e.id } })));
    Object.assign(w.flags, e.sets || {});
    w.fired.events.push(e.id);
    fired.push({ id: e.id, name: e.name, summary: e.summary, description: e.description, facts: e.facts || [], applied, phase });
  }
  return fired;
}

// ------------------------------------------------------------------ phase 1: begin turn
export function beginTurn(scn, s, ids) {
  const w = clone(s);
  w.turnStart = { meters: { ...w.meters }, signals: { ...w.signals } };
  // Alternative first, so later moves can test {alternative: …}.
  const order = [...ids].sort((a, b) => (moveOf(scn, b).alternative ? 1 : 0) - (moveOf(scn, a).alternative ? 1 : 0));
  w.now = order;
  for (const id of order) w.played.push({ id, turn: w.turn });
  const startEvents = fireEvents(scn, w, 'start');

  // Delayed effects that fall due now, and ongoing effects of moves played in earlier turns.
  const due = w.pending.filter((p) => p.turn === w.turn);
  w.pending = w.pending.filter((p) => p.turn !== w.turn);
  const carried = applyBatch(scn, w, due.map((p) => ({ eff: p.eff, source: { ...p.source, type: 'delayed' } })));
  const ongoingIds = [...new Set(w.played.filter((p) => p.turn < w.turn).map((p) => p.id))];
  for (const id of ongoingIds) {
    const m = moveOf(scn, id);
    carried.push(...applyBatch(scn, w, (m.ongoing || []).map((eff) => ({ eff, source: { type: 'ongoing', id } }))));
  }

  // The chosen moves, in order. Conditions see the flags as they were before this move's own "sets".
  const moveLog = [];
  for (const id of order) {
    const m = moveOf(scn, id);
    if (m.alternative) w.alternative = m.alternative;
    const applied = applyBatch(scn, w, (m.effects || []).map((eff) => ({ eff, source: { type: 'move', id } })));
    Object.assign(w.flags, m.sets || {});
    moveLog.push({ id, name: m.name, applied });
  }
  return { w, startEvents, carried, moveLog };
}

// ------------------------------------------------------------------ phase 2: rule-based reactions
// One card per actor at most: the first scenario rule whose "when" holds, else a generic template
// (if the scenario allows it) when the actor's type cares about a move category played this turn.
export function ruleReactions(scn, w) {
  const cards = [];
  const genericOn = scn.settings?.genericReactions !== false;
  for (const a of scn.actors) {
    const rule = (a.reactions || []).find((r) => test(r.when, w));
    if (rule) {
      cards.push({ actor: a.id, quote: rule.quote, detail: rule.detail || '', effects: rule.effects || [], facts: rule.facts || [], source: 'scenario', ruleId: rule.id || null });
      continue;
    }
    if (genericOn && a.generic !== false) {
      const c = templateReaction(scn, w, a);
      if (c) cards.push(c);
    }
  }
  // Quiet turn: make sure at least two actors are heard (weak meters first, then the rest).
  if (genericOn && cards.length < 2) {
    const quiet = scn.actors.filter((a) => a.generic !== false && !cards.some((c) => c.actor === a.id));
    const ranked = quiet.map((a) => stateReaction(scn, w, a)).sort((x, y) => y.effects.length - x.effects.length);
    for (const c of ranked) { if (cards.length >= 2) break; cards.push(c); }
  }
  return cards;
}

// ------------------------------------------------------------------ alerts (tripwires)
function valueOf(w, a) { return a.meter ? w.meters[a.meter] : w.signals[a.signal]; }
function breached(a, v) { return a.direction === 'above' ? v > a.threshold : v < a.threshold; }
function checkAlerts(scn, w, from, phase) {
  const alerts = [];
  for (const a of scn.assumptions || []) {
    const v0 = a.meter ? from.meters[a.meter] : from.signals[a.signal];
    const v1 = valueOf(w, a);
    const startV = a.meter ? w.startMeters[a.meter] : w.startSignals[a.signal];
    if (!breached(a, v0) && breached(a, v1)) {
      alerts.push({ assumption: a.id, level: a.meter && band(meterOf(scn, a.meter), v1) === 'red' ? 'red' : 'amber', value: v1, kind: 'crossed', phase });
      if (!w.fired.alerts.includes(a.id)) w.fired.alerts.push(a.id);
    } else if (phase === 'reactions' && w.turn === 1 && breached(a, startV) && breached(a, v1) && !w.fired.alerts.includes(a.id)) {
      alerts.push({ assumption: a.id, level: 'amber', value: v1, kind: 'already', phase });
      w.fired.alerts.push(a.id);
    }
  }
  // Red meters without an assumption still get a banner.
  for (const m of scn.meters) {
    if ((scn.assumptions || []).some((a) => a.meter === m.id)) continue;
    if (band(m, from.meters[m.id]) !== 'red' && band(m, w.meters[m.id]) === 'red') alerts.push({ meter: m.id, level: 'red', value: w.meters[m.id], kind: 'meter', phase });
  }
  return alerts;
}

export function signalStatus(scn, w) {
  return (scn.assumptions || []).filter((a) => a.signal).map((a) => ({
    assumption: a.id, signal: a.signal, value: w.signals[a.signal], threshold: a.threshold, direction: a.direction, fired: breached(a, w.signals[a.signal]),
  }));
}

// ------------------------------------------------------------------ phase 3: finish turn
export function finishTurn(scn, begun, cards) {
  const { w } = begun;
  const t = w.turn;
  // Reaction effects. Template and AI effects are clamped; scenario-authored effects are trusted.
  const items = [];
  cards.forEach((c, i) => {
    for (const eff of c.effects || []) {
      let e = { ...eff, actor: c.actor };
      if (c.source !== 'scenario' && e.delta !== undefined) e = clampEffect(scn, e);
      items.push({ eff: e, source: { type: 'reaction', id: c.actor, card: i } });
    }
  });
  const applied = applyBatch(scn, w, items);
  for (const c of cards) c.applied = [];
  for (const ap of applied) if (ap.card !== null && cards[ap.card]) cards[ap.card].applied.push(ap);
  const afterReactions = { meters: { ...w.meters }, signals: { ...w.signals } };
  const alerts = checkAlerts(scn, w, w.turnStart, 'reactions');

  const endEvents = fireEvents(scn, w, 'end');
  const eventAlerts = checkAlerts(scn, w, afterReactions, 'event');
  const signals = signalStatus(scn, w);

  const record = {
    turn: t, moves: [...w.now], startEvents: begun.startEvents, carried: begun.carried, moveLog: begun.moveLog,
    cards, alerts, events: endEvents, eventAlerts, signals, afterReactions, metersEnd: { ...w.meters }, signalsEnd: { ...w.signals },
  };
  delete w.now; delete w.turnStart;
  w.history.push(record);
  w.turn = t + 1;
  return { state: w, record };
}

export function clampEffect(scn, e) {
  const def = e.meter ? meterOf(scn, e.meter) : null;
  if (!def) return e;
  const lim = LIMITS.reactionMaxDeltaPct * (def.max - def.min);
  return { ...e, delta: Math.max(-lim, Math.min(lim, e.delta)) };
}

// Whole turn with rule-based reactions (used by simulations and the path search).
export function playTurn(scn, s, ids) {
  const begun = beginTurn(scn, s, ids);
  const cards = ruleReactions(scn, begun.w);
  return finishTurn(scn, begun, cards);
}

export function simulatePath(scn, path) {
  let s = createGame(scn);
  for (let t = 0; t < scn.decision.turns; t++) s = playTurn(scn, s, path[t] || []).state;
  return s;
}

// ------------------------------------------------------------------ score
// score = 100 × Σ wᵢ·nᵢ / Σ wᵢ, nᵢ = clamp((value − red) / (good − red), 0, 1)  (mirrored when lower is better)
export function score(scn, meters) {
  const parts = scn.meters.map((m) => {
    const v = meters[m.id];
    const red = m.red ?? (m.higherIsBetter ? m.min : m.max);
    const good = m.good ?? (m.higherIsBetter ? m.max : m.min);
    const n = good === red ? 1 : Math.max(0, Math.min(1, (v - red) / (good - red)));
    const w = scn.scoring?.weights?.[m.id] ?? 1;
    return { id: m.id, name: m.name, value: v, red, good, norm: n, weight: w };
  });
  const W = parts.reduce((a, p) => a + p.weight, 0) || 1;
  for (const p of parts) p.points = (100 * p.weight * p.norm) / W;
  return { total: Math.round(parts.reduce((a, p) => a + p.points, 0)), parts };
}
