// rules.js: the deterministic game rules. Pure functions, no DOM.
//
// Every number the game shows comes from one of two places:
//   1. a fact in data/facts.json (built from vireon-data/*.csv by build_facts.py), read with f('fact.id');
//   2. a GAME RULE constant in R below. These are modelling choices, not data, and each is documented.
// All arithmetic lives here (and in engine.js), never in the UI.

// ------------------------------------------------------------------ facts
let FACTS = {};
let FACT_LIST = [];
export function loadFacts(json) {
  FACT_LIST = json.facts;
  FACTS = Object.fromEntries(json.facts.map((x) => [x.id, x]));
}
export function f(id) {
  const x = FACTS[id];
  if (!x) throw new Error('Unknown fact id: ' + id);
  return x.value;
}
export function fact(id) {
  const x = FACTS[id];
  if (!x) throw new Error('Unknown fact id: ' + id);
  return x;
}
export function hasFact(id) { return id in FACTS; }
export function factList() { return FACT_LIST; }

// ------------------------------------------------------------------ game rules (modelling constants)
export const R = {
  WEEKS_PER_QUARTER: 13,
  // Pricing
  SURCHARGE_FACT: 'us.pump_surcharge_pct', // separator surcharge = the 12% already on the US pump list
  DUTY_ON_LIST_EX_SURCHARGE: true,         // duty is charged on list value before the surcharge (simplification)
  // Bring US final assembly forward with a US partner
  PARTNER_DUTIABLE_SHARE: 0.5,  // GAME RULE: only EU-made modules (about half of list value) pay US duty
  PARTNER_FEE_SHARE: 0.03,      // GAME RULE: partner assembly fee, 3% of list value
  PARTNER_SETUP_EURM: 0.5,      // GAME RULE: one-off qualification and tooling cost, EUR M
  PARTNER_BRNO_SHARE: 0.5,      // GAME RULE: Brno still builds the modules = half the US assembly hours
  // Brno overtime + temp fitters
  TEMP_FITTERS: 2,              // GAME RULE: replaces the two fitters who left in November
  ONBOARD_WEEKS: 4,             // GAME RULE: weeks before a temp fitter is productive
  FIX_OVERTIME_H: 30,           // GAME RULE: overtime hours a week while the card is played (recorded max is 16)
  BRNO_FIX_COST_EURM: 0.25,     // GAME RULE: temp fitters + overtime cost per quarter, EUR M
  US_SPEARHEAD_DEMAND_UPLIFT: 0.10, // GAME RULE: US spearhead raises US separator hours needed by 10%
  SPLIT_DEMAND_UPLIFT: 0.05,
  DEAL_DEMAND_UPLIFT: 0.05,     // GAME RULE: tariff deal lifts US separator demand 5% in Q3
  // Service renewals
  RENEWAL_DISCOUNT_PCT: 10,     // GAME RULE: discount offered on every renewal due that quarter
  // Price-protection customers' goodwill (hidden, 0-100)
  GOODWILL_START: 60,           // GAME RULE
  GW_SURCHARGE: -30,            // GAME RULE: per quarter their invoices carry the surcharge
  GW_PROTECT: 25,               // GAME RULE: once, when protection is granted
  GW_DISCOUNT: 10,              // GAME RULE: at renewal, when discounts are offered
  GW_SLIP: -15,                 // GAME RULE: when their own order ships late
  GW_LAPSE_BELOW: 40,           // GAME RULE: below this, the customer lets its service contract lapse
  // Harbor Ridge
  HR_RENEG_COMMISSION_PTS: 1,   // GAME RULE: price of moving the rebate off the growth budget (waived if US gets budget)
  HR_DEMAND_COMMISSION_PTS: 2,  // GAME RULE: turn-3 event if Vireon is not investing in the US as tariffs end
  // Competitors
  TALLGRASS_CUT_PCT: 3,         // GAME RULE: turn-3 event, Vireon matches a 3% US list-price cut
  SURCHARGE_VOLUME_LOSS_Q: 0.02,// GAME RULE: US volume lost per quarter while separators carry a surcharge
  SURCHARGE_PRICE_SHARE_PTS: 5, // GAME RULE: lost-on-price share rises 5 pts while separators carry a surcharge
  SLIP_VOLUME_LOSS: 0.02,       // GAME RULE: US volume lost per slipped order (lead-time losses)
  // Tariff deal (scripted event after turn 2)
  DEAL_PROB_ANNOUNCED: 62,      // GAME RULE: prediction market jumps on the announcement (ratification pending)
  DEAL_PROB_Q3: 66,             // GAME RULE: still pending at end of Q3
  DEAL_EFFECTIVE: '2027-08-01', // GAME RULE: duty back to the pre-November level ('tariff.sep_previous')
  DEAL_US_REBOUND: { sea: 0.05, split: 0.07, us: 0.09 }, // GAME RULE: US volume rebound in Q3 by budget choice
  // Growth (hidden revenue)
  SEA_LIFT_FULL_Q: 0.04,        // GAME RULE: extra SEA growth a quarter from the full EUR 6M at full execution
  US_LIFT_FULL_Q: 0.03,         // GAME RULE: extra US growth a quarter from the full EUR 6M at full execution
  RAMP: [1 / 3, 2 / 3, 1],      // GAME RULE: hires and partners ramp up over the three quarters
  SEA_COMPETITOR_BITE: 0.25,    // GAME RULE: regional competitor takes a quarter of the SEA lift from Q2
  // Team alignment
  ALIGN_AMBER: 60, ALIGN_RED: 40, // GAME RULE
  SALES_PIVOT_PENALTY: 15,      // GAME RULE: sales chases the reopening US when pay still points there
};

export const TURNS = [
  { n: 1, label: 'Q1 2027', sub: 'Decisions taken in December 2026 · covers Dec 2026 – Mar 2027', months: ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03'] },
  { n: 2, label: 'Q2 2027', sub: 'April – June 2027', months: ['2027-04', '2027-05', '2027-06'] },
  { n: 3, label: 'Q3 2027', sub: 'July – September 2027', months: ['2027-07', '2027-08', '2027-09'] },
];

// ------------------------------------------------------------------ meters
// Bands: amber = the decision's own tripwire ("revisit when"), red = the instrument's "not holding" level
// (or a documented game rule where no instrument exists).
export function meterDefs() {
  return [
    {
      id: 'margin', label: 'US margin', unit: '%', decimals: 1, min: 0, max: 40,
      start: () => f('orders.margin_15'),
      amber: f('orders.margin_10'), red: f('orders.margin_15'), good: f('orders.margin_5'),
      explain: `Margin on US separator shipments this quarter. Amber below ${f('orders.margin_10')}% (the margin at a ${f('tariff.hold_threshold')}% tariff, what the hold-prices forecast absorbs); red below the ${f('orders.margin_15')}% the tariff brief warned of.`,
      decision: 'hold-us-prices', assumption: 'us-tariff',
      factIds: ['orders.margin_5', 'orders.margin_10', 'orders.margin_15'],
    },
    {
      id: 'renewals', label: 'Service renewals', unit: '%', decimals: 0, min: 50, max: 100,
      start: () => f('ren.latest_rate'),
      amber: f('ren.threshold'), red: f('ren.red_line'), good: f('ren.best_recent'),
      explain: `Share of US service contracts due this quarter that renew. Amber below the ${f('ren.threshold')}% tripwire, red below ${f('ren.red_line')}% (instrument: not holding).`,
      decision: 'renew-service-contracts', assumption: 'renewal-rate',
      factIds: ['ren.latest_rate', 'ren.threshold', 'inst.renewals'],
    },
    {
      id: 'brno', label: 'Brno capacity', unit: 'h/wk', decimals: 0, min: 200, max: 520,
      // Starts at what the decision record believes; turn 1 replaces it with the weekly data.
      start: () => f('brno.recorded_reading'),
      amber: f('brno.threshold'), red: f('brno.red_line'), good: f('brno.full_staffed_hours'),
      explain: `Assembly hours a week Brno gives to US orders. Amber below the ${f('brno.threshold')}-hour tripwire, red below ${f('brno.red_line')} (instrument: not holding). The white marker shows hours needed.`,
      decision: 'brno-assembly', assumption: 'brno-hours',
      factIds: ['brno.recorded_reading', 'brno.latest_actual_hours', 'brno.required_per_week'],
    },
    {
      id: 'budget', label: 'Growth budget', unit: 'EUR M', decimals: 2, min: 0, max: 6,
      start: () => f('budget.total'),
      amber: f('budget.total') - f('budget.smallest_line'), red: f('budget.total') - f('budget.two_smallest_lines'), good: f('budget.total'),
      explain: `EUR M of the ${f('budget.total')} still free for the spearhead plan after unplanned draws. Amber when the smallest plan line (${f('budget.smallest_line')}) is gone, red when the two smallest (${f('budget.two_smallest_lines')}) are.`,
      decision: 'spearhead-southeast-asia', assumption: 'one-market-focus',
      factIds: ['budget.total', 'budget.smallest_line', 'inc.hr_rebate'],
    },
    {
      id: 'alignment', label: 'Team alignment', unit: '/100', decimals: 0, min: 0, max: 100,
      start: () => null, // set when the budget card is committed
      amber: R.ALIGN_AMBER, red: R.ALIGN_RED, good: 100,
      explain: `How well the 2027 incentive plan pays people for the chosen strategy: 50 + 50 × average component score (+1 rewards it, 0 neutral, −1 pulls elsewhere). Amber below ${R.ALIGN_AMBER}, red below ${R.ALIGN_RED} (game rule).`,
      decision: 'spearhead-southeast-asia', assumption: 'one-market-focus',
      factIds: ['inc.sales_bonus', 'inc.accelerator', 'inc.sea_new_hires', 'inc.lti'],
    },
  ];
}
export function meterDef(id) { return meterDefs().find((m) => m.id === id); }

const r1 = (v) => Math.round(v * 10) / 10;
export function band(id, v) {
  if (v === null || v === undefined) return 'none';
  const m = meterDef(id);
  const x = id === 'margin' ? r1(v) : v; // compare margin at the 1-decimal precision it is shown in
  if (x < m.red) return 'red';
  if (x < m.amber) return 'amber';
  return 'green';
}
export function brnoBands(s) {
  // With a US partner doing final assembly, Brno's tripwire scales with the share of hours it keeps.
  const share = s.policy.assemblyLive ? R.PARTNER_BRNO_SHARE : 1;
  return { amber: f('brno.threshold') * share, red: f('brno.red_line') * share };
}
export function bandFor(s, id, v) {
  if (id !== 'brno') return band(id, v);
  const b = brnoBands(s);
  if (v < b.red) return 'red';
  if (v < b.amber) return 'amber';
  return 'green';
}

// ------------------------------------------------------------------ incentive plan → team alignment
// Each people-facing component of incentive_plan_2027.csv scores the chosen budget:
// +1 = pays for it, 0 = neutral, −1 = pays for something else / blocks it.
export const INCENTIVE_COMPONENTS = [
  { id: 'inc.sales_bonus', short: () => `Sales director bonus: ${f('inc.sales_bonus_us_weight')}% on US bookings`, score: { sea: -1, split: 0, us: 1 }, rewritable: true },
  { id: 'inc.us_entry_bonus', short: () => 'US entry bonus for opening a US sales office', score: { sea: -1, split: 0, us: 1 }, rewritable: true },
  { id: 'inc.accelerator', short: () => `${f('inc.accelerator_x')}x accelerator only for North America`, score: { sea: -1, split: 0, us: 1 }, rewritable: true },
  { id: 'inc.sea_quotas', short: () => 'SEA flat quotas, no accelerator', score: { sea: 0, split: 0, us: 0 }, rewritable: true },
  { id: 'inc.sea_new_hires', short: () => `SEA new hires: no commission for ${f('inc.sea_no_commission_months')} months`, score: { sea: -1, split: -1, us: 0 }, rewritable: true },
  // GAME RULE: share awards need board approval, so a December rewrite cannot change the LTI.
  { id: 'inc.lti', short: () => 'Executive LTI counts only the Americas', score: { sea: -1, split: 0, us: 1 }, rewritable: false },
];
export function alignmentScore(budget, rewritten, pivot = false) {
  if (!budget) return null;
  const scores = INCENTIVE_COMPONENTS.map((c) => (rewritten && c.rewritable ? 1 : c.score[budget]));
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const v = Math.round(50 + 50 * mean) - (pivot ? R.SALES_PIVOT_PENALTY : 0);
  return Math.max(0, Math.min(100, v));
}
export function alignmentBreakdown(budget, rewritten) {
  return INCENTIVE_COMPONENTS.map((c) => ({ ...c, short: c.short(), value: rewritten && c.rewritable ? 1 : c.score[budget] }));
}

// ------------------------------------------------------------------ US separator margin
// margin = (net − cost of goods − duty − partner fee) / net, per euro of list value (matches the open orders:
// 31.0% at 5% duty, 18.0% at 15%). net = list × (1 − commission) × (1 + surcharge × surcharged share − price cut).
export function usMargin(p) {
  const c = p.commissionPct / 100;
  const k = f('orders.cogs_ratio');
  const priceFactor = 1 + (p.surchargePct / 100) * p.surchargedShare - (p.priceCutPct || 0) / 100;
  const net = (1 - c) * priceFactor;
  const partner = p.assembly === 'partner';
  const dutiable = partner ? R.PARTNER_DUTIABLE_SHARE : 1;
  const fee = partner ? R.PARTNER_FEE_SHARE : 0;
  const cost = k + (p.duty / 100) * dutiable + fee;
  return ((net - cost) / net) * 100;
}
function surchargedShare(policy) {
  if (policy.usPricing !== 'surcharge') return 0;
  return policy.pp ? 1 - f('orders.pp_share') : 1;
}
function marginParams(s) {
  return {
    commissionPct: s.hidden.commission,
    surchargePct: f(R.SURCHARGE_FACT),
    surchargedShare: surchargedShare(s.policy),
    assembly: s.policy.assemblyLive ? 'partner' : 'brno',
    duty: s.hidden.dutyQuarterAvg,
    priceCutPct: s.hidden.priceCut,
  };
}

// ------------------------------------------------------------------ moves
const eurM = (v) => 'EUR ' + v.toFixed(2).replace(/0$/, '') + 'M';
export function moveDefs() {
  const sur = f(R.SURCHARGE_FACT);
  const ppVal = f('orders.pp_value') / 1e6;
  return [
    { id: 'budget_sea', group: 'Budget', title: 'SEA spearhead (EUR 6M)', turns: [1], budget: 'sea',
      cost: `${eurM(f('budget.total'))} to the Southeast Asia plan`,
      desc: 'The sales director\'s proposal: Singapore, Jakarta and Ho Chi Minh City sales, distributors, fairs, application engineering.' },
    { id: 'budget_us', group: 'Budget', title: 'US spearhead (EUR 6M)', turns: [1], budget: 'us',
      cost: `${eurM(f('budget.total'))} to the US`,
      desc: `Back the market that adds ${f('mkt.abs_growth_ratio')}x more euros a year, despite the ${f('tariff.sep_current')}% tariff.` },
    { id: 'budget_split', group: 'Budget', title: 'Split 3M / 3M', turns: [1], budget: 'split',
      cost: `${eurM(f('budget.total') / 2)} each`,
      desc: 'Half to Southeast Asia, half to the US. Tests the proposal\'s third assumption (one market grows faster).' },
    { id: 'us_hold', group: 'US pricing', title: 'Hold US list prices', excl: ['us_surcharge'],
      cost: 'Margin absorbs the duty',
      desc: `The July 2026 decision. At ${f('tariff.sep_current')}% the separator margin is ${f('orders.margin_15')}%.` },
    { id: 'us_surcharge', group: 'US pricing', title: 'Add tariff surcharge', excl: ['us_hold'],
      cost: `${sur}% on separator invoices`,
      desc: `Same ${sur}% surcharge the pump list already carries. Restores margin; ${f('orders.pp_count')} customers asked for protection.` },
    { id: 'pp_grant', group: 'US pricing', title: 'Grant price protection to the 4', once: true,
      cost: `Surcharge waived on EUR ${ppVal.toFixed(2)}M of orders`,
      desc: 'The four customers keep list price even if a surcharge applies to the others.' },
    { id: 'brno_fix', group: 'Operations', title: 'Brno overtime + temp fitters',
      cost: `${eurM(R.BRNO_FIX_COST_EURM)} a quarter from the growth budget`,
      desc: `${R.TEMP_FITTERS} temp fitters (productive after ${R.ONBOARD_WEEKS} weeks) plus ${R.FIX_OVERTIME_H} h/week overtime this quarter.` },
    { id: 'us_assembly', group: 'Operations', title: 'Bring US final assembly forward (US partner)', once: true,
      cost: `${eurM(R.PARTNER_SETUP_EURM)} set-up + ${R.PARTNER_FEE_SHARE * 100}% partner fee`,
      desc: `Live next quarter. Only EU modules (${R.PARTNER_DUTIABLE_SHARE * 100}% of value) pay duty; Brno keeps half the US hours.` },
    { id: 'ren_discount', group: 'Service', title: 'Offer renewal discounts', excl: ['ren_list'],
      cost: `${R.RENEWAL_DISCOUNT_PCT}% off renewals due, from the growth budget`,
      desc: 'Trade margin for retention, the alternative recorded in the June decision.' },
    { id: 'ren_list', group: 'Service', title: 'Hold list price on renewals', excl: ['ren_discount'],
      cost: 'No discount',
      desc: `The June 2026 decision. Q3 renewals were ${f('ren.latest_rate')}% against a 90% tripwire.` },
    { id: 'incentives', group: 'Internal', title: 'Rewrite the 2027 incentive plan', turns: [1], once: true,
      cost: 'Only in the December review',
      desc: 'Point bonus, accelerator, quotas and new-hire commission at the chosen spearhead. The LTI needs the board.' },
    { id: 'hr_reneg', group: 'Internal', title: 'Renegotiate Harbor Ridge rebate', once: true,
      cost: `Harbor Ridge asks +${R.HR_RENEG_COMMISSION_PTS} pt commission unless the US gets budget`,
      desc: `Move the ${f('hr.rebate_pct')}% growth rebate off the international growth budget.` },
  ];
}
export function moveDef(id) { return moveDefs().find((m) => m.id === id); }

// Why a move cannot be played this turn (or null).
export function moveBlocked(s, id) {
  const m = moveDef(id);
  if (m.turns && !m.turns.includes(s.turn)) {
    if (id === 'incentives') return `Locked: the plan is "${f('inc.review')}"`;
    return 'Budget is set in turn 1';
  }
  if (m.once && s.played.includes(id)) return 'Already played';
  return null;
}
export function validateSelection(s, ids) {
  const budgets = ids.filter((i) => moveDef(i).group === 'Budget');
  const others = ids.filter((i) => moveDef(i).group !== 'Budget');
  if (s.turn === 1 && budgets.length !== 1) return 'Pick one budget card.';
  if (others.length > 2) return 'Pick at most two cards besides the budget.';
  for (const i of ids) {
    const b = moveBlocked(s, i);
    if (b) return b;
    for (const x of moveDef(i).excl || []) if (ids.includes(x)) return 'Conflicting cards selected.';
  }
  return null;
}

// ------------------------------------------------------------------ state
export function initialState() {
  const goodwill = {};
  for (const x of factList()) if (x.id.startsWith('pp.C')) goodwill[x.id.slice(3)] = R.GOODWILL_START;
  const meters = {};
  for (const m of meterDefs()) meters[m.id] = m.start();
  const lop = fact('lop.monthly_lost_avg').series.map(([month, lost, price]) => ({ month, lost, price, sim: false }));
  return {
    turn: 1,
    budget: null,
    played: [],
    policy: {
      usPricing: 'hold', pp: false, renewals: 'list', incentives: 'original', hrRebate: 'growth_budget',
      assemblyPlayedTurn: null, assemblyLive: false, tempFitters: false, tempFittersFrom: null,
    },
    hidden: {
      duty: f('tariff.sep_current'), dutyQuarterAvg: f('tariff.sep_current'), dutyIndicator: f('duty.latest'),
      prob: f('prob.latest'), commission: f('co.hr_commission_pct'), priceCut: 0,
      goodwill, seaRev: f('rev.sea_12m') / 4, usRev: f('rev.us_equipment_12m') / 4,
      usVolIdx: 1 + f('hr.latest_q_growth') / 100, deal: false, lop,
      brnoNeed: f('brno.required_per_week'), slipped: [], lapsed: [], deferredUsRev: 0,
      serviceLostEur: 0, rebatesPaid: 0, pivot: false,
    },
    meters,
    history: [],
    flags: {},
  };
}
const clone = (x) => JSON.parse(JSON.stringify(x));

// ------------------------------------------------------------------ helpers
const ppIds = () => factList().filter((x) => x.id.startsWith('pp.C')).map((x) => x.id.slice(3));
const ppName = (cid) => fact('pp.' + cid).label;
const listIds = (v) => (v ? String(v).split(',').filter(Boolean) : []);
function trailingLop(series) {
  const last = series.slice(-12);
  const lost = last.reduce((a, x) => a + x.lost, 0);
  const price = last.reduce((a, x) => a + x.price, 0);
  return (price / lost) * 100;
}
function budgetWeight(budget, market) {
  if (budget === 'split') return 0.5;
  return budget === market ? 1 : 0;
}
function brnoCapacity(s, t, playedFix) {
  const hpf = f('brno.hours_per_fitter');
  let base;
  if (t === 1) base = f('brno.latest_actual_hours'); // latest actual week, includes current overtime
  // After the fitters left, without overtime: fitters on US orders × hours per fitter − absence (current-week plan).
  else base = f('brno.plan_fitters_us') * hpf - f('brno.plan_absence');
  let temps = 0;
  if (s.policy.tempFitters) {
    const fresh = s.policy.tempFittersFrom === t;
    const productiveWeeks = fresh ? R.WEEKS_PER_QUARTER - R.ONBOARD_WEEKS : R.WEEKS_PER_QUARTER;
    temps = (R.TEMP_FITTERS * hpf * productiveWeeks) / R.WEEKS_PER_QUARTER;
  }
  const overtime = playedFix ? R.FIX_OVERTIME_H : 0;
  return base + temps + overtime;
}
function brnoNeed(s, t) {
  if (t === 1) return f('brno.required_per_week');
  let up = 0;
  if (s.budget === 'us') up += R.US_SPEARHEAD_DEMAND_UPLIFT;
  if (s.budget === 'split') up += R.SPLIT_DEMAND_UPLIFT;
  if (s.hidden.deal && t === 3) up += R.DEAL_DEMAND_UPLIFT;
  const share = s.policy.assemblyLive ? R.PARTNER_BRNO_SHARE : 1;
  return f('brno.threshold') * share * (1 + up);
}

// ------------------------------------------------------------------ one turn
// Returns { state, effects, flags, alerts, tripwires, renewal, brno, margin }.
// effects: [{ actor, key, delta, label, kind: 'meter'|'hidden', set? }], in the order they happen.
export function resolveTurn(prev, moveIds) {
  const s = clone(prev);
  const t = s.turn;
  const effects = [];
  const flags = {};
  const before = { ...s.meters };
  const eff = (actor, key, delta, label, kind = 'meter', extra = {}) => {
    if (kind === 'meter' && Math.abs(delta) < 1e-9 && !extra.set) return;
    effects.push({ actor, key, delta, label, kind, ...extra });
  };
  const has = (id) => moveIds.includes(id);
  const prevPolicy = { ...s.policy };

  // 1. Moves → policy -------------------------------------------------------
  for (const id of moveIds) {
    const m = moveDef(id);
    if (m.budget) s.budget = m.budget;
    if (id === 'us_hold') s.policy.usPricing = 'hold';
    if (id === 'us_surcharge') s.policy.usPricing = 'surcharge';
    if (id === 'pp_grant') s.policy.pp = true;
    if (id === 'ren_discount') s.policy.renewals = 'discount';
    if (id === 'ren_list') s.policy.renewals = 'list';
    if (id === 'incentives') s.policy.incentives = 'rewritten';
    if (id === 'hr_reneg') s.policy.hrRebate = 'renegotiated';
    if (id === 'us_assembly') s.policy.assemblyPlayedTurn = t;
    if (id === 'brno_fix' && !s.policy.tempFitters) { s.policy.tempFitters = true; s.policy.tempFittersFrom = t; }
  }
  s.played.push(...moveIds);
  if (s.policy.assemblyPlayedTurn && s.policy.assemblyPlayedTurn < t) s.policy.assemblyLive = true;
  const newlyLive = s.policy.assemblyLive && !prevPolicy.assemblyLive;

  // 2. Tariff for the quarter --------------------------------------------------
  if (t === 3 && s.hidden.deal) {
    // Deal duty applies from DEAL_EFFECTIVE (1 August): July at 15%, Aug and Sep at the deal rate.
    const dealDuty = f('tariff.sep_previous');
    s.hidden.duty = dealDuty;
    s.hidden.dutyQuarterAvg = (f('tariff.sep_current') + 2 * dealDuty) / 3;
    s.hidden.dutyIndicator = dealDuty;
    s.hidden.prob = R.DEAL_PROB_Q3;
  }

  // 3. US margin, attributed step by step ---------------------------------------
  const mp = marginParams(prev); // start-of-turn parameters
  let m0 = s.meters.margin;
  const stepMargin = (actor, label, change) => {
    Object.assign(mp, change);
    const m1 = usMargin(mp);
    eff(actor, 'margin', m1 - m0, label);
    m0 = m1;
  };
  if (s.policy.usPricing !== prev.policy.usPricing) {
    stepMargin('harbor_ridge', s.policy.usPricing === 'surcharge' ? `${f(R.SURCHARGE_FACT)}% surcharge on separator invoices` : 'Surcharge removed',
      { surchargedShare: s.policy.usPricing === 'surcharge' ? 1 : 0 });
  }
  if (s.policy.usPricing === 'surcharge' && s.policy.pp && (!prev.policy.pp || prev.policy.usPricing !== 'surcharge')) {
    stepMargin('pp_customers', 'Surcharge waived for the four', { surchargedShare: surchargedShare(s.policy) });
  }
  if (newlyLive) stepMargin('coo_brno', 'US partner assembly live: less duty, partner fee', { assembly: 'partner' });
  if (mp.duty !== s.hidden.dutyQuarterAvg) stepMargin('us_trade', 'Duty falls from 1 August', { duty: s.hidden.dutyQuarterAvg });
  if (has('hr_reneg')) {
    const pts = s.budget === 'sea' ? R.HR_RENEG_COMMISSION_PTS : 0;
    s.hidden.commission += pts;
    flags.hrRenegPts = pts;
    if (pts) stepMargin('harbor_ridge', `+${pts} pt commission for moving the rebate`, { commissionPct: s.hidden.commission });
  }
  s.meters.margin = m0;
  // Recompute cleanly from final parameters (guards against drift in the step attribution).
  s.meters.margin = usMargin(marginParams(s));

  // 4. Brno -----------------------------------------------------------------
  const cap = brnoCapacity(s, t, has('brno_fix'));
  if (t === 1) {
    eff('coo_brno', 'brno', f('brno.latest_actual_hours') - s.meters.brno, `Weekly data (${f('brno.latest_actual_week')}) replaces the ${f('brno.recorded_reading')} on the record`);
    s.meters.brno = f('brno.latest_actual_hours');
    if (f('brno.latest_actual_hours') < f('brno.threshold')) flags.brnoStale = true;
  }
  eff('coo_brno', 'brno', cap - s.meters.brno, has('brno_fix') ? 'Temp fitters + overtime' : 'Capacity this quarter');
  s.meters.brno = cap;
  s.hidden.brnoNeed = brnoNeed(s, t);
  if (has('brno_fix')) eff('cfo', 'budget', -R.BRNO_FIX_COST_EURM, 'Brno fix paid from the growth budget');
  else if (s.policy.tempFitters) eff('cfo', 'budget', -R.BRNO_FIX_COST_EURM, 'Temp fitters kept on, paid from the growth budget');
  if (has('us_assembly')) eff('cfo', 'budget', -R.PARTNER_SETUP_EURM, 'US partner set-up paid from the growth budget');

  // 5. Price-protection customers' goodwill ---------------------------------------
  const pps = ppIds();
  for (const cid of pps) {
    if (s.policy.usPricing === 'surcharge' && !s.policy.pp) s.hidden.goodwill[cid] += R.GW_SURCHARGE;
    if (has('pp_grant')) s.hidden.goodwill[cid] += R.GW_PROTECT;
  }

  // 6. Service renewals for this turn's window ------------------------------------
  const N = f(`ren.window${t}_due`);
  const V = f(`ren.window${t}_value`);
  const ppDue = listIds(f(`ren.window${t}_pp`));
  const neg = listIds(f(`ren.window${t}_negotiating`));
  const pool = N - ppDue.length - neg.length;
  const discount = s.policy.renewals === 'discount';
  const rate = discount ? f('ren.pre_tariff_lapse_rate') : f('ren.discount_lapse_rate');
  const baseLapses = Math.round(pool * rate) + (discount ? 0 : neg.length);
  const ppLapsed = [];
  const ppRenewed = [];
  for (const cid of ppDue) {
    if (discount) s.hidden.goodwill[cid] += R.GW_DISCOUNT;
    if (s.hidden.goodwill[cid] < R.GW_LAPSE_BELOW) ppLapsed.push(cid); else ppRenewed.push(cid);
  }
  const lapses = baseLapses + ppLapsed.length;
  const newRate = ((N - lapses) / N) * 100;
  const rateNoPP = ((N - baseLapses) / N) * 100;
  eff('lifecycle', 'renewals', rateNoPP - s.meters.renewals, discount
    ? `This quarter's renewals: ${N - baseLapses} of ${N} with a ${R.RENEWAL_DISCOUNT_PCT}% discount`
    : `This quarter's renewals: ${baseLapses} of ${N} ask for a discount and lapse`);
  if (ppLapsed.length) eff('pp_customers', 'renewals', newRate - rateNoPP, `${ppLapsed.map(ppName).join(' and ')} let their contracts lapse`);
  s.meters.renewals = newRate;
  const avgVal = V / N;
  const ppLostEur = ppLapsed.reduce((a, cid) => a + fact('pp.' + cid).service_value, 0);
  const baseLostEur = discount ? 0 : Math.round((baseLapses * avgVal) / 1000) * 1000; // estimate: average contract value
  s.hidden.serviceLostEur += ppLostEur + baseLostEur;
  s.hidden.lapsed.push(...ppLapsed);
  if (discount) eff('lifecycle', 'budget', -(V * R.RENEWAL_DISCOUNT_PCT) / 100 / 1e6, `${R.RENEWAL_DISCOUNT_PCT}% discount on EUR ${(V / 1e6).toFixed(2)}M due`);
  if (ppLapsed.length) flags.ppLapsed = ppLapsed;
  if (ppRenewed.length) flags.ppRenewed = ppRenewed;
  const renewal = { N, V, baseLapses, ppLapsed, ppRenewed, neg, discount, rate: newRate, lostEur: ppLostEur + baseLostEur };

  // 7. Team alignment -------------------------------------------------------------
  const pivot = t === 3 && s.hidden.deal && s.budget === 'sea' && s.policy.incentives === 'original';
  if (pivot) s.hidden.pivot = true;
  const a = alignmentScore(s.budget, s.policy.incentives === 'rewritten', s.hidden.pivot);
  if (s.meters.alignment === null) eff('sales_director', 'alignment', a, 'Incentive plan vs chosen budget', 'meter', { set: true });
  else eff('sales_director', 'alignment', a - s.meters.alignment, pivot ? 'Sales chases the reopening US' : 'Incentive plan vs chosen budget');
  s.meters.alignment = a;

  // 8. Hidden growth: Southeast Asia and US ----------------------------------------
  const exec = 0.25 + (0.75 * a) / 100; // execution factor from alignment
  const seaOrganic = Math.pow(1 + f('mkt.sea_growth_pct') / 100, 0.25) - 1;
  let seaLift = R.SEA_LIFT_FULL_Q * budgetWeight(s.budget, 'sea') * R.RAMP[t - 1] * exec;
  if (t >= 2 && budgetWeight(s.budget, 'sea') > 0) {
    const bite = seaLift * R.SEA_COMPETITOR_BITE;
    seaLift -= bite;
    eff('sea_competitor', 'seaRev', -bite * 100, 'SEA growth taken by the regional competitor', 'hidden');
  }
  s.hidden.seaRev *= 1 + seaOrganic + seaLift;
  eff('singapore', 'seaRev', (seaOrganic + seaLift) * 100, 'SEA revenue growth this quarter', 'hidden');

  const usOrganic = Math.pow(1 + f('hr.latest_q_growth') / 100, 0.25) - 1;
  let usChange = usOrganic + R.US_LIFT_FULL_Q * budgetWeight(s.budget, 'us') * R.RAMP[t - 1] * exec;
  if (s.policy.usPricing === 'surcharge') {
    usChange -= R.SURCHARGE_VOLUME_LOSS_Q;
    eff('us_competitors', 'usVol', -R.SURCHARGE_VOLUME_LOSS_Q * 100, 'US volume lost to cheaper local quotes', 'hidden');
  }
  if (t === 3 && s.hidden.deal) {
    usChange += R.DEAL_US_REBOUND[s.budget];
    eff('us_trade', 'usVol', R.DEAL_US_REBOUND[s.budget] * 100, 'US orders return as duty falls', 'hidden');
  }
  s.hidden.usVolIdx *= 1 + usChange;
  s.hidden.usRev = s.hidden.usRev * (1 + usChange) + s.hidden.deferredUsRev;
  s.hidden.deferredUsRev = 0;

  // Harbor Ridge rebate: 3% of YoY volume growth vs the same 2026 quarter, from the growth budget.
  const base = f(`hr.vol_2026q${t}`);
  const growth = Math.max(0, (s.hidden.usVolIdx - 1) * base);
  const rebate = (growth * f('hr.rebate_pct')) / 100;
  if (rebate > 0) {
    s.hidden.rebatesPaid += rebate;
    if (s.policy.hrRebate === 'growth_budget') eff('harbor_ridge', 'budget', -rebate / 1e6, `${f('hr.rebate_pct')}% growth rebate paid from the growth budget`);
    flags.rebate = rebate;
  }

  // 9. Lost-on-price indicator (monthly, simulated forward from the real last 12 months) -----
  const lostPerMonth = Math.round(f('lop.monthly_lost_avg'));
  for (const month of TURNS[t - 1].months) {
    const dealLive = s.hidden.deal && month >= R.DEAL_EFFECTIVE.slice(0, 7);
    let share = dealLive ? f('lop.pre_tariff_share') : f('lop.t12_latest');
    if (s.policy.usPricing === 'surcharge' && !dealLive) share += R.SURCHARGE_PRICE_SHARE_PTS;
    s.hidden.lop.push({ month, lost: lostPerMonth, price: Math.round((lostPerMonth * share) / 100), sim: true });
  }

  // 10. Budget meter -------------------------------------------------------------
  for (const e of effects) if (e.kind === 'meter' && e.key === 'budget') s.meters.budget += e.delta;

  const tripwires = tripwireStatus(s);
  const alerts = computeAlerts(before, s, t, flags);
  s.flags = { ...s.flags, ...(flags.brnoStale ? { brnoStale: true } : {}), ...(flags.ppLapsed ? { ppLapsed: true } : {}) };
  if (a !== null && a < R.ALIGN_RED) s.flags.alignmentRed = true;
  if (s.policy.usPricing === 'surcharge') s.flags.surcharged = true;

  return { state: s, effects, flags, alerts, tripwires, renewal, brno: { cap, need: s.hidden.brnoNeed } };
}

// ------------------------------------------------------------------ proposal tripwires (tariff)
export function tripwireStatus(s) {
  const lop = trailingLop(s.hidden.lop);
  return [
    { id: 'duty', label: 'Effective US duty rate on EU dosing pumps', value: s.hidden.dutyIndicator, unit: '%', rule: `below ${f('duty.threshold')}%`, fired: s.hidden.dutyIndicator < f('duty.threshold'), factId: 'duty.threshold' },
    { id: 'prob', label: 'Probability US tariffs end within 12 months', value: s.hidden.prob, unit: '%', rule: `above ${f('prob.threshold')}%`, fired: s.hidden.prob > f('prob.threshold'), factId: 'prob.threshold' },
    { id: 'lop', label: 'Lost US deals with price as reason (trailing 12 months)', value: lop, unit: '%', rule: `below ${f('lop.threshold')}%`, fired: lop < f('lop.threshold'), factId: 'lop.threshold' },
  ];
}

// ------------------------------------------------------------------ alerts
export function ownerOf(name) {
  if (!name) return { name: 'No owner recorded', role: 'assumptions.csv has an empty owner field' };
  const p = factList().find((x) => x.id.startsWith('person.') && x.label === name);
  return { name, role: p ? p.value : '' };
}
function decisionInfo(decisionId, assumptionId) {
  const d = fact('dec.' + decisionId);
  const a = fact('asm.' + assumptionId);
  const ownerName = (a.note.match(/Owner: (.*)\.$/) || [])[1];
  return {
    decisionTitle: d.label.replace(/^Decision: /, ''),
    decisionId,
    assumption: a.label.replace(/^Assumption: /, ''),
    assumptionId,
    owner: ownerOf(ownerName === 'NO OWNER RECORDED' ? null : ownerName),
  };
}
const RANK = { none: 0, green: 0, amber: 1, red: 2 };
function computeAlerts(before, s, t, flags) {
  const out = [];
  for (const m of meterDefs()) {
    const b0 = before[m.id] === null ? 'green' : bandFor(s, m.id, before[m.id]);
    const b1 = bandFor(s, m.id, s.meters[m.id]);
    if (RANK[b1] > RANK[b0]) {
      const th = m.id === 'brno' ? brnoBands(s)[b1] : m[b1];
      out.push({ meter: m.id, level: b1, value: s.meters[m.id], threshold: th, ...decisionInfo(m.decision, m.assumption) });
    }
  }
  if (t === 1 && flags.brnoStale) {
    out.push({
      meter: 'brno', level: 'stale', value: f('brno.latest_actual_hours'), threshold: f('brno.threshold'),
      ...decisionInfo('brno-assembly', 'brno-hours'),
      stale: { record: f('brno.record_status'), weeks: f('brno.weeks_below'), since: f('brno.first_week_below'), days: f('brno.days_since_reading') },
    });
  }
  return out;
}

// ------------------------------------------------------------------ events (after each turn)
export function resolveEvent(prev, t) {
  const s = clone(prev);
  const before = { ...s.meters };
  const effects = [];
  let ev;
  if (t === 1) {
    // The remaining fitter gap bites: compare hours Brno can deliver by the last ship date with the order book.
    const capQ1 = s.meters.brno;
    const available = capQ1 * f('brno.weeks_to_last_ship');
    const shortfall = Math.max(0, f('brno.hours_needed_total') - available);
    const rows = [...fact('orders.count').rows].sort((a, b) => (a.ship < b.ship ? 1 : -1));
    const slipped = [];
    let covered = 0;
    if (!s.policy.assemblyPlayedTurn) {
      for (const o of rows) { if (covered >= shortfall) break; slipped.push(o); covered += o.hours; }
    } else {
      // GAME RULE: with a US partner being qualified, the last orders move to the partner instead of slipping.
      for (const o of rows) { if (covered >= shortfall) break; covered += o.hours; }
    }
    s.hidden.slipped = slipped.map((o) => o.order_id);
    const value = slipped.reduce((a, o) => a + o.value, 0);
    for (const o of slipped) if (o.pp) s.hidden.goodwill[o.customer_id] += R.GW_SLIP;
    s.hidden.usVolIdx *= 1 - R.SLIP_VOLUME_LOSS * slipped.length;
    const netShare = 1 - f('orders.commission_ratio');
    s.hidden.usRev -= (value * netShare) / 1e6;
    s.hidden.deferredUsRev += (value * netShare) / 1e6; // ships next quarter
    // Overtime stops; Brno settles at its steady capacity for Q2.
    const capQ2 = brnoCapacity({ ...s, policy: { ...s.policy } }, 2, false);
    if (capQ2 !== s.meters.brno) effects.push({ actor: 'event', key: 'brno', delta: capQ2 - s.meters.brno, label: 'Overtime stops; steady staffing', kind: 'meter' });
    s.meters.brno = capQ2;
    if (slipped.length) effects.push({ actor: 'event', key: 'usVol', delta: -R.SLIP_VOLUME_LOSS * slipped.length * 100, label: 'US volume lost on lead time', kind: 'hidden' });
    ev = { id: slipped.length ? 'brno_gap' : 'brno_gap_held', vars: { slipped, value, shortfall, available, capQ1, capQ2 } };
  } else if (t === 2) {
    s.hidden.deal = true;
    const probBefore = s.hidden.prob;
    s.hidden.prob = R.DEAL_PROB_ANNOUNCED;
    ev = { id: 'tariff_deal', vars: { probBefore, probAfter: s.hidden.prob, effective: R.DEAL_EFFECTIVE, dealDuty: f('tariff.sep_previous') } };
  } else {
    // Competitor move that fits the path.
    const usInvested = s.budget !== 'sea';
    if (!usInvested && s.policy.hrRebate !== 'renegotiated') {
      const m0 = s.meters.margin;
      s.hidden.commission += R.HR_DEMAND_COMMISSION_PTS;
      s.meters.margin = usMargin(marginParams(s));
      effects.push({ actor: 'event', key: 'margin', delta: s.meters.margin - m0, label: `Harbor Ridge commission +${R.HR_DEMAND_COMMISSION_PTS} pts`, kind: 'meter' });
      ev = { id: 'hr_demand', vars: { pts: R.HR_DEMAND_COMMISSION_PTS, commission: s.hidden.commission } };
    } else {
      const m0 = s.meters.margin;
      s.hidden.priceCut += R.TALLGRASS_CUT_PCT;
      s.meters.margin = usMargin(marginParams(s));
      effects.push({ actor: 'event', key: 'margin', delta: s.meters.margin - m0, label: `Vireon matches a ${R.TALLGRASS_CUT_PCT}% price cut`, kind: 'meter' });
      ev = { id: 'tallgrass_cut', vars: { pct: R.TALLGRASS_CUT_PCT } };
    }
  }
  const alerts = computeAlerts(before, s, 0, {});
  ev.effects = effects;
  ev.alerts = alerts;
  ev.tripwires = tripwireStatus(s);
  return { state: s, event: ev };
}

// ------------------------------------------------------------------ score
// score = 20 × Σ clamp((end value − red line) / (healthy value − red line), 0, 1) over the five meters.
export function score(meters) {
  const parts = meterDefs().map((m) => {
    const v = meters[m.id] ?? m.red;
    const norm = Math.max(0, Math.min(1, (v - m.red) / (m.good - m.red)));
    return { id: m.id, label: m.label, value: v, red: m.red, good: m.good, norm, points: 20 * norm };
  });
  return { total: Math.round(parts.reduce((a, p) => a + p.points, 0)), parts };
}

export { trailingLop, ppIds, ppName };
