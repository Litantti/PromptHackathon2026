// core/guide_context.js: the game record the Guide reads. No DOM.
// Only what the player can already see on screen: decisions, each actor's move with its stated reason, meters, news,
// tripwires and (at the end) the board summary. No rule tables and no actor's private facts.
import { meterOf, signalOf, agentOf, roundLabel } from './base.js';
import { currentDecision, isOver, score, optionById } from './engine.js';
import { valueText, thresholdText } from './summary.js';

const round = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
const DECIDED_BY = {
  ai: 'its own AI agent', cache: 'a saved AI run', rules: 'its rule table', template: 'a generic rule',
  'rules-fallback': 'its rule table (the AI reply was unusable)',
};

// "+2.5 pts", "−40 h/wk", "−0.5 EUR M", "+5"
function deltaText(def, delta) {
  const d = def.decimals ?? 1;
  const n = round(Math.abs(delta), d).toFixed(d);
  const sign = delta > 0 ? '+' : delta < 0 ? '−' : '±';
  const u = def.unit === '%' ? ' pts' : def.unit && !def.unit.startsWith('/') ? ` ${def.unit}` : '';
  return `${sign}${n}${u}`;
}
function effectText(scn, meter, delta) {
  const def = meterOf(scn, meter);
  return def ? `${def.name} ${deltaText(def, delta)}` : `${meter} ${delta}`;
}
function appliedText(scn, ap) {
  const def = ap.kind === 'meter' ? meterOf(scn, ap.id) : signalOf(scn, ap.id);
  if (!def) return '';
  return `${def.name} ${valueText(def, ap.before)} → ${valueText(def, ap.after)}`;
}
const actorName = (scn, id) => { const a = agentOf(scn, id); return a ? a.short || a.name : id; };

function alertText(scn, al) {
  if (al.assumption) {
    const a = scn.assumptions.find((x) => x.id === al.assumption);
    if (!a) return '';
    const def = a.meter ? meterOf(scn, a.meter) : signalOf(scn, a.signal);
    const when = al.kind === 'already' ? 'was already past the line when the game started' : 'crossed the line this quarter';
    return `${def.name} ${thresholdText(scn, a)} (now ${valueText(def, al.value)}): ${when}. Assumption: ${a.statement} Owner: ${a.owner || 'no owner'}.`;
  }
  const m = meterOf(scn, al.meter);
  return m ? `${m.name} went into the red (${valueText(m, al.value)}).` : '';
}

function roundRecord(scn, h) {
  return {
    quarter: roundLabel(scn, h.round),
    decision: {
      question: h.decision.question, chosen: h.option.name, whatItDoes: h.option.summary || '',
      notChosen: h.decision.options.filter((o) => o.id !== h.optionId).map((o) => o.name),
    },
    newsAtStart: (h.startEvents || []).map((e) => ({ news: e.name, summary: e.summary || '' })),
    directEffects: [...(h.carried || []), ...(h.decisionApplied || [])].map((ap) => appliedText(scn, ap)).filter(Boolean),
    actors: (h.actions || []).map((a) => ({
      actor: actorName(scn, a.agent), side: agentOf(scn, a.agent)?.side || '', move: a.leverName, headline: a.headline, quote: a.quote,
      whyItServesThem: a.why, reactingTo: a.reactsTo.map((x) => (x === 'player' ? 'your decision' : actorName(scn, x))),
      effects: a.effects.map((e) => effectText(scn, e.meter, e.delta)), decidedBy: DECIDED_BY[a.source] || a.source,
    })),
    knockOnRules: (h.worldRules || []).map((f) => ({ rule: f.label, what: f.text, effects: (f.effects || []).filter((e) => e.meter && e.delta !== undefined).map((e) => effectText(scn, e.meter, e.delta)) })),
    newsAtEnd: (h.events || []).map((e) => ({ news: e.name, summary: e.summary || '', effects: (e.applied || []).map((ap) => appliedText(scn, ap)).filter(Boolean) })),
    meters: scn.meters.map((m) => ({ meter: m.name, from: valueText(m, h.metersStart[m.id]), to: valueText(m, h.metersEnd[m.id]) })).filter((x) => x.from !== x.to),
    tripwires: [...(h.alerts || []), ...(h.eventAlerts || [])].map((al) => alertText(scn, al)).filter(Boolean),
    biggestCauses: (h.situation?.because || []).map((b) => `${actorName(scn, b.agent)}: ${b.text}${b.meter ? ` (${effectText(scn, b.meter, b.delta)})` : ''}`),
    actorMoods: scn.agents.map((a) => ({ actor: actorName(scn, a.id), before: h.agentScores[a.id].before, after: h.agentScores[a.id].after })),
  };
}

function boardSummary(scn, d) {
  const names = (path) => path.map((id) => optionById(scn, id)?.name || id);
  return {
    yourScore: d.you.score.total, yourPath: names(d.you.path),
    alternative: { label: d.other.label, score: d.other.score.total, path: d.other.names, note: d.other.note },
    wherePathsPart: d.divergence ? { quarter: d.divergence.round, you: d.divergence.yours, alternative: d.divergence.theirs,
      alternativeEndsBetterOn: d.divergence.better.map((m) => m.name), yourPathEndsBetterOn: d.divergence.worse.map((m) => m.name) } : null,
    worstChainReaction: d.chain ? { what: d.chain.label, after: d.chain.option, steps: d.chain.steps.map((x) => `${actorName(scn, x.agent)}: ${x.headline} (why: ${x.why})`), knockOn: d.chain.world.map((w) => `${w.label}: ${w.text}`) } : null,
    gainedMostAtYourExpense: d.winner.top ? { actor: actorName(scn, d.winner.top.id), mood: `${d.winner.top.start} → ${d.winner.top.end}`, biggestMove: d.winner.top.move ? `${d.winner.top.move.round}: ${d.winner.top.move.headline}` : '' } : null,
    surprises: d.surprises.map((x) => `${x.title}: ${x.line}`),
    signalsToWatch: d.signals.map((x) => ({ signal: x.name, revisitWhen: x.threshold, endValue: x.value, tripped: x.fired, owner: x.owner })),
    decisionPoints: d.decisions.map((x) => `${x.when}: ${x.what}`),
    scoreFormula: d.formula,
  };
}

// summary: the object from buildSummary() once the game is over (optional).
export function guideContext(scn, state, { summary = null } = {}) {
  const b = scn.company.brief || {};
  const out = {
    company: { name: scn.company.name, description: scn.company.description || '', situation: (b.story || []).join(' '), playerRole: b.task || '' },
    question: scn.decision.question, horizon: scn.decision.horizon || '', quarters: scn.decision.roundLabels,
    actors: scn.agents.map((a) => ({
      actor: actorName(scn, a.id), fullName: a.name, side: a.side, objective: a.objective,
      caresAbout: (a.cares || []).map((c) => `${meterOf(scn, c.meter)?.name || c.meter} (${c.wants === 'down' ? 'wants it down' : 'wants it up'})`),
    })),
    meters: scn.meters.map((m) => ({
      meter: m.name, start: valueText(m, state.startMeters[m.id]), now: valueText(m, state.meters[m.id]), healthy: valueText(m, m.good),
      redLine: m.red !== undefined ? `${m.higherIsBetter ? 'below' : 'above'} ${valueText(m, m.red)}` : '', meaning: m.explanation || '',
    })),
    signals: (scn.signals || []).map((x) => ({ signal: x.name, start: valueText(x, state.startSignals[x.id]), now: valueText(x, state.signals[x.id]) })),
    tripwires: (scn.assumptions || []).map((a) => ({ assumption: a.statement, revisitWhen: thresholdText(scn, a), owner: a.owner || 'no owner' })),
    quartersPlayed: state.history.map((h) => roundRecord(scn, h)),
    scoreNow: `${score(scn, state.meters).total}/100`,
  };
  if (!isOver(scn, state)) {
    const d = currentDecision(scn, state);
    out.decisionNow = {
      quarter: roundLabel(scn, state.round), question: d.question,
      cards: d.options.map((o) => ({ card: o.name, whatItDoes: o.summary || '', cost: o.cost || '', likelyPushbackFrom: (o.pushback || []).map((id) => actorName(scn, id)), newThisQuarter: !!o.isNew })),
    };
  }
  if (summary) out.boardSummary = boardSummary(scn, summary);
  return out;
}

// Up to three follow-up questions worth asking after a quarter (or at the end).
export function suggestedQuestions(scn, state, final = false) {
  const h = state.history[state.history.length - 1];
  const out = [];
  if (h) {
    const worst = [...(h.situation?.moved || [])].sort((a, b) => a.impact - b.impact)[0];
    if (worst && worst.impact < 0) out.push(`Why did ${meterOf(scn, worst.id).name} ${worst.delta < 0 ? 'fall' : 'rise'}?`);
    const gains = scn.agents.map((a) => ({ id: a.id, g: h.agentScores[a.id].after - h.agentScores[a.id].before })).sort((a, b) => b.g - a.g);
    if (gains[0] && gains[0].g > 0) out.push(`What did ${actorName(scn, gains[0].id)} get out of this?`);
  }
  out.push(final || isOver(scn, state) ? 'What would you do differently next time?' : 'What should we weigh before the next card?');
  return out.slice(0, 3);
}
