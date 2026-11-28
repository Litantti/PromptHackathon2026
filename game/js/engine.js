// engine.js: turns rule outcomes into reaction cards, runs whole paths, and builds the debrief.
// Pure module (no DOM). Reaction TEXT comes from data/reactions.json; every number in it is a
// {placeholder} filled here from facts.json or the simulation.
//
// getReactions(state, moves, turn) is the single seam to replace with live AI later (see llmReactions).

import {
  f, fact, R, TURNS, resolveTurn, resolveEvent, initialState, score, moveDef, trailingLop, ppName,
  meterDefs, alignmentBreakdown,
} from './rules.js';

let REACT = null;
export function loadReactions(json) { REACT = json; }

export const ACTOR_ORDER = [
  'us_trade', 'harbor_ridge', 'pp_customers', 'us_competitors', 'sea_competitor',
  'sales_director', 'singapore', 'coo_brno', 'lifecycle', 'cfo',
];

// ------------------------------------------------------------------ formatting (display only)
export const fmt = {
  eur: (v) => Math.round(v).toLocaleString('en-US'),
  m: (v, d = 2) => (Math.round(v * 10 ** d) / 10 ** d).toFixed(d),
  n0: (v) => String(Math.round(v)),
  n1: (v) => (Math.round(v * 10) / 10).toFixed(1),
  pct: (v, d = 0) => (Math.round(v * 10 ** d) / 10 ** d).toFixed(d),
  date: (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  },
};
const fill = (tpl, vars) => tpl.replace(/\{(\w+)\}/g, (_, k) => {
  if (!(k in vars)) throw new Error('Missing placeholder value: ' + k);
  return vars[k];
});
const joinAnd = (xs) => (xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1]);

// ------------------------------------------------------------------ vars available to every template
function baseVars(state, sim) {
  const pps = ['C0006', 'C0017', 'C0045', 'C0059'];
  const ppDates = pps.map((c) => `${ppName(c).split(' ').slice(0, 2).join(' ')} ${fmt.date(f('pp.' + c))}`);
  const tg = fact('evt.tallgrass_8wk').label.match(/(\d+)-week/);
  const lop = trailingLop(state.hidden.lop);
  const v = {
    tariff: f('tariff.sep_current'), prob: fmt.n0(state.hidden.prob), duty_th: f('duty.threshold'), prob_th: f('prob.threshold'),
    lop: fmt.n1(lop), lop_th: f('lop.threshold'), duty_ind: fmt.n1(state.hidden.dutyIndicator),
    deal_date: fmt.date(R.DEAL_EFFECTIVE), deal_duty: f('tariff.sep_previous'),
    sur: f(R.SURCHARGE_FACT), pp_count: f('orders.pp_count'), n_orders: f('orders.count'),
    pp_dates: joinAnd(ppDates), rebate_pct: f('hr.rebate_pct'), commission: fmt.n0(state.hidden.commission),
    hr_pts: sim?.flags?.hrRenegPts ?? R.HR_RENEG_COMMISSION_PTS, rebate_eur: fmt.eur(sim?.flags?.rebate ?? 0),
    price_gap: fmt.n1(f('price.us_vs_local') - 100), tg_weeks: tg ? tg[1] : '', lt_losses: f('pipe.leadtime_since_tallgrass'),
    slipped_n: state.hidden.slipped.length, sea_comp_date: fmt.date(f('evt.sea_competitor')), sea_abs: fmt.n1(f('mkt.sea_abs_growth')),
    bonus_w: f('inc.sales_bonus_us_weight'), accel: f('inc.accelerator_x'), align: state.meters.alignment ?? '—',
    sg_hc: f('hc.singapore_latest'), sg_low: f('hc.singapore_low'), no_comm: f('inc.sea_no_commission_months'), line1: f('budget.line1'),
    brno_recorded: f('brno.recorded_reading'), brno_actual: f('brno.latest_actual_hours'), brno_week: fmt.date(f('brno.latest_actual_week')),
    brno_weeks: f('brno.weeks_below'), brno_days: f('brno.days_since_reading'), brno_cap: fmt.n0(state.meters.brno),
    brno_need: fmt.n0(state.hidden.brnoNeed), brno_gap: fmt.n0(Math.max(0, state.hidden.brnoNeed - state.meters.brno)),
    last_ship: fmt.date(fact('orders.count').rows.map((o) => o.ship).sort().slice(-1)[0]),
    temps: R.TEMP_FITTERS, ot: R.FIX_OVERTIME_H, onboard: R.ONBOARD_WEEKS, fix_cost: fmt.m(R.BRNO_FIX_COST_EURM),
    disc: R.RENEWAL_DISCOUNT_PCT, margin: fmt.n1(state.meters.margin), m5: f('orders.margin_5'), hold_th: f('tariff.hold_threshold'),
    unowned: f('asm.unowned_count'),
  };
  // q3_lapsed / q3_due straight from the fact note ("3 of 19.")
  const qm = fact('ren.discount_lapse_rate').note.match(/(\d+) of (\d+)/);
  v.q3_lapsed = qm[1]; v.q3_due = qm[2];
  if (sim?.renewal) {
    const r = sim.renewal;
    v.ren_due = r.N; v.ren_renewed = r.N - r.baseLapses - r.ppLapsed.length; v.ren_rate = fmt.n0(r.rate);
    v.ren_lost = fmt.eur(r.lostEur); v.disc_cost = fmt.m((r.V * R.RENEWAL_DISCOUNT_PCT) / 100 / 1e6);
    v.lapsed_names = joinAnd(r.ppLapsed.map(ppName));
    v.lapsed_value = fmt.eur(r.ppLapsed.reduce((a, c) => a + fact('pp.' + c).service_value, 0));
    v.renewed_names = joinAnd(r.ppRenewed.map(ppName));
  }
  const turnEnd = TURNS[Math.min(state.turn, 3) - 1].months.slice(-1)[0];
  const pending = ['C0045', 'C0059'].filter((c) => !state.hidden.lapsed.includes(c) && f('pp.' + c).slice(0, 7) > turnEnd);
  v.pp_next = pending.length ? joinAnd(pending.map((c) => `${ppName(c)} ${fmt.date(f('pp.' + c))}`)) : 'none left this year';
  return v;
}

// ------------------------------------------------------------------ condition selection
// Each selector returns a condition key in reactions.json (or null: the actor stays silent unless it has effects).
function selectors(state, moves, t, sim) {
  const p = state.policy;
  const has = (id) => moves.includes(id);
  const budget = state.budget;
  const rewritten = p.incentives === 'rewritten';
  return {
    us_trade: () => (t === 1 ? 'tariff_holds' : t === 2 ? 'tariff_holds_q2' : 'deal_lands'),
    harbor_ridge: () => {
      if (has('hr_reneg')) return sim.flags.hrRenegPts ? 'reneg_price' : 'reneg_free';
      if (has('us_surcharge')) return p.pp ? 'surcharge_protected' : 'surcharge_all';
      if (sim.flags.rebate && p.hrRebate === 'growth_budget') return 'rebate_draw';
      if (t === 1 && budget === 'sea') return 'sea_budget_hold';
      if (t === 1) return 'hold';
      return null;
    },
    pp_customers: () => {
      if (sim.flags.ppLapsed) return 'lapsed';
      if (has('pp_grant')) return 'protected';
      if (sim.flags.ppRenewed) return 'renewed';
      if (p.usPricing === 'surcharge' && !p.pp) return 'simmering';
      if (t === 1) return 'hold_relief';
      return null;
    },
    us_competitors: () => {
      if (t === 2 && state.hidden.slipped.length) return 'lead_time';
      if (p.usPricing === 'surcharge') return 'undercut';
      if (t === 3 && state.hidden.deal && budget !== 'sea') return 'positioning';
      return null;
    },
    sea_competitor: () => {
      if (budget === 'us') return t === 2 ? 'quiet' : null;
      return t === 1 ? 'watching' : 'bite';
    },
    sales_director: () => {
      if (t === 3 && sim.state.hidden.pivot && !state.flags._pivotShown) return 'pivot';
      if (t === 1) {
        if (budget === 'sea') return rewritten ? 'committed_sea' : 'bonus_pulls_us';
        if (budget === 'us') return 'us_happy';
        return rewritten ? 'split_rewritten' : 'split_original';
      }
      if (t === 2 && budget === 'sea' && !rewritten) return 'drifting';
      return null;
    },
    singapore: () => {
      if (budget === 'us') return t === 1 ? 'starved' : null;
      if (rewritten) return 'hiring';
      return t === 1 ? 'no_commission' : 'stalled';
    },
    coo_brno: () => {
      if (t === 1) {
        if (has('brno_fix')) return 'fix_t1';
        if (has('us_assembly')) return 'partner_t1';
        return 'stale_record';
      }
      if (sim.effects.some((e) => e.actor === 'coo_brno' && e.key === 'margin')) return 'partner_live';
      if (state.meters.brno < state.hidden.brnoNeed) return 'still_short';
      if (p.tempFitters) return 'fix_holding';
      return null;
    },
    lifecycle: () => (p.renewals === 'discount' ? 'discount_holds' : 'list_lapses'),
    cfo: () => {
      if (t === 1) return p.usPricing === 'surcharge' ? 'surcharge_view' : 'hold_view';
      const draws = sim.effects.filter((e) => e.actor === 'cfo' && e.key === 'budget');
      if (draws.length) return 'funds_fixes';
      if (t === 2 && budget === 'sea') return 'unowned';
      return null;
    },
  };
}

// ------------------------------------------------------------------ reactions
// state: the post-turn state (state.lastTurn holds the resolveTurn result for this turn).
export function getReactions(state, moves, turn) {
  const sim = state.lastTurn;
  const vars = baseVars(state, sim);
  const sel = selectors(state, moves, turn, sim);
  const cards = [];
  for (const actor of ACTOR_ORDER) {
    const a = REACT.actors[actor];
    const effects = sim.effects.filter((e) => e.actor === actor);
    let cond = sel[actor]();
    if (!cond && !effects.length) continue;
    if (!cond) cond = actor === 'harbor_ridge' ? 'generic' : Object.keys(a.conditions)[0];
    const c = a.conditions[cond];
    if (!c) throw new Error(`No reaction text for ${actor}.${cond}`);
    const extraVars = {};
    if (actor === 'cfo') {
      const draw = sim.effects.filter((e) => e.actor === 'cfo' && e.key === 'budget').reduce((x, e) => x - e.delta, 0);
      extraVars.draw = fmt.m(draw);
      extraVars.budget_left = fmt.m(state.meters.budget);
    }
    if (actor === 'singapore') {
      const g = sim.effects.find((e) => e.actor === 'singapore' && e.key === 'seaRev');
      extraVars.sea_growth = g ? (g.delta >= 0 ? '+' : '') + fmt.n1(g.delta) : '0.0';
    }
    const v = { ...vars, ...extraVars };
    cards.push({
      actor, cond, name: a.name, side: a.side, role: a.role,
      quote: fill(c.quote, v), action: fill(c.action, v), why: c.why,
      effects: effects.map((e) => ({ ...e })),
      source: 'rules',
    });
  }
  return cards;
}

/* ------------------------------------------------------------------ live AI (not wired up yet)
 * The plan: keep every number and every meter change in rules.js; ask Claude only for the words.
 * llmReactions() would receive the same inputs as getReactions() plus the card skeletons it produced
 * (actor, effects, why-facts), and return a quote + action per card. The UI toggle
 * "Live AI — coming next" would switch main.js from getReactions() to llmReactions().
 *
 * Browser call without a build step (vanilla fetch; never ship a real key in a public page — proxy it):
 *
 * export async function llmReactions(state, moves, turn, { apiKey }) {
 *   const skeleton = getReactions(state, moves, turn);              // numbers + effects stay deterministic
 *   const facts = skeleton.flatMap((c) => c.why).map((id) => fact(id)); // only the facts the cards cite
 *   const res = await fetch('https://api.anthropic.com/v1/messages', {
 *     method: 'POST',
 *     headers: {
 *       'content-type': 'application/json',
 *       'x-api-key': apiKey,
 *       'anthropic-version': '2026-10-21',
 *       'anthropic-dangerous-direct-browser-access': 'true',
 *     },
 *     body: JSON.stringify({
 *       model: 'claude-opus-5-5',
 *       max_tokens: 16000,
 *       output_config: { effort: 'medium' },
 *       system: 'You voice the actors in a strategy simulation for Vireon. Use ONLY numbers that appear '
 *             + 'in the cards or facts given. Return JSON: [{actor, quote, action}] in the same order.',
 *       messages: [{ role: 'user', content: JSON.stringify({ turn, moves, cards: skeleton, facts }) }],
 *     }),
 *   });
 *   const msg = await res.json();
 *   if (msg.stop_reason === 'refusal') return skeleton;            // fall back to the rule text
 *   const text = msg.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
 *   const voiced = JSON.parse(text);
 *   return skeleton.map((c, i) => ({ ...c, quote: voiced[i]?.quote ?? c.quote, action: voiced[i]?.action ?? c.action, source: 'llm' }));
 * }
 */

// ------------------------------------------------------------------ events
export function eventCard(state, ev) {
  const e = REACT.events[ev.id];
  const v = baseVars(state, null);
  const x = ev.vars;
  if (ev.id === 'brno_gap' || ev.id === 'brno_gap_held') {
    Object.assign(v, {
      capq1: fmt.n0(x.capQ1), available: fmt.eur(x.available), needed: fmt.eur(f('brno.hours_needed_total')),
      n: x.slipped.length, orders: joinAnd(x.slipped.map((o) => `${o.order_id} ${o.customer}`)), value: fmt.eur(x.value), capq2: fmt.n0(x.capQ2),
    });
  }
  if (ev.id === 'tariff_deal') Object.assign(v, { prob_before: fmt.n0(x.probBefore), prob_after: fmt.n0(x.probAfter) });
  if (ev.id === 'hr_demand') Object.assign(v, { pts: x.pts, commission: fmt.n0(x.commission) });
  if (ev.id === 'tallgrass_cut') Object.assign(v, { pct: x.pct });
  return { id: ev.id, title: e.title, body: fill(e.body, v), why: e.why, effects: ev.effects, alerts: ev.alerts, tripwires: ev.tripwires };
}

// ------------------------------------------------------------------ playing a turn
// Returns everything the UI needs for one turn: cards, alerts, event, next state.
export function playTurn(state, moves) {
  const t = state.turn;
  const sim = resolveTurn(state, moves);
  const after = { ...sim.state, lastTurn: sim };
  const cards = getReactions(after, moves, t);
  if (sim.state.hidden.pivot) after.flags._pivotShown = true;
  const evr = resolveEvent(sim.state, t);
  const ev = eventCard(evr.state, evr.event);
  const next = { ...evr.state, turn: t + 1 };
  delete next.lastTurn;
  next.history = [...state.history, {
    turn: t, moves, cards, alerts: sim.alerts, event: ev, tripwires: sim.tripwires,
    metersAfterReactions: { ...sim.state.meters }, metersAfterEvent: { ...evr.state.meters },
    renewal: sim.renewal, brno: sim.brno,
  }];
  if (sim.state.hidden.pivot) next.flags._pivotShown = true;
  return { cards, alerts: sim.alerts, tripwires: sim.tripwires, event: ev, afterReactions: after, next };
}

export function simulatePath(path) {
  let s = initialState();
  for (const moves of path) s = playTurn(s, moves).next;
  return s;
}

// ------------------------------------------------------------------ paths for the debrief
export const PROPOSAL_PATH = [['budget_sea', 'us_surcharge', 'ren_list'], [], []];
export function strengthenedPath(budgetMove) {
  return [[budgetMove, 'incentives', 'brno_fix'], ['pp_grant', 'ren_discount'], ['hr_reneg']];
}
export function alternativeFor(playerPath) {
  const budgetMove = playerPath[0].find((m) => moveDef(m).group === 'Budget');
  const strong = strengthenedPath(budgetMove);
  const same = JSON.stringify(playerPath.map((x) => [...x].sort())) === JSON.stringify(strong.map((x) => [...x].sort()));
  if (same) return { label: 'The proposal as written', note: 'SEA spearhead, surcharge, list-price renewals, no further moves.', path: PROPOSAL_PATH };
  return {
    label: 'Your budget, strengthened',
    note: `Same budget card, plus: rewrite incentives and fix Brno in turn 1, protect the ${f('orders.pp_count')} and discount renewals in turn 2, move the Harbor Ridge rebate in turn 3.`,
    path: strong,
  };
}

function runSummary(s) {
  const sc = score(s.meters);
  const lapsedPP = s.hidden.lapsed.map(ppName);
  return {
    meters: s.meters, score: sc,
    seaRevQ: s.hidden.seaRev, usRevQ: s.hidden.usRev,
    seaRevBase: f('rev.sea_12m') / 4, usRevBase: f('rev.us_equipment_12m') / 4,
    serviceLost: s.hidden.serviceLostEur, lapsedPP, slipped: s.hidden.slipped.length,
    commission: s.hidden.commission, budget: s.budget,
    moves: s.history.map((h) => h.moves.map((m) => moveDef(m).title)),
  };
}

// ------------------------------------------------------------------ debrief
export function buildDebrief(playerState, playerPath) {
  const alt = alternativeFor(playerPath);
  const altState = simulatePath(alt.path);
  const you = runSummary(playerState);
  const other = runSummary(altState);
  const h = playerState.hidden;
  const fl = playerState.flags;
  const lastTrip = playerState.history[playerState.history.length - 1].event.tripwires;

  const candidates = [
    fl.alignmentRed && {
      title: 'The incentive plan pays sales to chase the US',
      body: `Team alignment ended at ${playerState.meters.alignment}/100. The sales director's bonus is ${f('inc.sales_bonus_us_weight')}% on US bookings, the ${f('inc.accelerator_x')}x accelerator pays only in North America, new SEA hires earn no commission for ${f('inc.sea_no_commission_months')} months and the executive LTI ignores Southeast Asia. The plan can only change in the December review.`,
      why: ['inc.sales_bonus', 'inc.accelerator', 'inc.sea_new_hires', 'inc.lti', 'inc.review'],
    },
    fl.brnoStale && {
      title: 'Brno was below its tripwire while the record said "Armed"',
      body: `The decision record shows ${f('brno.recorded_reading')} hours (last read ${f('brno.days_since_reading')} days ago; ${fact('brno.days_since_reading').note.split(';')[0].toLowerCase()}). The weekly sheet: ${f('brno.latest_actual_hours')} hours, below ${f('brno.threshold')} for ${f('brno.weeks_below')} weeks, against ${f('brno.required_per_week')} needed for the open orders.${h.slipped.length ? ` ${h.slipped.length} orders slipped.` : ''}`,
      why: ['brno.latest_actual_hours', 'brno.recorded_reading', 'brno.record_status', 'brno.days_since_reading', 'brno.required_per_week'],
    },
    h.lapsed.length && {
      title: 'The surcharge cost service contracts, not just goodwill',
      body: `${joinAnd(h.lapsed.map(ppName))} had asked for price protection; their service contracts came up for renewal while the surcharge was on their invoices, and lapsed: EUR ${fmt.eur(h.lapsed.reduce((a, c) => a + fact('pp.' + c).service_value, 0))} a year.`,
      why: ['pp.C0006', 'pp.C0017', 'pp.C0045', 'pp.C0059', 'evt.pp_request'],
    },
    h.deal && lastTrip.every((x) => !x.fired) && {
      title: 'The tariff deal arrived before the proposal\'s tripwires fired',
      body: `By the end of Q3 2027 the duty indicator reads ${fmt.n1(lastTrip[0].value)}% (tripwire: below ${f('duty.threshold')}%), the prediction market ${fmt.n0(lastTrip[1].value)}% (above ${f('prob.threshold')}%), lost-on-price ${fmt.n1(lastTrip[2].value)}% (below ${f('lop.threshold')}%). A deal back to ${f('tariff.sep_previous')}% can never take the duty below ${f('duty.threshold')}%.`,
      why: ['duty.threshold', 'prob.threshold', 'lop.threshold', 'tariff.sep_previous', 'lop.month_latest'],
    },
    h.slipped.length && {
      title: 'Late separators hand deals to Tallgrass',
      body: `${h.slipped.length} US orders slipped past their ship dates. ${fact('evt.tallgrass_8wk').label}; ${f('pipe.leadtime_since_tallgrass')} US deals were lost on lead time since then.`,
      why: ['evt.tallgrass_8wk', 'pipe.leadtime_since_tallgrass', 'brno.required_per_week'],
    },
    h.serviceLostEur > 0 && {
      title: 'List-price renewals keep leaking',
      body: `Holding list price lost EUR ${fmt.eur(h.serviceLostEur)} of annual service value over three quarters. In 2026-Q3, ${fact('ren.discount_lapse_rate').note.replace('.', '')} contracts asked for a discount and lapsed.`,
      why: ['ren.discount_lapse_rate', 'ren.latest_rate', 'dec.renew-service-contracts'],
    },
    playerState.budget === 'sea' && {
      title: 'Faster growth, fewer euros',
      body: `Southeast Asia grows ${f('mkt.sea_growth_pct')}% a year, the US ${f('mkt.us_growth_pct')}%, but the US adds ${f('mkt.abs_growth_ratio')}x more euros a year (EUR ${fmt.n1(f('mkt.us_abs_growth'))}M vs ${fmt.n1(f('mkt.sea_abs_growth'))}M) while Vireon's US share slides (${f('mkt.us_share_trend')}%).`,
      why: ['mkt.abs_growth_ratio', 'mkt.us_share_trend', 'mkt.sea_share_trend'],
    },
    {
      title: 'Nobody owns the proposal\'s assumptions',
      body: `All ${f('asm.unowned_count')} assumptions behind the spearhead proposal have an empty owner field, so no one is charged with saying when one breaks.`,
      why: ['asm.unowned_count', 'asm.sea-demand', 'asm.us-tariffs-stay-high', 'asm.one-market-focus'],
    },
  ].filter(Boolean);

  const signals = [
    { signal: 'Brno US assembly hours', threshold: `below ${f('brno.threshold')} h/week (read weekly, not monthly)`, now: `${f('brno.latest_actual_hours')} (week of ${fmt.date(f('brno.latest_actual_week'))})`, why: ['brno.latest_actual_hours', 'inst.brno-assembly-hours'] },
    { signal: 'US service renewals', threshold: `below ${f('ren.threshold')}%`, now: `${f('ren.latest_rate')}% in 2026-Q3; 2026-Q4: ${f('ren.q4_status')}`, why: ['ren.latest_rate', 'ren.q4_status'] },
    { signal: 'Price-protection customers\' renewal dates', threshold: 'any surcharge before these dates', now: ['C0006', 'C0017', 'C0045', 'C0059'].map((c) => `${ppName(c)} ${fmt.date(f('pp.' + c))}`).join('; '), why: ['pp.C0006', 'pp.C0017', 'pp.C0045', 'pp.C0059'] },
    { signal: 'Tariff-end probability', threshold: `above ${f('prob.threshold')}% (proposal); also any announced deal`, now: `${f('prob.latest')}% on ${fmt.date(fact('prob.latest').note)}`, why: ['prob.latest', 'prob.threshold'] },
    { signal: 'Effective US duty rate', threshold: `below ${f('duty.threshold')}% (proposal); a return to ${f('tariff.sep_previous')}% never trips it`, now: `${f('duty.latest')}%`, why: ['duty.latest', 'duty.threshold', 'tariff.sep_previous'] },
    { signal: 'Lost US deals on price (12 months)', threshold: `below ${f('lop.threshold')}% (proposal); watch the trailing figure, not one month`, now: `${f('lop.t12_latest')}% (October alone ${f('lop.month_latest')}%)`, why: ['lop.t12_latest', 'lop.month_latest'] },
    { signal: 'Harbor Ridge quarterly volume growth', threshold: 'above 0% = rebate drawn from the growth budget', now: `${f('hr.latest_q_growth')}% (latest quarter)`, why: ['hr.latest_q_growth', 'inc.hr_rebate'] },
    { signal: 'Team alignment (incentive plan vs strategy)', threshold: `below ${R.ALIGN_RED}/100 (game rule)`, now: `${playerState.meters.alignment}/100 at the end of this run`, why: ['inc.sales_bonus', 'inc.review'] },
  ];

  const decisions = [
    { when: 'December 2026', what: 'Incentive plan review: the only window to change 2027 pay before the fiscal year starts.', why: ['inc.review'] },
    { when: `Before ${fmt.date(f('pp.C0006'))}`, what: `Tariff response (hold, surcharge, US assembly) and price protection: Brindlemoor renews on ${fmt.date(f('pp.C0006'))}, Rushholt on ${fmt.date(f('pp.C0017'))} (EUR ${fmt.eur(f('pp.december_value'))} a year together).`, why: ['pp.C0006', 'pp.C0017', 'dec.hold-us-prices'] },
    { when: 'Now', what: `Brno staffing: ${f('brno.required_per_week')} h/week needed vs ${f('brno.latest_actual_hours')} actual; correct the decision record, which still says "Armed".`, why: ['brno.required_per_week', 'brno.record_status'] },
    { when: 'Before committing the EUR 6M', what: `Name owners for the ${f('asm.unowned_count')} spearhead assumptions and add a tripwire on a deal announcement, not only on the ${f('prob.threshold')}% / ${f('duty.threshold')}% levels.`, why: ['asm.unowned_count', 'prob.threshold'] },
    { when: 'Q1 2027', what: 'Who pays the Harbor Ridge growth rebate: the international growth budget or the US plan.', why: ['inc.hr_rebate'] },
    { when: `${fmt.date(f('pp.C0045'))} and ${fmt.date(f('pp.C0059'))}`, what: 'Juniper Reach Poultry and Juniper Reach Wastewater renewals: last chance to keep the four.', why: ['pp.C0045', 'pp.C0059'] },
  ];

  return {
    you, other, alt, surprises: candidates.slice(0, 3), signals, decisions,
    formula: 'Score = 20 × Σ clamp((end value − red line) ÷ (healthy value − red line), 0, 1) over the five meters',
    alignmentParts: playerState.budget ? alignmentBreakdown(playerState.budget, playerState.policy.incentives === 'rewritten') : [],
    meterDefs: meterDefs(),
  };
}
