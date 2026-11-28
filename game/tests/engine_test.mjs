// Headless engine test (no browser). From the repository root on macOS:
//   JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
//   $JSC -m game/tests/engine_test.mjs            (add "-- -v" to print every card)
import { normalizeScenario, validateAiReactions } from '../js/core/validate.js';
import { createGame, playTurn, validateSelection, score, simulatePath, beginTurn, finishTurn, meterOf } from '../js/core/engine.js';
import { buildSummary } from '../js/core/summary.js';
import { buildScenarioFromDraft, newDraft } from '../js/wizard/model.js';

const rd = typeof readFile === 'function' ? readFile : read;
const out = print;
const ARGS = Array.from(typeof scriptArgs !== 'undefined' ? scriptArgs : (typeof arguments !== 'undefined' ? arguments : []));
const VERBOSE = ARGS.includes('-v');
let failures = 0;
const check = (ok, msg) => { if (!ok) { failures++; out('  FAIL: ' + msg); } };

function load(file) {
  const r = normalizeScenario(JSON.parse(rd('game/scenarios/' + file)));
  for (const w of r.warnings) out(`  warn ${w.path}: ${w.msg}`);
  if (r.errors.length) { for (const e of r.errors) out(`  ERROR ${e.path}: ${e.msg}`); throw new Error(file + ' invalid'); }
  return r.scenario;
}

function play(scn, label, path) {
  let s = createGame(scn);
  out(`\n=== ${scn.company.name}: ${label}`);
  for (const sel of path) {
    const err = validateSelection(scn, s, sel);
    if (err) throw new Error(`${label} turn ${s.turn}: ${err}`);
    const { state, record } = playTurn(scn, s, sel);
    const m = Object.entries(state.meters).map(([k, v]) => `${k} ${Math.round(v * 10) / 10}`).join('  ');
    out(`T${record.turn} [${sel.join(', ')}]  ${m}`);
    for (const e of record.startEvents) out(`   ~ START ${e.name}: ${e.applied.map((a) => `${a.id} ${a.before}→${Math.round(a.after * 10) / 10}`).join(' ')}`);
    if (VERBOSE) for (const ml of record.moveLog) out(`   > ${ml.name}: ${ml.applied.map((a) => `${a.id} ${a.delta > 0 ? '+' : ''}${Math.round(a.delta * 100) / 100}`).join(' ')}`);
    for (const c of record.cards) {
      out(`   - ${c.actor} [${c.source}] ${(c.applied || []).map((a) => `${a.id}${a.set ? '=' : ''}${a.delta > 0 ? '+' : ''}${Math.round(a.delta * 10) / 10}`).join(' ')}${VERBOSE ? '  "' + c.quote + '"' : ''}`);
      check(c.quote && c.quote.split(/\s+/).length <= 14, `quote too long (${c.actor}): ${c.quote}`);
    }
    for (const a of record.alerts) out(`   ! ${a.kind} ${a.assumption || a.meter} ${a.level}`);
    for (const e of record.events) out(`   * EVENT ${e.name} ${e.applied.map((a) => `${a.id} ${Math.round(a.delta * 10) / 10}`).join(' ')}`);
    for (const a of record.eventAlerts) out(`   ! event-alert ${a.assumption || a.meter}`);
    s = state;
  }
  const sc = score(scn, s.meters);
  out(`SCORE ${sc.total}`);
  return { s, sc };
}

// ---------------------------------------------------------------- Vireon
const vireon = load('vireon.json');
const prop = play(vireon, 'proposal as written', vireon.proposedPath);
const strong = play(vireon, 'SEA strengthened', [['budget_sea', 'incentives', 'brno_fix'], ['pp_grant', 'ren_discount'], ['hr_reneg']]);
play(vireon, 'US spearhead only', [['budget_us'], [], []]);
play(vireon, 'split + partner', [['budget_split', 'us_assembly', 'incentives'], ['brno_fix'], []]);
check(prop.sc.total === 48, `Vireon proposal should score 48 (got ${prop.sc.total})`);
check(strong.sc.total === 65, `Vireon strengthened should score 65 (got ${strong.sc.total})`);
check(prop.s.meters.alignment < 40, 'alignment red on the proposal path');
check(prop.s.fired.alerts.includes('brno-hours'), 'Brno tripwire alert fires');
check(prop.s.history[0].cards.some((c) => c.actor === 'pp_customers' && (c.applied || []).some((a) => a.id === 'renewals' && a.delta < 0)), 'PP customers lapse in turn 1');
check(prop.s.flags.deal && prop.s.signals.prob <= 70 && prop.s.signals.duty >= 5, 'tariff deal arrives before signal tripwires fire');
const sum = buildSummary(vireon, prop.s, vireon.proposedPath);
out(`summary: you ${sum.you.score.total} vs ${sum.other.label} ${sum.other.score.total}: ${JSON.stringify(sum.other.path)}`);
for (const x of sum.surprises) out(`   ? ${x.title} — ${x.line}`);
check(sum.surprises.length === 3, 'three surprises');
check(sum.other.score.total > sum.you.score.total, 'best path beats the proposal');

// AI payload validation (clamping + dropping)
const ai = validateAiReactions(vireon, { reactions: [
  { actorId: 'cfo', quote: 'Fine.', detail: 'x', effects: [{ meter: 'margin', delta: 50, reason: 'r' }, { meter: 'nope', delta: 1, reason: 'r' }], facts: ['orders.margin_5', 'made.up'] },
  { actorId: 'ghost', quote: 'Boo', detail: '', effects: [], facts: [] }] });
out(`ai validation: ${ai.cards.length} card, margin delta ${ai.cards[0].effects[0].delta}, facts ${ai.cards[0].facts}, problems ${ai.problems.length}`);
check(ai.cards.length === 1 && ai.cards[0].effects[0].delta === 4 && ai.cards[0].facts.length === 1, 'AI payload clamped and filtered');
// AI cards flow through finishTurn with clamping
{
  const s0 = createGame(vireon);
  const b = beginTurn(vireon, s0, ['budget_us']);
  const r = finishTurn(vireon, b, ai.cards);
  check(Math.abs(r.state.meters.margin - (meterOf(vireon, 'margin').start + 4)) < 1e-9, 'AI effect applied and clamped');
}

// ---------------------------------------------------------------- example presets
const index = JSON.parse(rd('game/scenarios/index.json'));
for (const p of index.presets.filter((x) => x.id !== 'vireon')) {
  const scn = load(p.file);
  const a = play(scn, 'proposed path', scn.proposedPath);
  const sm = buildSummary(scn, a.s, scn.proposedPath);
  out(`summary: you ${sm.you.score.total} vs ${sm.other.label} ${sm.other.score.total}`);
  for (const x of sm.surprises) out(`   ? ${x.title} — ${x.line}`);
  check(sm.surprises.length >= 1, `${scn.id}: surprises`);
  const b = simulatePath(scn, sm.other.path);
  check(score(scn, b.meters).total === sm.other.score.total, `${scn.id}: best path reproducible`);
  check(a.s.history.every((h) => h.cards.length >= 2), `${scn.id}: at least two reactions every turn`);
}

// ---------------------------------------------------------------- wizard: minimal fields only
const d = newDraft();
d.company.name = 'Testco';
d.decision.question = 'Should Testco open a second store?';
const built = buildScenarioFromDraft(d);
const nz = normalizeScenario(built);
for (const e of nz.errors) out(`  wizard ERROR ${e.path}: ${e.msg}`);
check(nz.errors.length === 0, 'minimal wizard scenario is valid');
if (nz.scenario) {
  const w = nz.scenario;
  const alt = w.moves.find((m) => m.alternative).id;
  const r = play(w, 'minimal wizard scenario', [[alt], [w.moves.find((m) => !m.alternative).id], []]);
  const sm = buildSummary(w, r.s, [[alt], [], []]);
  out(`summary: you ${sm.you.score.total} vs ${sm.other.label} ${sm.other.score.total}`);
  check(r.s.history.every((h) => h.cards.length >= 1), 'wizard scenario: generic reactions appear');
}

out(failures ? `\n${failures} FAILURES` : '\nAll engine checks passed.');
if (failures) throw new Error(failures + ' failures');
