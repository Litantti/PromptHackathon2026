// core/summary.js: the board summary for any scenario: score, an automatically simulated alternative path (exhaustive search),
// the chain reaction that hurt most, the agent that gained most at your expense, what you didn't see coming, signals to watch
// (with thresholds) and decision points. Pure functions.
import {
  createGame, playRound, simulatePath, score, test, meterOf, signalOf, agentOf, roundLabel, band, currentDecision, isOver, agentScore, optionById,
} from './engine.js';
import { impactOfDelta } from './base.js';

// ------------------------------------------------------------------ path search
// Every path through the option menus (at most four options for 3–4 rounds, so a few hundred rule-based simulations).
// Ties keep the earlier option, which is the more urgent one.
export function searchPaths(scn) {
  let best = null;
  const dfs = (s, path) => {
    if (isOver(scn, s)) {
      const sc = score(scn, s.meters).total;
      if (!best || sc > best.score) best = { score: sc, path, state: s };
      return;
    }
    for (const o of currentDecision(scn, s).options) dfs(playRound(scn, s, o.id).state, [...path, o.id]);
  };
  dfs(createGame(scn), []);
  return best;
}
export const bestPath = (scn) => searchPaths(scn).path;
const samePath = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);

// The path that always holds course (or takes the first option when there is nothing to hold).
function holdPath(scn) {
  let s = createGame(scn);
  const path = [];
  while (!isOver(scn, s)) {
    const opts = currentDecision(scn, s).options;
    const o = s.round === 1 ? opts[0] : (opts.find((x) => x.fallback) || opts[0]);
    path.push(o.id);
    s = playRound(scn, s, o.id).state;
  }
  return path;
}

// ------------------------------------------------------------------ helpers
export function impactOf(scn, ap) {
  if (ap.kind !== 'meter') return 0;
  return impactOfDelta(meterOf(scn, ap.id), ap.delta);
}
function fmtVal(def, v) { return v === null || v === undefined ? '—' : (Math.round(v * 10 ** (def.decimals ?? 0)) / 10 ** (def.decimals ?? 0)).toFixed(def.decimals ?? 0); }
// A value with its unit, spaced the same way everywhere: "29.7%", "54/100", "320 h/wk", "5.80 EUR M".
export function valueText(def, v) {
  const s = fmtVal(def, v);
  const u = def.unit || '';
  if (!u || s === '—') return s;
  return u === '%' || u.startsWith('/') ? `${s}${u}` : `${s} ${u}`;
}
export function thresholdText(scn, a) {
  const def = a.meter ? meterOf(scn, a.meter) : signalOf(scn, a.signal);
  return `${a.direction === 'above' ? 'above' : 'below'} ${valueText(def, a.threshold)}`;
}
const meterMoves = (scn, from, to) => scn.meters.map((m) => ({ id: m.id, name: m.name, from: from[m.id], to: to[m.id], delta: to[m.id] - from[m.id], impact: impactOfDelta(m, to[m.id] - from[m.id]) }));

// ------------------------------------------------------------------ findings
// The round whose agents compounded: the largest damage from actions that reacted to other agents (not just to the player).
function biggestChain(scn, s) {
  let best = null;
  for (const h of s.history) {
    const linked = [...h.actions.filter((a) => a.reactsTo.some((x) => x !== 'player') && a.impact < 0), ...h.worldRules.filter((r) => r.impact < 0)];
    const all = [...h.actions.filter((a) => a.impact < 0), ...h.worldRules.filter((r) => r.impact < 0)];
    const hurt = all.reduce((x, a) => x + a.impact, 0);
    const linkedHurt = linked.reduce((x, a) => x + a.impact, 0);
    const key = linkedHurt * 2 + (hurt - linkedHurt); // compounding counts double
    if (hurt < 0 && (!best || key < best.key)) best = { key, h, hurt, linked: linked.length };
  }
  if (!best) return null;
  const h = best.h;
  const nodes = h.chain.filter((n) => n.kind === 'player' || n.impact < 0 || n.reactsTo.some((x) => x !== 'player') || n.kind === 'world');
  const moves = meterMoves(scn, h.metersStart, h.metersEnd).filter((m) => m.impact < -0.01).sort((a, b) => a.impact - b.impact).slice(0, 3);
  return {
    round: h.round, label: roundLabel(scn, h.round), option: h.option.name, nodes, moves, links: best.linked,
    steps: h.actions.filter((a) => a.impact < 0 || a.reactsTo.some((x) => x !== 'player')).map((a) => ({ agent: a.agent, headline: a.headline, reactsTo: a.reactsTo, quote: a.quote, why: a.why, effects: a.effects, facts: a.facts })),
    world: h.worldRules.filter((r) => r.impact < 0).map((r) => ({ label: r.label, text: r.text })),
  };
}

// The agent whose own score rose most over the game, with the move that cost you most.
function biggestWinner(scn, s) {
  const rows = scn.agents.map((a) => ({ agent: a, start: s.startAgentScores[a.id], end: agentScore(scn, a, s.meters) }));
  for (const r of rows) r.gain = r.end - r.start;
  rows.sort((a, b) => b.gain - a.gain);
  const top = rows[0];
  if (!top || top.gain <= 0) return { rows, top: null };
  let worst = null;
  for (const h of s.history) for (const a of h.actions) if (a.agent === top.agent.id && (!worst || a.impact < worst.a.impact)) worst = { a, h };
  return {
    rows,
    top: { id: top.agent.id, name: top.agent.name, start: top.start, end: top.end, gain: top.gain, objective: top.agent.objective,
      move: worst && worst.a.impact < 0 ? { round: roundLabel(scn, worst.h.round), headline: worst.a.headline, quote: worst.a.quote, why: worst.a.why, effects: worst.a.effects, facts: worst.a.facts } : null },
  };
}

function surprises(scn, s) {
  const out = [];
  for (const x of scn.insights || []) if (test(x.when, s)) out.push({ title: x.title, line: x.line || '', detail: x.detail || '', facts: x.facts || [], weight: 10 + (x.priority || 0) });
  for (const h of s.history) {
    for (const al of [...h.alerts, ...h.eventAlerts]) {
      if (!al.assumption) continue;
      const a = scn.assumptions.find((x) => x.id === al.assumption);
      const def = a.meter ? meterOf(scn, a.meter) : signalOf(scn, a.signal);
      out.push({
        title: `${def.name} broke a tripwire in ${roundLabel(scn, h.round)}`,
        line: `${a.statement}`,
        detail: `Threshold: ${thresholdText(scn, a)}. Value: ${valueText(def, al.value)}. Decision affected: ${a.decision || 'not recorded'}. Owner: ${a.owner || 'no owner recorded'}.${a.recordedStatus ? ` The record said: "${a.recordedStatus}".` : ''}`,
        facts: a.facts, weight: al.kind === 'already' ? 3 : al.level === 'red' ? 6 : 5,
      });
    }
  }
  // The single most damaging agent action.
  let worst = null;
  for (const h of s.history) for (const a of h.actions) if (!worst || a.impact < worst.a.impact) worst = { a, h };
  if (worst && worst.a.impact < 0) {
    out.push({ title: `${worst.a.agentName} hurt more than expected`, line: `“${worst.a.quote}”`, detail: `${roundLabel(scn, worst.h.round)}: ${worst.a.headline}. ${worst.a.why}`, facts: worst.a.facts || [], weight: 4 });
  }
  for (const h of s.history) for (const e of h.events) {
    const imp = e.applied.reduce((a, ap) => a + impactOf(scn, ap), 0);
    if (imp < -0.02) out.push({ title: `${e.name}`, line: e.summary || '', detail: e.description || '', facts: e.facts, weight: 4 + Math.min(3, -imp * 20) });
  }
  for (const a of scn.assumptions.filter((x) => x.signal)) {
    const v = s.signals[a.signal];
    const fired = a.direction === 'above' ? v > a.threshold : v < a.threshold;
    const moved = v !== s.startSignals[a.signal];
    if (!fired && moved) out.push({ title: `The ${signalOf(scn, a.signal).name.toLowerCase()} tripwire never fired`, line: `It moved to ${valueText(signalOf(scn, a.signal), v)} but the rule waits for ${thresholdText(scn, a)}.`, detail: a.statement, facts: a.facts, weight: 3.5 });
  }
  const unowned = scn.assumptions.filter((a) => !a.owner);
  if (unowned.length) out.push({ title: `${unowned.length} assumption${unowned.length > 1 ? 's have' : ' has'} no owner`, line: 'Nobody is charged with saying when it breaks.', detail: unowned.map((a) => a.statement).join(' · '), facts: unowned.flatMap((a) => a.facts), weight: 2 });
  const seen = new Set();
  return out.sort((a, b) => b.weight - a.weight).filter((x) => (seen.has(x.title) ? false : seen.add(x.title))).slice(0, 3);
}

// Tripped signals first, then the ones without an owner; otherwise the scenario's order.
function signalsToWatch(scn, s) {
  const rows = scn.assumptions.map((a, i) => {
    const def = a.meter ? meterOf(scn, a.meter) : signalOf(scn, a.signal);
    const v = a.meter ? s.meters[a.meter] : s.signals[a.signal];
    const fired = a.direction === 'above' ? v > a.threshold : v < a.threshold;
    return { name: def.name, statement: a.statement, threshold: thresholdText(scn, a), value: valueText(def, v), fired, owner: a.owner || 'No owner', owned: !!a.owner, facts: a.facts, decision: a.decision || '', i };
  });
  return rows.sort((a, b) => (b.fired - a.fired) || (a.owned - b.owned) || (a.i - b.i));
}

function decisionPoints(scn, s) {
  // kind: 'plan' (from the scenario), 'tripwire' (crossed during the game), 'event' (news to prepare for), 'passed' (cards not taken).
  const out = (scn.decisionPoints || []).map((x) => ({ ...x, kind: 'plan', facts: x.facts || [] }));
  for (const h of s.history) {
    for (const al of h.alerts.filter((x) => x.assumption && x.kind === 'crossed')) {
      const a = scn.assumptions.find((x) => x.id === al.assumption);
      out.push({ kind: 'tripwire', when: roundLabel(scn, h.round), what: `Revisit ${a.decision || 'the linked decision'}: ${a.statement}`, facts: a.facts });
    }
    for (const e of h.events) out.push({ kind: 'event', when: `End of ${roundLabel(scn, h.round)}`, what: `Be ready for: ${e.name}.`, facts: e.facts });
  }
  // Cards that were on the table and passed over.
  const chosen = new Set(s.played.map((p) => p.id));
  const passed = new Map();
  for (const h of s.history) for (const o of h.decision.options) if (!chosen.has(o.id) && !['hold', 'review'].includes(o.id) && !passed.has(o.id)) passed.set(o.id, { round: h.round, name: o.name });
  for (const [id, p] of [...passed].slice(0, 3)) out.push({ kind: 'passed', when: roundLabel(scn, p.round), what: `"${p.name}" was on the table and was not taken: decide who owns it now.`, facts: optionById(scn, id)?.facts || [] });
  const seen = new Set();
  return out.filter((x) => (seen.has(x.when + x.what) ? false : seen.add(x.when + x.what))).slice(0, 10);
}

// ------------------------------------------------------------------ summary
export function buildSummary(scn, finalState, playerPath) {
  const you = { path: playerPath, state: finalState, score: score(scn, finalState.meters) };
  const found = searchPaths(scn);
  let other;
  if (!samePath(found.path, playerPath)) other = { label: 'Best path the search found', note: 'Every path through the option menus is simulated with the same rule-based agents; this is the one that ends with the highest score.', path: found.path };
  else if (scn.proposedPath && !samePath(scn.proposedPath, playerPath)) other = { label: 'The move as proposed', note: 'Your path is the best the search found; compared with the proposal as written.', path: scn.proposedPath };
  else other = { label: 'Holding course', note: 'Your path is the best the search found; compared with a game where you only make the opening decision and then hold course.', path: holdPath(scn) };
  other.state = simulatePath(scn, other.path);
  other.score = score(scn, other.state.meters);
  other.names = other.path.map((id) => optionById(scn, id)?.name || id);
  // Where the two paths first part ways, and what that changed.
  const idx = other.path.findIndex((id, i) => id !== playerPath[i]);
  const gaps = meterMoves(scn, you.state.meters, other.state.meters).filter((m) => Math.abs(m.impact) >= 0.02).sort((a, b) => b.impact - a.impact);
  const divergence = idx >= 0 ? { round: roundLabel(scn, idx + 1), yours: optionById(scn, playerPath[idx])?.name || playerPath[idx], theirs: optionById(scn, other.path[idx])?.name || other.path[idx], better: gaps.filter((g) => g.impact > 0).slice(0, 3), worse: gaps.filter((g) => g.impact < 0).reverse().slice(0, 3) } : null;

  return {
    you, other, divergence,
    chain: biggestChain(scn, finalState),
    winner: biggestWinner(scn, finalState),
    surprises: surprises(scn, finalState),
    signals: signalsToWatch(scn, finalState),
    decisions: decisionPoints(scn, finalState),
    formula: formulaText(scn),
  };
}

export function formulaText(scn) {
  const w = scn.meters.map((m) => `${m.name} ×${scn.scoring?.weights?.[m.id] ?? 1}`).join(', ');
  return `Score = 100 × Σ(weight × n) ÷ Σ weight, where n = clamp((end value − red line) ÷ (healthy value − red line), 0, 1). Weights: ${w}.`;
}

export { band };
