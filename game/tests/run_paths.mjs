// Headless check of the game engine (no browser needed).
// macOS:  /System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc -m game/tests/run_paths.mjs
// (run from the repository root; reads game/data/*.json)
import { loadFacts, initialState, validateSelection, score } from '../js/rules.js';
import { loadReactions, playTurn, buildDebrief, PROPOSAL_PATH, strengthenedPath, fmt } from '../js/engine.js';

const rd = typeof readFile === 'function' ? readFile : read; // jsc globals
loadFacts(JSON.parse(rd('game/data/facts.json')));
loadReactions(JSON.parse(rd('game/data/reactions.json')));
const out = typeof print === 'function' ? print : console.log;
const ARGS = typeof scriptArgs !== 'undefined' ? scriptArgs : (typeof arguments !== 'undefined' ? arguments : []);
const VERBOSE = Array.from(ARGS).includes('-v');

function play(label, path) {
  let s = initialState();
  out(`\n=== ${label}`);
  for (const moves of path) {
    const err = validateSelection(s, moves);
    if (err) throw new Error(`Turn ${s.turn}: ${err}`);
    const r = playTurn(s, moves);
    const m = r.afterReactions.meters;
    out(`T${s.turn} [${moves.join(', ')}]  margin ${fmt.n1(m.margin)}  renew ${fmt.n0(m.renewals)}  brno ${fmt.n0(m.brno)}/${fmt.n0(r.afterReactions.hidden.brnoNeed)}  budget ${fmt.m(m.budget)}  align ${m.alignment}`);
    for (const c of r.cards) {
      out(`   - ${c.name} [${c.cond}] ${c.effects.map((e) => `${e.key}${e.set ? '=' : ''}${e.delta >= 0 ? '+' : ''}${fmt.n1(e.delta)}`).join(' ')}`);
      if (VERBOSE) out(`       "${c.quote}"\n       → ${c.action}`);
    }
    for (const a of r.alerts) out(`   ! ALERT ${a.meter} ${a.level}: ${a.decisionTitle} — ${a.owner.name}`);
    out(`   * EVENT ${r.event.title}${VERBOSE ? ': ' + r.event.body : ''} ${r.event.effects.map((e) => `${e.key} ${fmt.n1(e.delta)}`).join(' ')}`);
    for (const a of r.event.alerts) out(`   ! EVENT ALERT ${a.meter} ${a.level}`);
    out(`   tripwires: ${r.event.tripwires.map((t) => `${t.id}=${fmt.n1(t.value)}${t.fired ? ' FIRED' : ''}`).join(' ')}`);
    s = r.next;
  }
  const sc = score(s.meters);
  out(`SCORE ${sc.total}  (${sc.parts.map((p) => `${p.id} ${fmt.n1(p.points)}`).join(', ')})`);
  const d = buildDebrief(s, path);
  out(`alt: ${d.alt.label} → ${d.other.score.total};  SEA rev/q ${fmt.m(d.you.seaRevQ)} vs base ${fmt.m(d.you.seaRevBase)}, US rev/q ${fmt.m(d.you.usRevQ)} vs ${fmt.m(d.you.usRevBase)}, service lost EUR ${fmt.eur(d.you.serviceLost)}`);
  for (const x of d.surprises) out(`   ? ${x.title}${VERBOSE ? ': ' + x.body : ''}`);
  return sc.total;
}

const a = play('Proposal as written', PROPOSAL_PATH);
const b = play('Strengthened SEA', strengthenedPath('budget_sea'));
const c = play('US spearhead, nothing else', [['budget_us'], [], []]);
const d = play('Split + US assembly', [['budget_split', 'us_assembly', 'incentives'], ['brno_fix'], []]);
const e = play('Split strengthened', strengthenedPath('budget_split'));
const g = play('SEA, surcharge + protection, discounts', [['budget_sea', 'us_surcharge', 'pp_grant'], ['ren_discount', 'hr_reneg'], ['us_hold']]);
out(`\nproposal ${a} < strengthened ${b}: ${a < b}`);
if (!(b - a >= 10)) throw new Error('Strengthened path should score clearly better');
