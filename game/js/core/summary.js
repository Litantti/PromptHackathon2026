// core/summary.js: the board summary for any scenario: score, best alternative path (greedy search),
// things you didn't see coming, signals to watch, decision points. Pure functions.
import {
  createGame, playTurn, simulatePath, score, test, moveOf, meterOf, signalOf, actorOf, moveBlocked, validateSelection, turnLabel, band,
} from './engine.js';

// ------------------------------------------------------------------ path search
function combos(arr, k) {
  const out = [[]];
  for (let size = 1; size <= k; size++) {
    const rec = (start, cur) => {
      if (cur.length === size) { out.push([...cur]); return; }
      for (let i = start; i < arr.length; i++) { cur.push(arr[i]); rec(i + 1, cur); cur.pop(); }
    };
    rec(0, []);
  }
  return out;
}
export function selections(scn, s) {
  const avail = scn.moves.filter((m) => !moveBlocked(scn, s, m));
  const alts = avail.filter((m) => m.alternative).map((m) => m.id);
  const others = avail.filter((m) => !m.alternative).map((m) => m.id);
  const chooseNow = scn.decision.alternatives.length > 0 && s.turn === scn.decision.chooseInTurn && !s.alternative;
  const heads = chooseNow ? alts.map((a) => [a]) : [[]];
  const out = [];
  for (const h of heads) for (const c of combos(others, scn.decision.movesPerTurn)) {
    const sel = [...h, ...c];
    if (!validateSelection(scn, s, sel)) out.push(sel);
  }
  return out;
}
function rollout(scn, s) {
  let x = s;
  while (x.turn <= scn.decision.turns) {
    const sel = selections(scn, x)[0] || []; // cheapest valid selection (first alternative, no extra moves)
    x = playTurn(scn, x, sel).state;
  }
  return score(scn, x.meters).total;
}
// Greedy: each turn, pick the selection whose rollout (no further moves) scores best. Ties keep fewer moves.
export function bestPath(scn) {
  let s = createGame(scn);
  const path = [];
  while (s.turn <= scn.decision.turns) {
    let best = null;
    let bestScore = -Infinity;
    for (const sel of selections(scn, s)) {
      const v = rollout(scn, playTurn(scn, s, sel).state);
      if (v > bestScore) { best = sel; bestScore = v; }
    }
    path.push(best || []);
    s = playTurn(scn, s, best || []).state;
  }
  return path;
}
const samePath = (a, b) => JSON.stringify(a.map((x) => [...x].sort())) === JSON.stringify(b.map((x) => [...(x || [])].sort()));

// ------------------------------------------------------------------ helpers
export function impactOf(scn, ap) {
  if (ap.kind !== 'meter') return 0;
  const m = meterOf(scn, ap.id);
  return (ap.delta / (m.max - m.min)) * (m.higherIsBetter ? 1 : -1);
}
function fmtVal(def, v) { return v === null || v === undefined ? '—' : (Math.round(v * 10 ** (def.decimals ?? 0)) / 10 ** (def.decimals ?? 0)).toFixed(def.decimals ?? 0); }
export function thresholdText(scn, a) {
  const def = a.meter ? meterOf(scn, a.meter) : signalOf(scn, a.signal);
  return `${a.direction === 'above' ? 'above' : 'below'} ${fmtVal(def, a.threshold)}${def.unit && def.unit.length < 4 ? def.unit : ' ' + def.unit}`;
}

// ------------------------------------------------------------------ summary
export function buildSummary(scn, finalState, playerPath) {
  const you = { path: playerPath, state: finalState, score: score(scn, finalState.meters) };
  const best = bestPath(scn);
  let other;
  if (!samePath(best, playerPath)) other = { label: 'Best path the search found', note: 'Greedy search: each turn, the moves that end with the highest score if nothing else is done.', path: best };
  else if (scn.proposedPath && !samePath(scn.proposedPath, playerPath)) other = { label: 'The move as proposed', note: 'Your path is the best the search found; compared with the proposal as written.', path: scn.proposedPath };
  else {
    const minimal = []; let s = createGame(scn);
    while (s.turn <= scn.decision.turns) { const sel = selections(scn, s)[0] || []; minimal.push(sel); s = playTurn(scn, s, sel).state; }
    other = { label: 'Decision only, no other moves', note: 'Your path is the best the search found; compared with making only the decision.', path: minimal };
  }
  other.state = simulatePath(scn, other.path);
  other.score = score(scn, other.state.meters);

  return {
    you, other,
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

function surprises(scn, s) {
  const out = [];
  // 1. Scenario-authored insights whose condition holds at the end.
  for (const x of scn.insights || []) if (test(x.when, s)) out.push({ title: x.title, line: x.line || '', detail: x.detail || '', facts: x.facts || [], weight: 10 + (x.priority || 0) });
  // 2. Generic: tripwires that broke.
  for (const h of s.history) {
    for (const al of [...h.alerts, ...h.eventAlerts]) {
      if (!al.assumption) continue;
      const a = scn.assumptions.find((x) => x.id === al.assumption);
      const def = a.meter ? meterOf(scn, a.meter) : signalOf(scn, a.signal);
      out.push({
        title: `${def.name} broke a tripwire in ${turnLabel(scn, h.turn)}`,
        line: `${a.statement}`,
        detail: `Threshold: ${thresholdText(scn, a)}. Value: ${fmtVal(def, al.value)}. Decision affected: ${a.decision || 'not recorded'}. Owner: ${a.owner || 'no owner recorded'}.${a.recordedStatus ? ` The record said: "${a.recordedStatus}".` : ''}`,
        facts: a.facts, weight: al.kind === 'already' ? 3 : al.level === 'red' ? 6 : 5,
      });
    }
  }
  // 3. Generic: the single most damaging reaction and event.
  let worst = null;
  for (const h of s.history) for (const c of h.cards) {
    const imp = (c.applied || []).reduce((a, ap) => a + impactOf(scn, ap), 0);
    if (!worst || imp < worst.imp) worst = { imp, c, h };
  }
  if (worst && worst.imp < 0) {
    const a = actorOf(scn, worst.c.actor);
    out.push({ title: `${a.name} hurt more than expected`, line: `"${worst.c.quote}"`, detail: `${turnLabel(scn, worst.h.turn)}: ${(worst.c.applied || []).map((ap) => `${meterOf(scn, ap.id)?.name || ap.id} ${ap.delta > 0 ? '+' : ''}${fmtVal(meterOf(scn, ap.id) || { decimals: 1 }, ap.delta)}`).join(', ')}. ${worst.c.detail || ''}`, facts: worst.c.facts || [], weight: 4 });
  }
  for (const h of s.history) for (const e of h.events) {
    const imp = e.applied.reduce((a, ap) => a + impactOf(scn, ap), 0);
    if (imp < -0.02) out.push({ title: `${e.name}`, line: e.summary || '', detail: e.description || '', facts: e.facts, weight: 4 + Math.min(3, -imp * 20) });
  }
  // 4. Generic: signal tripwires that never fired although events changed the world.
  for (const a of scn.assumptions.filter((x) => x.signal)) {
    const v = s.signals[a.signal];
    const fired = a.direction === 'above' ? v > a.threshold : v < a.threshold;
    const moved = v !== s.startSignals[a.signal];
    if (!fired && moved) out.push({ title: `The ${signalOf(scn, a.signal).name.toLowerCase()} tripwire never fired`, line: `It moved to ${fmtVal(signalOf(scn, a.signal), v)} but the rule waits for ${thresholdText(scn, a)}.`, detail: a.statement, facts: a.facts, weight: 3.5 });
  }
  // 5. Generic: assumptions nobody owns.
  const unowned = scn.assumptions.filter((a) => !a.owner);
  if (unowned.length) out.push({ title: `${unowned.length} assumption${unowned.length > 1 ? 's have' : ' has'} no owner`, line: 'Nobody is charged with saying when it breaks.', detail: unowned.map((a) => a.statement).join(' · '), facts: unowned.flatMap((a) => a.facts), weight: 2 });

  // Keep the three strongest, one per title.
  const seen = new Set();
  return out.sort((a, b) => b.weight - a.weight).filter((x) => (seen.has(x.title) ? false : seen.add(x.title))).slice(0, 3);
}

function signalsToWatch(scn, s) {
  return scn.assumptions.map((a) => {
    const def = a.meter ? meterOf(scn, a.meter) : signalOf(scn, a.signal);
    const v = a.meter ? s.meters[a.meter] : s.signals[a.signal];
    const fired = a.direction === 'above' ? v > a.threshold : v < a.threshold;
    return { name: def.name, statement: a.statement, threshold: thresholdText(scn, a), value: `${fmtVal(def, v)} ${def.unit}`.trim(), fired, owner: a.owner || 'No owner', facts: a.facts, decision: a.decision || '' };
  });
}

function decisionPoints(scn, s) {
  const out = (scn.decisionPoints || []).map((x) => ({ ...x, facts: x.facts || [] }));
  for (const m of scn.moves) if (m.turns && !m.alternative && m.turns.length === 1) out.push({ when: turnLabel(scn, m.turns[0]), what: `Last chance to play "${m.name}".`, facts: m.facts });
  for (const h of s.history) {
    for (const al of h.alerts.filter((x) => x.assumption && x.kind === 'crossed')) {
      const a = scn.assumptions.find((x) => x.id === al.assumption);
      out.push({ when: turnLabel(scn, h.turn), what: `Revisit ${a.decision || 'the linked decision'}: ${a.statement}`, facts: a.facts });
    }
    for (const e of h.events) out.push({ when: `End of ${turnLabel(scn, h.turn)}`, what: `Be ready for: ${e.name}.`, facts: e.facts });
  }
  const seen = new Set();
  return out.filter((x) => (seen.has(x.when + x.what) ? false : seen.add(x.when + x.what))).slice(0, 10);
}

export { band };
