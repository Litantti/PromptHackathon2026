// core/base.js: lookups, formatting-free helpers and the condition language shared by the engine, the agents and the validator.
// No DOM, no company-specific code.

export const clone = (x) => JSON.parse(JSON.stringify(x));
export const roundTo = (v, d = 0) => Math.round(v * 10 ** d) / 10 ** d;

// ------------------------------------------------------------------ lookups
export const meterOf = (scn, id) => scn.meters.find((m) => m.id === id);
export const signalOf = (scn, id) => (scn.signals || []).find((m) => m.id === id);
export const agentOf = (scn, id) => scn.agents.find((a) => a.id === id);
export const factOf = (scn, id) => (scn.facts || []).find((f) => f.id === id);
export const roundLabel = (scn, r) => scn.decision.roundLabels[r - 1] || `Round ${r}`;
export const leverOf = (agent, id) => (agent.levers || []).find((l) => l.id === id);

// Is value v worse than threshold th for this meter (or for an assumption's direction)?
export function worse(v, th, higherIsBetter) { return higherIsBetter ? v < th : v > th; }
export function band(m, v) {
  if (v === null || v === undefined) return 'none';
  const x = roundTo(v, m.decimals ?? 0);
  if (m.red !== undefined && m.red !== null && worse(x, m.red, m.higherIsBetter)) return 'red';
  if (m.amber !== undefined && m.amber !== null && worse(x, m.amber, m.higherIsBetter)) return 'amber';
  return 'green';
}

// Deterministic hash, used to place "random" events and to key cached AI runs.
export function hash(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

// How good is meter value v for the player on a 0..1 scale (0 = at or beyond the red line, 1 = at the healthy value)?
export function norm(m, v) {
  const red = m.red ?? (m.higherIsBetter ? m.min : m.max);
  const good = m.good ?? (m.higherIsBetter ? m.max : m.min);
  return good === red ? 1 : Math.max(0, Math.min(1, (v - red) / (good - red)));
}

// How much a signed change of meter m matters for the player: delta as a share of the meter's range, positive = good.
export function impactOfDelta(m, delta) { return (delta / (m.max - m.min)) * (m.higherIsBetter ? 1 : -1); }

// ------------------------------------------------------------------ conditions
// Condition language (all keys documented in the README and the schema). "round" is the 1-based round number.
//   {all:[…]} {any:[…]} {not:c}
//   {flag:k} {flag:k, is:v}                       flags set by options, levers and events ("sets")
//   {played:id} {playedNow:id} {playedBefore:id} {notPlayed:id}     the player's chosen options
//   {round:n} {roundAtLeast:n} {roundAtMost:n}
//   {meter:id, below:x} {meter:id, above:x} {signal:id, below:x} {signal:id, above:x}   (meters include this round's effects so far)
//   {alternative:id} {event:id} {alerted:assumptionId}
//   {agent:id, lever?:id|[ids], hurt?:true}       this agent already acted this round (earlier in the fixed order)
//   {agentLast:id, lever?, hurt?}                 this agent acted in the previous round
//   {agentEver:id, lever?, hurt?}                 this agent acted in any earlier round or earlier this round
export const CONDITION_KEYS = ['all', 'any', 'not', 'flag', 'is', 'played', 'playedNow', 'playedBefore', 'notPlayed',
  'round', 'roundAtLeast', 'roundAtMost', 'meter', 'signal', 'below', 'above', 'alternative', 'event', 'alerted',
  'agent', 'agentLast', 'agentEver', 'lever', 'hurt'];

function actionMatches(a, c) {
  if (!a) return false;
  if (c.lever !== undefined) {
    const ls = Array.isArray(c.lever) ? c.lever : [c.lever];
    if (!ls.includes(a.lever) && !ls.includes(a.kind)) return false;
  }
  if (c.hurt && !(a.impact < 0)) return false;
  return true;
}

export function test(c, s) {
  if (!c) return true;
  if (c.all) return c.all.every((x) => test(x, s));
  if (c.any) return c.any.some((x) => test(x, s));
  if (c.not) return !test(c.not, s);
  const r = s.round;
  if ('flag' in c) return 'is' in c ? s.flags[c.flag] === c.is : !!s.flags[c.flag];
  if ('played' in c) return s.played.some((p) => p.id === c.played);
  if ('playedNow' in c) return s.now === c.playedNow;
  if ('playedBefore' in c) return s.played.some((p) => p.id === c.playedBefore && p.round < r);
  if ('notPlayed' in c) return !s.played.some((p) => p.id === c.notPlayed);
  if ('round' in c) return r === c.round;
  if ('roundAtLeast' in c) return r >= c.roundAtLeast;
  if ('roundAtMost' in c) return r <= c.roundAtMost;
  if ('meter' in c || 'signal' in c) {
    const view = s.view || s;
    const v = 'meter' in c ? view.meters[c.meter] : view.signals[c.signal];
    if ('below' in c) return v < c.below;
    if ('above' in c) return v > c.above;
    return false;
  }
  if ('alternative' in c) return s.alternative === c.alternative;
  if ('event' in c) return s.fired.events.includes(c.event);
  if ('alerted' in c) return s.fired.alerts.includes(c.alerted);
  if ('agent' in c) return actionMatches((s.actions || []).find((a) => a.agent === c.agent), c);
  if ('agentLast' in c) return actionMatches((s.lastActions || []).find((a) => a.agent === c.agentLast), c);
  if ('agentEver' in c) return actionMatches([...(s.actionLog || []), ...(s.actions || [])].reverse().find((a) => a.agent === c.agentEver && actionMatches(a, c)), c);
  throw new Error('Unknown condition: ' + JSON.stringify(c));
}
