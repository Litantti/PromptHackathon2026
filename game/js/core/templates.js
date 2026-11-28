// core/templates.js: generic, offline reaction templates for any company.
// Keyed by actor type × move category × state of the meter the actor watches ("ok" or "low" = amber/red).
// Each template: quote (≤ ~12 words, placeholders {company} {actor} {move} {meter}), impact (+1 good for the
// company, −1 bad, 0 = no reaction), size (1 or 2 steps of LIMITS.genericStepPct of the meter's range),
// and optionally the meter role it hits. Effects are deterministic and clamped in engine.js.

export const ACTOR_TYPES = ['competitor', 'customer', 'regulator', 'partner', 'employees', 'sales', 'operations', 'finance', 'other'];
export const MOVE_CATEGORIES = ['decision', 'pricing', 'growth', 'service', 'operations', 'people', 'partner', 'cost', 'other'];
export const METER_ROLES = ['customer', 'market', 'finance', 'cash', 'operations', 'people', 'growth'];

// Which meter role an actor type watches by default (falls back along the list).
export const TYPE_ROLES = {
  competitor: ['market', 'growth', 'customer'],
  customer: ['customer', 'market', 'growth'],
  regulator: ['finance', 'operations', 'cash'],
  partner: ['growth', 'market', 'finance'],
  employees: ['people', 'operations'],
  sales: ['growth', 'people', 'market'],
  operations: ['operations', 'people'],
  finance: ['cash', 'finance'],
  other: ['growth', 'finance'],
};

const T = {
  competitor: {
    pricing: { ok: { quote: 'We will answer {move} with our own pricing.', impact: -1, size: 1 },
      low: { quote: 'Their customers are unhappy. We go after them now.', impact: -1, size: 2 } },
    growth: { ok: { quote: '{company} is coming for our accounts. We defend.', impact: -1, size: 1 },
      low: { quote: 'They look stretched. Time to take share.', impact: -1, size: 2 } },
    decision: { ok: { quote: 'We saw {move}. We will make it expensive for them.', impact: -1, size: 1 } },
    partner: { ok: { quote: 'We will court the same partners with better terms.', impact: -1, size: 1 } },
    cost: { low: { quote: 'Their cutbacks show. We poach unhappy customers.', impact: -1, size: 1 } },
  },
  customer: {
    pricing: { ok: { quote: 'We will pay, but we are looking around.', impact: -1, size: 1 },
      low: { quote: 'That is the last straw. We are switching.', impact: -1, size: 2 } },
    service: { ok: { quote: 'Good service keeps us loyal.', impact: 1, size: 1 },
      low: { quote: 'Finally someone listens. We stay, for now.', impact: 1, size: 1 } },
    decision: { low: { quote: 'You chase new things while our issues stay open.', impact: -1, size: 1 } },
    growth: { low: { quote: 'You expand while our issues stay open.', impact: -1, size: 1 } },
    cost: { ok: { quote: 'We notice slower answers and longer waits.', impact: -1, size: 1 } },
    operations: { ok: { quote: 'Faster delivery is welcome.', impact: 1, size: 1 } },
  },
  regulator: {
    growth: { ok: { quote: 'New entrants get a compliance review first.', impact: -1, size: 1 } },
    decision: { ok: { quote: 'We will review {move} before it goes live.', impact: -1, size: 1 } },
    pricing: { low: { quote: 'Sharp price moves draw consumer-protection questions.', impact: -1, size: 1 } },
  },
  partner: {
    pricing: { ok: { quote: 'We take the customer calls. Support us on {move}.', impact: -1, size: 1 } },
    growth: { low: { quote: 'We need better terms to keep pushing your products.', impact: -1, size: 1 } },
    decision: { low: { quote: 'Where does {move} leave our partnership?', impact: -1, size: 1 } },
    partner: { ok: { quote: 'A better deal earns our full effort.', impact: 1, size: 1 } },
    cost: { ok: { quote: 'Cuts to our support budget slow everything.', impact: -1, size: 1 } },
  },
  employees: {
    people: { ok: { quote: 'This helps. People feel heard.', impact: 1, size: 1 },
      low: { quote: 'Late, but it helps.', impact: 1, size: 1 } },
    cost: { ok: { quote: 'Another cost cut. Morale takes a hit.', impact: -1, size: 1 },
      low: { quote: 'People are updating their CVs.', impact: -1, size: 2 } },
    growth: { ok: { quote: 'Exciting, but who does the extra work?', impact: -1, size: 1 },
      low: { quote: 'We are already stretched. This breaks the team.', impact: -1, size: 2 } },
    decision: { low: { quote: 'Nobody asked us. The team is already stretched.', impact: -1, size: 1 } },
    operations: { ok: { quote: 'More hands, finally.', impact: 1, size: 1 } },
  },
  sales: {
    pricing: { ok: { quote: 'Harder to close at the new price.', impact: -1, size: 1 },
      low: { quote: 'Pipeline is slipping. Give us room to negotiate.', impact: -1, size: 2 } },
    growth: { ok: { quote: 'We chase it if our targets reward it.', impact: 1, size: 1 } },
    decision: { ok: { quote: 'Tell us how {move} changes our targets.', impact: -1, size: 1 } },
    people: { ok: { quote: 'Clear targets, clear pay. We are in.', impact: 1, size: 1 } },
  },
  operations: {
    growth: { ok: { quote: 'More volume on the same capacity means delays.', impact: -1, size: 1 },
      low: { quote: 'We are already short. Orders will slip.', impact: -1, size: 2 } },
    decision: { low: { quote: 'We cannot absorb {move} at current capacity.', impact: -1, size: 1 } },
    operations: { ok: { quote: 'This gives us the capacity we need.', impact: 1, size: 1 } },
    cost: { ok: { quote: 'Fewer people, same output target. Risky.', impact: -1, size: 1 } },
    service: { ok: { quote: 'The service push pulls people off other work.', impact: -1, size: 1 } },
  },
  finance: {
    decision: { low: { quote: 'Money is tight. I will slow approvals.', impact: -1, size: 1 } },
    growth: { low: { quote: 'Cash is tight. I will slow approvals.', impact: -1, size: 1 } },
    cost: { ok: { quote: 'Savings help the numbers.', impact: 1, size: 1 } },
    pricing: { ok: { quote: 'Better price, better margin, if volume holds.', impact: 1, size: 1, role: 'finance' } },
    service: { ok: { quote: 'Discounts cost margin. Keep them targeted.', impact: -1, size: 1, role: 'finance' } },
  },
  other: {},
};

// Placeholder filling.
export function fillTemplate(text, vars) {
  return text.replace(/\{(\w+)\}/g, (_, k) => (k in vars ? vars[k] : `{${k}}`));
}

export function watchedMeter(scn, actor, role) {
  if (actor.watches && scn.meters.some((m) => m.id === actor.watches) && !role) return scn.meters.find((m) => m.id === actor.watches);
  const roles = role ? [role, ...(TYPE_ROLES[actor.type] || [])] : TYPE_ROLES[actor.type] || TYPE_ROLES.other;
  for (const r of roles) { const m = scn.meters.find((x) => x.role === r); if (m) return m; }
  return scn.meters[0];
}

import { LIMITS } from './limits.js';
const STEP = LIMITS.genericStepPct;
function bandLow(m, v) {
  const worse = (a, b) => (m.higherIsBetter ? a < b : a > b);
  const th = m.amber ?? m.red;
  return th !== undefined && th !== null && worse(v, th);
}

export function templateReaction(scn, w, actor) {
  const table = T[actor.type] || {};
  for (const id of w.now || []) {
    const move = scn.moves.find((m) => m.id === id);
    const cat = MOVE_CATEGORIES.includes(move.category) ? move.category : 'other';
    const entry = table[cat];
    if (!entry) continue;
    const base = watchedMeter(scn, actor);
    const state = bandLow(base, w.meters[base.id]) ? 'low' : 'ok';
    const tpl = entry[state] || entry.ok;
    if (!tpl || !tpl.impact) continue;
    const m = tpl.role ? watchedMeter(scn, actor, tpl.role) : base;
    const step = STEP * tpl.size * (m.max - m.min);
    const delta = tpl.impact * step * (m.higherIsBetter ? 1 : -1);
    const vars = { company: scn.company.name, actor: actor.name, move: move.name, meter: m.name };
    return {
      actor: actor.id,
      quote: fillTemplate(tpl.quote, vars),
      detail: `Generic ${actor.type} reaction to a ${cat} move (${move.name}). ${m.name} looked ${state === 'low' ? 'weak (amber or red)' : 'healthy'}, `
        + `so the template moves it ${tpl.impact > 0 ? 'up' : 'down'} ${tpl.size} step${tpl.size > 1 ? 's' : ''} of ${STEP * 100}% of its range.`
        + (actor.goal ? ` Their goal: ${actor.goal}.` : ''),
      effects: [{ meter: m.id, delta, label: `${actor.name} reacts to ${move.name}` }],
      facts: [...(move.facts || []), ...(actor.facts || [])],
      source: 'template',
      template: `${actor.type}.${cat}.${state}`,
    };
  }
  return null;
}

// ------------------------------------------------------------------ state reactions
// Used when a turn would otherwise have fewer than two reactions (e.g. no moves played):
// an actor whose watched meter is weak reacts to that (impact −1, the spiral); otherwise a short
// "watching" line with no effect, so every quarter shows how the world is reading the situation.
const STATE = {
  competitor: { low: 'Weakness spotted. We go after their customers.', ok: 'We are watching how {decision} plays out.' },
  customer: { low: 'Things keep slipping. We are reviewing options.', ok: 'So far so good. We watch price and service.' },
  regulator: { low: 'Complaints are piling up. We are taking a look.', ok: 'Nothing for us to act on yet.' },
  partner: { low: 'Our side of the deal is getting worse.', ok: 'Business as usual for now.' },
  employees: { low: 'People are tired. Some are looking elsewhere.', ok: 'The team is getting on with it.' },
  sales: { low: 'Deals are stalling. We need help.', ok: 'Pipeline is steady.' },
  operations: { low: 'We are short. Something has to give.', ok: 'Running at plan.' },
  finance: { low: 'Numbers are off plan. I am tightening approvals.', ok: 'Spend is on plan.' },
  other: { low: 'This is getting worse.', ok: 'Watching.' },
};
export function stateReaction(scn, w, actor) {
  const m = watchedMeter(scn, actor);
  const low = bandLow(m, w.meters[m.id]);
  const t = STATE[actor.type] || STATE.other;
  const alt = (scn.decision.alternatives || []).find((a) => a.id === w.alternative);
  const vars = { company: scn.company.name, actor: actor.name, meter: m.name, decision: alt ? `"${alt.name}"` : 'the plan' };
  const delta = low ? -STEP * (m.max - m.min) * (m.higherIsBetter ? 1 : -1) : 0;
  return {
    actor: actor.id, quote: fillTemplate(low ? t.low : t.ok, vars),
    detail: low ? `${m.name} is in the amber or red zone, so ${actor.name} reacts to the situation itself: a one-step (${STEP * 100}% of range) move the wrong way. Left alone, weak meters tend to get weaker.`
      : `${actor.name} has no specific reason to act this turn.${actor.goal ? ` Their goal: ${actor.goal}.` : ''}`,
    effects: low ? [{ meter: m.id, delta, label: `${actor.name}: ${m.name} is weak` }] : [],
    facts: actor.facts || [], source: 'template', template: `${actor.type}.state.${low ? 'low' : 'ok'}`,
  };
}
