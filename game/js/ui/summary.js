// ui/summary.js: the board summary (end screen) and its print/PDF export.
import { buildSummary } from '../core/summary.js';
import { meterOf, moveOf, band, turnLabel } from '../core/engine.js';
import { $, esc, withUnit, num } from './dom.js';
import { icon } from './icons.js';
import { infoBtn } from './info.js';

export function renderSummary(scn, state, path, { onAgain, onBack, onHome, mode }) {
  const root = $('#screen-summary');
  root.innerHTML = `<div class="summary-wrap"><div class="computing">${icon('gear', 'spin')} Simulating the alternatives…</div></div>`;
  // Let the "computing" note paint before the path search runs.
  setTimeout(() => {
    const d = buildSummary(scn, state, path);
    root.innerHTML = html(scn, d, mode);
    $('#printBtn').onclick = () => window.print();
    $('#againBtn').onclick = onAgain;
    $('#backBtn').onclick = onBack;
    $('#homeBtn2').onclick = onHome;
  }, 30);
}

const pathNames = (scn, path, t) => (path[t] || []).map((id) => moveOf(scn, id)?.name || id).join(', ') || 'No new moves';

function html(scn, d, mode) {
  const you = d.you;
  const oth = d.other;
  const rows = scn.meters.map((m) => {
    const a = you.state.meters[m.id];
    const b = oth.state.meters[m.id];
    const better = (x, y) => (m.higherIsBetter ? x > y + 1e-9 : x < y - 1e-9);
    return `<tr><th>${icon(m.icon, 'tiny')} ${esc(m.name)}</th>
      <td class="${better(a, b) ? 'better' : better(b, a) ? 'worse' : ''}"><span class="dot ${band(m, a)}"></span>${esc(withUnit(a, m))}</td>
      <td class="${better(b, a) ? 'better' : better(a, b) ? 'worse' : ''}"><span class="dot ${band(m, b)}"></span>${esc(withUnit(b, m))}</td></tr>`;
  }).join('');
  const moveRows = scn.decision.turnLabels.map((l, t) => `<tr><th>${esc(l)}</th><td class="small">${esc(pathNames(scn, you.path, t))}</td><td class="small">${esc(pathNames(scn, oth.path, t))}</td></tr>`).join('');
  const parts = you.score.parts.map((p) => `${p.name}: ${num(p.norm * 100)}% of its weight ${num(p.weight, 1)} → ${num(p.points, 1)} pts`);

  return `<div class="summary-wrap">
    <div class="sum-head">
      <div><div class="eyebrow">Board summary · ${esc(scn.company.name)} · ${esc(scn.decision.horizon || '')}</div>
        <h1>${esc(scn.decision.question)}</h1>
        <p class="lead">Not a forecast: a rehearsal that shows weak spots while there is time to fix them.</p></div>
      <div class="sum-actions no-print">
        <button id="printBtn" class="primary" type="button">${icon('print')} Export summary</button>
      </div>
    </div>

    <section class="sum-score">
      <div class="score-big"><span class="score-num">${you.score.total}</span><span class="score-of">/100</span>${infoBtn({ title: 'How the score works', what: d.formula, lines: parts }, 'Score formula')}</div>
      <div class="score-vs"><div><b>Your path</b></div><div class="muted">vs ${esc(oth.label)}: <b>${oth.score.total}</b> ${infoBtn({ title: oth.label, what: oth.note, lines: ['The search uses the same deterministic rules (rule-based reactions), so it can be replayed.', mode === 'ai' ? 'Your own run used live AI reactions; the comparison path uses rule-based reactions.' : ''].filter(Boolean) })}</div></div>
      <p class="print-only small">${esc(d.formula)} ${esc(parts.join(' · '))}</p>
    </section>

    <section>
      <h2>Your path vs ${esc(oth.label.toLowerCase())}</h2>
      <table class="cmp"><thead><tr><th></th><th>Your path</th><th>${esc(oth.label)}</th></tr></thead>
        <tbody><tr><th>Score</th><td class="${you.score.total > oth.score.total ? 'better' : you.score.total < oth.score.total ? 'worse' : ''}">${you.score.total}</td><td class="${oth.score.total > you.score.total ? 'better' : oth.score.total < you.score.total ? 'worse' : ''}">${oth.score.total}</td></tr>
        ${rows}${moveRows}</tbody></table>
    </section>

    <section>
      <h2>Things you didn't see coming</h2>
      <div class="surprises">${d.surprises.map((x, i) => `<div class="surprise"><div class="sp-n">${i + 1}</div><div class="sp-title">${esc(x.title)} ${infoBtn({ title: x.title, what: x.detail, facts: x.facts })}</div><div class="sp-line">${esc(x.line)}</div><p class="print-only small">${esc(x.detail)}</p></div>`).join('')}</div>
    </section>

    <section>
      <h2>Signals to watch</h2>
      <table class="cmp"><thead><tr><th>Signal</th><th>Revisit when</th><th>End value</th><th>Status</th><th>Owner</th></tr></thead><tbody>
      ${d.signals.map((x) => `<tr><td>${esc(x.name)} ${infoBtn({ title: x.name, what: x.statement, lines: [x.decision ? `Decision: ${x.decision}` : ''].filter(Boolean), facts: x.facts })}<span class="print-only small"> ${esc(x.statement)}</span></td><td>${esc(x.threshold)}</td><td>${esc(x.value)}</td><td><span class="status ${x.fired ? 'fired' : 'quiet'}">${x.fired ? 'Tripped' : 'OK'}</span></td><td class="small">${esc(x.owner)}</td></tr>`).join('')}
      </tbody></table>
    </section>

    <section>
      <h2>Decision points</h2>
      <ul class="dpoints">${d.decisions.map((x) => `<li><span class="dp-when">${esc(x.when)}</span><span class="dp-what">${esc(x.what)}</span>${x.facts?.length ? infoBtn({ title: x.when, what: x.what, facts: x.facts }) : ''}</li>`).join('')}</ul>
    </section>

    <div class="sum-buttons no-print">
      <button id="againBtn" class="primary big" type="button">${icon('play')} Play again</button>
      <button id="backBtn" class="secondary big" type="button">${icon('arrowLeft')} Back to the board</button>
      <button id="homeBtn2" class="ghost big" type="button">${icon('home')} Choose another company</button>
    </div>
  </div>`;
}

export { turnLabel, meterOf };
