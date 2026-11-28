// main.js: UI controller. Renders state and animates; no game arithmetic happens here
// (all values come from rules.js / engine.js; this file only formats them).
import {
  loadFacts, f, fact, factList, hasFact, R, TURNS, meterDefs, moveDefs, moveDef, moveBlocked, validateSelection,
  initialState, bandFor, brnoBands,
} from './rules.js';
import { loadReactions, playTurn, buildDebrief, PROPOSAL_PATH, fmt } from './engine.js';

const $ = (sel) => document.querySelector(sel);
const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; };
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const FLIP_MS = 600;

const ui = {
  state: null, selection: new Set(), proposalMode: false, busy: false, path: [],
  shown: {}, // meter values currently displayed (animated towards state values)
};

// ------------------------------------------------------------------ boot
async function boot() {
  const [facts, reactions] = await Promise.all([
    fetch('data/facts.json').then((r) => { if (!r.ok) throw new Error('data/facts.json missing: run python3 game/build_facts.py'); return r.json(); }),
    fetch('data/reactions.json').then((r) => r.json()),
  ]);
  loadFacts(facts);
  loadReactions(reactions);
  renderStart();
  renderDrawer();
  bindGlobal();
  reset();
  // URL helpers for demos and testing: ?auto=proposal|strong plays through quickly.
  const auto = new URLSearchParams(location.search).get('auto');
  if (auto) autoplay(auto);
}

function reset() {
  ui.state = initialState();
  ui.selection = new Set();
  ui.path = [];
  ui.busy = false;
  ui.shown = { ...ui.state.meters };
  $('#cards').innerHTML = '';
  $('#alerts').innerHTML = '';
  $('#timeline').innerHTML = '';
  $('#event').className = 'event muted';
  $('#event').textContent = "The quarter's surprise appears here after the reactions.";
  $('#tripwires').innerHTML = '';
  $('#nextBtn').classList.add('hidden');
  $('#reactSub').textContent = 'Commit your moves to see the reactions.';
  $('#finalScreen').classList.add('hidden');
  renderMeters(true);
  renderTurns();
  if (ui.proposalMode) preselectProposal();
  renderMoves();
}

// ------------------------------------------------------------------ start screen
function renderStart() {
  const sea = fact('dec.spearhead-southeast-asia');
  $('#startText').innerHTML = esc(
    `It is November 2026. Vireon's sales director proposes putting next year's EUR ${f('budget.total')}M spearhead budget into Southeast Asia, ` +
    `where dosing-pump demand grows ${f('mkt.sea_growth_pct')}% a year and the Singapore team already sells, instead of the US, ` +
    `where a ${f('tariff.sep_current')}% tariff on everything shipped from Europe makes Vireon expensive. ` +
    `At the same time the US tariff response is still open: hold list prices, add a surcharge, or bring US final assembly forward. ` +
    `${f('orders.count')} US separator orders worth EUR ${fmt.m(f('orders.total_list') / 1e6, 1)}M ship before the end of March, and ${f('orders.pp_count')} of those customers have asked for price protection. ` +
    `You are the leadership team. Play three quarters of 2027 and watch how customers, competitors, the distributor, trade policy and your own people respond.`);
  $('#startHow').innerHTML = [
    'Each quarter: pick your moves, then actors react one by one and the five meters update.',
    'Tripwire alerts fire when a meter crosses the threshold a decision rests on.',
    'Every figure comes from the Vireon data files or a documented game rule. Click any fact chip to see its source.',
    'The aim is not to predict 2027. It is to find the weaknesses and interactions the proposal does not show.',
  ].map((x) => `<li>${esc(x)}</li>`).join('');
  $('#startNote').textContent = `"Play the proposal as written" preselects the ${sea.label.replace('Decision: ', '')}, the tariff brief's surcharge and the standing list-price renewal policy. You can still change the cards before committing.`;
}

// ------------------------------------------------------------------ turns + meters
function renderTurns() {
  const t = ui.state.turn;
  $('#turns').innerHTML = TURNS.map((x) => `<span class="turnpill ${x.n === t ? 'active' : x.n < t ? 'done' : ''}">${x.label}</span>`).join('');
  const cur = TURNS[Math.min(t, 3) - 1];
  $('#turnSub').textContent = t <= 3 ? `${cur.label} · ${cur.sub}` : 'Game over';
}

function meterText(id, v) {
  if (v === null || v === undefined) return '—';
  const m = meterDefs().find((x) => x.id === id);
  if (id === 'budget') return fmt.m(v);
  return m.decimals ? fmt.n1(v) : fmt.n0(v);
}

function renderMeters(build = false) {
  const wrap = $('#meters');
  if (build) {
    wrap.innerHTML = '';
    for (const m of meterDefs()) {
      const d = el('div', 'meter', `
        <div class="mtop"><span class="mlabel">${esc(m.label)}</span><span><span class="mval" data-val></span><span class="munit">${esc(m.unit)}</span></span></div>
        <div class="bar"><div class="fill" data-fill></div><div class="tick amber" data-amber></div><div class="tick red" data-red></div><div class="need hidden" data-need title="Hours needed"></div></div>
        <div class="mexp">${esc(m.explain)}</div>`);
      d.dataset.id = m.id;
      d.title = 'Click for the facts behind this meter';
      d.addEventListener('click', () => openFact(m.factIds[0]));
      wrap.appendChild(d);
    }
  }
  for (const m of meterDefs()) updateMeter(m.id, ui.shown[m.id], false);
}

function pos(m, v) { return Math.max(0, Math.min(100, ((v - m.min) / (m.max - m.min)) * 100)); }

function updateMeter(id, value, pulse = true) {
  const m = meterDefs().find((x) => x.id === id);
  const d = document.querySelector(`.meter[data-id="${id}"]`);
  const s = ui.state;
  const amber = id === 'brno' ? brnoBands(s).amber : m.amber;
  const red = id === 'brno' ? brnoBands(s).red : m.red;
  d.querySelector('[data-amber]').style.left = pos(m, amber) + '%';
  d.querySelector('[data-red]').style.left = pos(m, red) + '%';
  d.querySelector('[data-fill]').style.width = (value === null ? 0 : pos(m, value)) + '%';
  const need = d.querySelector('[data-need]');
  if (id === 'brno') { need.classList.remove('hidden'); need.style.left = pos(m, s.hidden.brnoNeed) + '%'; need.title = `Hours needed: ${fmt.n0(s.hidden.brnoNeed)} h/week`; }
  const b = bandFor(s, id, value);
  const prev = d.dataset.band;
  d.className = `meter ${b}`;
  d.dataset.band = b;
  const valEl = d.querySelector('[data-val]');
  const from = valEl.dataset.num === undefined || valEl.dataset.num === '' ? null : Number(valEl.dataset.num);
  tween(valEl, from, value, id);
  if (pulse && prev && prev !== b) { void d.offsetWidth; d.classList.add('pulse'); }
}

function tween(node, from, to, id) {
  node.dataset.num = to === null ? '' : String(to);
  if (from === null || to === null || from === to) { node.textContent = meterText(id, to); return; }
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / 700);
    const e = 1 - Math.pow(1 - k, 3);
    node.textContent = meterText(id, from + (to - from) * e);
    if (k < 1 && node.dataset.num === String(to)) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function setShown(meters) {
  for (const k of Object.keys(meters)) { ui.shown[k] = meters[k]; updateMeter(k, meters[k]); }
}

// ------------------------------------------------------------------ moves
function preselectProposal() {
  ui.selection = new Set(PROPOSAL_PATH[ui.state.turn - 1] || []);
}

function renderMoves() {
  const s = ui.state;
  const list = $('#moveList');
  list.innerHTML = '';
  if (s.turn > 3) { $('#commitBtn').disabled = true; return; }
  const hint = s.turn === 1 ? 'Pick one budget card and up to two more.' : 'Pick up to two cards, or commit none and let current policies run.';
  const h = $('#moveHint');
  if (ui.proposalMode) {
    h.className = 'hint banner';
    h.textContent = s.turn === 1
      ? 'Proposal as written: SEA spearhead + tariff surcharge + list-price renewals are preselected. Commit, or change them.'
      : 'Proposal as written: no further moves are planned. Commit to see what happens.';
  } else { h.className = 'hint'; h.textContent = hint; }
  const groups = {};
  for (const m of moveDefs()) (groups[m.group] ||= []).push(m);
  for (const [g, moves] of Object.entries(groups)) {
    if (g === 'Budget' && s.turn > 1) continue;
    const box = el('div', 'movegroup', `<h3>${esc(g)}</h3>`);
    const grid = el('div', 'grid');
    for (const m of moves) {
      const blocked = moveBlocked(s, m.id);
      const current = (m.id === 'us_hold' && s.policy.usPricing === 'hold') || (m.id === 'us_surcharge' && s.policy.usPricing === 'surcharge')
        || (m.id === 'ren_list' && s.policy.renewals === 'list') || (m.id === 'ren_discount' && s.policy.renewals === 'discount');
      const b = el('button', 'move' + (ui.selection.has(m.id) ? ' selected' : ''));
      b.disabled = !!blocked || ui.busy;
      b.innerHTML = `<span class="mt">${esc(m.title)}</span><span class="mc">${esc(m.cost)}</span><span class="md">${esc(m.desc)}</span>`
        + (blocked ? `<span class="badge locked">${esc(blocked)}</span>` : current ? '<span class="badge">current policy</span>' : '');
      b.addEventListener('click', () => toggleMove(m.id));
      grid.appendChild(b);
    }
    box.appendChild(grid);
    list.appendChild(box);
  }
  const ids = [...ui.selection];
  const err = validateSelection(s, ids);
  $('#selInfo').textContent = err && !(s.turn > 1 && ids.length === 0) ? err : ids.length ? `${ids.length} card${ids.length > 1 ? 's' : ''} selected` : 'No cards: policies carry on';
  $('#commitBtn').disabled = !!err || ui.busy;
}

function toggleMove(id) {
  if (ui.busy) return;
  const m = moveDef(id);
  const sel = ui.selection;
  if (sel.has(id)) sel.delete(id);
  else {
    if (m.group === 'Budget') for (const x of [...sel]) if (moveDef(x).group === 'Budget') sel.delete(x);
    for (const x of m.excl || []) sel.delete(x);
    const others = [...sel].filter((x) => moveDef(x).group !== 'Budget');
    if (m.group !== 'Budget' && others.length >= 2) { flash('#selInfo', 'At most two cards besides the budget. Deselect one first.'); return; }
    sel.add(id);
  }
  renderMoves();
}

function flash(sel, text) { const n = $(sel); n.textContent = text; n.style.color = 'var(--amber)'; setTimeout(() => { n.style.color = ''; renderMoves(); }, 1600); }

// ------------------------------------------------------------------ commit → reactions → alerts → event
async function commit() {
  const s = ui.state;
  const moves = [...ui.selection];
  if (validateSelection(s, moves) || ui.busy) return;
  ui.busy = true;
  renderMoves();
  const res = playTurn(s, moves);
  ui.path.push(moves);
  $('#cards').innerHTML = '';
  $('#alerts').innerHTML = '';
  $('#event').className = 'event muted';
  $('#event').textContent = 'Waiting for the reactions…';
  $('#tripwires').innerHTML = '';
  $('#reactSub').textContent = `${TURNS[s.turn - 1].label}: ${res.cards.length} actors respond`;

  // Use the post-reaction state for bands/need markers while cards flip.
  ui.state = { ...res.afterReactions };
  const nodes = res.cards.map((c) => { const n = cardNode(c); $('#cards').appendChild(n); return n; });
  for (let i = 0; i < res.cards.length; i++) {
    await sleep(i === 0 ? 250 : FLIP_MS);
    nodes[i].classList.add('flipped');
    for (const e of res.cards[i].effects) {
      if (e.kind !== 'meter') continue;
      const v = e.set ? e.delta : (ui.shown[e.key] ?? 0) + e.delta;
      ui.shown[e.key] = v;
      updateMeter(e.key, v);
    }
  }
  await sleep(FLIP_MS);
  setShown(res.afterReactions.meters); // snap to the exact rule values

  for (const a of res.alerts) { $('#alerts').appendChild(alertNode(a)); await sleep(350); }

  await sleep(500);
  ui.state = res.next;
  renderEvent(res.event);
  setShown(res.next.meters);
  for (const a of res.event.alerts) $('#alerts').appendChild(alertNode(a));
  addTimeline(s.turn, moves, res);
  renderTurns();
  const nb = $('#nextBtn');
  nb.textContent = res.next.turn > 3 ? 'See the board summary' : `Next quarter: ${TURNS[res.next.turn - 1].label}`;
  nb.classList.remove('hidden');
  ui.busy = false;
  ui.selection = new Set();
  renderMovesLocked();
  return res;
}

function renderMovesLocked() {
  // Between commit and "Next", show the moves panel as read-only.
  $('#moveList').querySelectorAll('button').forEach((b) => { b.disabled = true; });
  $('#commitBtn').disabled = true;
  $('#selInfo').textContent = 'Moves committed.';
}

function nextTurn() {
  $('#nextBtn').classList.add('hidden');
  if (ui.state.turn > 3) { showFinal(); return; }
  $('#cards').innerHTML = '';
  $('#alerts').innerHTML = '';
  $('#reactSub').textContent = 'Commit your moves to see the reactions.';
  $('#event').className = 'event muted';
  $('#event').textContent = "The quarter's surprise appears here after the reactions.";
  $('#tripwires').innerHTML = '';
  if (ui.proposalMode) preselectProposal();
  renderTurns();
  renderMoves();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ------------------------------------------------------------------ nodes
const METER_LABEL = { margin: 'US margin', renewals: 'Renewals', brno: 'Brno', budget: 'Growth budget', alignment: 'Alignment' };
const HIDDEN_LABEL = { seaRev: 'SEA revenue', usVol: 'US volume' };
function effectChip(e) {
  if (e.kind === 'hidden') {
    return `<span class="chip hiddenfx" title="${esc(e.label)} (hidden state)">${HIDDEN_LABEL[e.key] || e.key} ${e.delta >= 0 ? '+' : '−'}${fmt.n1(Math.abs(e.delta))}%</span>`;
  }
  if (e.set) return `<span class="chip ${e.delta < R.ALIGN_RED ? 'bad' : e.delta < R.ALIGN_AMBER ? '' : 'good'}" title="${esc(e.label)}">${METER_LABEL[e.key]} = ${fmt.n0(e.delta)}/100</span>`;
  const unit = { margin: ' pts', renewals: ' pts', brno: ' h/wk', budget: 'M', alignment: '' }[e.key];
  const val = e.key === 'budget' ? fmt.m(Math.abs(e.delta)) : e.key === 'brno' || e.key === 'alignment' ? fmt.n0(Math.abs(e.delta)) : fmt.n1(Math.abs(e.delta));
  return `<span class="chip ${e.delta >= 0 ? 'good' : 'bad'}" title="${esc(e.label)}">${METER_LABEL[e.key]} ${e.delta >= 0 ? '+' : '−'}${e.key === 'budget' ? 'EUR ' : ''}${val}${unit}</span>`;
}
function whyChips(ids) {
  return `<div class="whyrow">Why: ${ids.filter(hasFact).map((id) => `<button class="chip why" data-fact="${esc(id)}">${esc(id)}</button>`).join('')}</div>`;
}
function cardNode(c) {
  const n = el('div', `rcard ${c.side}`);
  n.innerHTML = `
    <div class="face back">${c.side === 'inside' ? 'Inside the company' : 'Outside the company'}</div>
    <div class="face front">
      <div class="side">${c.side === 'inside' ? 'Inside' : 'Outside'}</div>
      <div class="who">${esc(c.name)}</div>
      <div class="role">${esc(c.role)}</div>
      <div class="quote">“${esc(c.quote)}”</div>
      <div class="action"><b>What they do:</b> ${esc(c.action)}</div>
      ${c.effects.length ? `<div class="chips">${c.effects.map(effectChip).join('')}</div>` : '<div class="chips"><span class="chip hiddenfx">No meter change</span></div>'}
      ${whyChips(c.why)}
    </div>`;
  return n;
}
function alertNode(a) {
  const m = meterDefs().find((x) => x.id === a.meter);
  const n = el('div', `alert ${a.level === 'stale' ? 'stale' : a.level}`);
  const val = `${meterText(a.meter, a.value)}${m.unit === '%' ? '%' : ' ' + m.unit}`;
  const thr = `${meterText(a.meter, a.threshold)}${m.unit === '%' ? '%' : ' ' + m.unit}`;
  const owner = `${esc(a.owner.name)}${a.owner.role ? ` (${esc(a.owner.role)})` : ''}`;
  if (a.level === 'stale') {
    n.innerHTML = `<div class="ah">Tripwire crossed, record not updated · ${esc(m.label)}</div>
      <div class="ab">Weekly data: <b>${val}</b>, below ${thr} for ${a.stale.weeks} weeks (since ${fmt.date(a.stale.since)}). The decision record still says: <b>“${esc(a.stale.record)}”</b>. Instrument last read ${a.stale.days} days ago.</div>
      <div class="ab">Invalidates: <b>${esc(a.decisionTitle)}</b> · Assumption owner: <b>${owner}</b></div>`;
  } else {
    n.innerHTML = `<div class="ah">Tripwire ${a.level === 'red' ? '· red' : '· amber'} · ${esc(m.label)} ${val} (threshold ${thr})</div>
      <div class="ab">Invalidates: <b>${esc(a.decisionTitle)}</b></div>
      <div class="ab">Rests on: ${esc(a.assumption)} · Owner: <b>${owner}</b></div>`;
  }
  return n;
}
function renderEvent(ev) {
  const box = $('#event');
  box.className = 'event';
  box.innerHTML = `<div class="eventcard"><div class="et">${esc(ev.title)}</div><div>${esc(ev.body)}</div>
    ${ev.effects.length ? `<div class="chips">${ev.effects.map(effectChip).join('')}</div>` : ''}
    ${whyChips(ev.why)}</div>`;
  $('#tripwires').innerHTML = `<div class="tripwires"><table><thead><tr><th>Proposal tripwire (tariff)</th><th>Now</th><th>Revisit when</th><th></th></tr></thead><tbody>
    ${ev.tripwires.map((t) => `<tr><td>${esc(t.label)}</td><td>${fmt.n1(t.value)}%</td><td>${esc(t.rule)}</td><td><span class="status ${t.fired ? 'fired' : 'quiet'}">${t.fired ? 'FIRED' : 'not fired'}</span></td></tr>`).join('')}
  </tbody></table></div>`;
}
function addTimeline(turn, moves, res) {
  const li = el('li');
  const alerts = [...res.alerts, ...res.event.alerts];
  li.innerHTML = `<span class="tq">${TURNS[turn - 1].label}</span> · Moves: ${moves.length ? moves.map((m) => esc(moveDef(m).title)).join(', ') : 'none (policies carry on)'}
    <ul>${res.cards.map((c) => `<li><b>${esc(c.name)}:</b> ${esc(c.action)}</li>`).join('')}
    ${alerts.map((a) => `<li class="${a.level === 'red' ? 'tred' : 'tamber'}">Alert: ${esc(meterDefs().find((m) => m.id === a.meter).label)} ${a.level === 'stale' ? '(stale record)' : a.level}: ${esc(a.decisionTitle)}</li>`).join('')}
    <li><b>Event:</b> ${esc(res.event.title)}</li></ul>`;
  $('#timeline').appendChild(li);
  li.scrollIntoView({ block: 'nearest' });
}

// ------------------------------------------------------------------ final screen (board summary)
function showFinal() {
  const d = buildDebrief(ui.state, ui.path);
  const box = $('#finalBox');
  const mdefs = d.meterDefs;
  const unit = (m) => (m.unit === '%' ? '%' : ' ' + m.unit);
  const row = (label, a, b, higherBetter = true, fmtv = (x) => x) => {
    const cls = a === b ? ['', ''] : (a > b) === higherBetter ? ['better', 'worse'] : ['worse', 'better'];
    return `<tr><th>${esc(label)}</th><td class="${cls[0]}">${fmtv(a)}</td><td class="${cls[1]}">${fmtv(b)}</td></tr>`;
  };
  const meterRows = mdefs.map((m) => row(m.label, d.you.meters[m.id] ?? 0, d.other.meters[m.id] ?? 0, true,
    (v) => `<span class="dot ${bandFor(ui.state, m.id, v)}"></span>${meterText(m.id, v)}${unit(m)}`)).join('');
  const moveRows = [0, 1, 2].map((i) => `<tr><th>${TURNS[i].label} moves</th><td>${esc((d.you.moves[i] || []).join(', ') || 'none')}</td><td>${esc((d.other.moves[i] || []).join(', ') || 'none')}</td></tr>`).join('');
  box.innerHTML = `
    <div class="eyebrow">Board summary · end of ${TURNS[2].label}</div>
    <h1>What the simulation exposed</h1>
    <div class="notpred">This is not a forecast of 2027. The rules are deliberately simple and every figure traces to the Vireon data or a documented game rule.
      The point is to expose the weaknesses and interactions the proposal does not show, while there is still time to fix them.</div>

    <div class="scorebig"><div class="num">${d.you.score.total}<span>/100</span></div>
      <div><div><b>Your path</b> vs <b>${esc(d.alt.label)}</b>: ${d.other.score.total}/100</div>
      <div class="formula">${esc(d.formula)}</div>
      <div class="formula">${d.you.score.parts.map((p) => `${p.label}: (${meterText(p.id, p.value)} − ${meterText(p.id, p.red)}) ÷ (${meterText(p.id, p.good)} − ${meterText(p.id, p.red)}) → ${fmt.n1(p.points)}`).join(' · ')}</div></div></div>

    <h2>Your path vs ${esc(d.alt.label.toLowerCase())}</h2>
    <p class="muted small">${esc(d.alt.note)}</p>
    <table class="cmp"><thead><tr><th></th><th>Your path</th><th>${esc(d.alt.label)}</th></tr></thead><tbody>
      ${row('Score', d.you.score.total, d.other.score.total)}
      ${meterRows}
      ${row('SEA revenue per quarter (EUR M)', d.you.seaRevQ, d.other.seaRevQ, true, (v) => `${fmt.m(v)} <span class="muted small">(start ${fmt.m(d.you.seaRevBase)})</span>`)}
      ${row('US equipment revenue per quarter (EUR M)', d.you.usRevQ, d.other.usRevQ, true, (v) => `${fmt.m(v)} <span class="muted small">(start ${fmt.m(d.you.usRevBase)})</span>`)}
      ${row('Service value lost (EUR a year)', d.you.serviceLost, d.other.serviceLost, false, (v) => fmt.eur(v))}
      ${row('US orders slipped', d.you.slipped, d.other.slipped, false)}
      ${row('Harbor Ridge commission (%)', d.you.commission, d.other.commission, false, (v) => fmt.n0(v))}
      ${moveRows}
    </tbody></table>
    <p class="muted small">Revenue rows start from the last 12 months of actuals (revenue_margin_monthly.csv) and move by the game rules in rules.js; read them as directions, not forecasts.</p>

    <h2>3 things you didn't see coming</h2>
    <div class="surprises">${d.surprises.map((x, i) => `<div class="surprise"><div class="n">${i + 1}</div><div class="t">${esc(x.title)}</div><div class="b">${esc(x.body)}</div>${whyChips(x.why)}</div>`).join('')}</div>

    <h2>Signals to watch</h2>
    <table class="cmp"><thead><tr><th>Signal</th><th>Revisit when</th><th>Latest reading</th><th>Source</th></tr></thead><tbody>
      ${d.signals.map((x) => `<tr><td>${esc(x.signal)}</td><td>${esc(x.threshold)}</td><td>${esc(x.now)}</td><td>${whyChips(x.why)}</td></tr>`).join('')}
    </tbody></table>

    <h2>Decision points</h2>
    <table class="cmp"><thead><tr><th>When</th><th>Decision</th><th>Source</th></tr></thead><tbody>
      ${d.decisions.map((x) => `<tr><td><b>${esc(x.when)}</b></td><td>${esc(x.what)}</td><td>${whyChips(x.why)}</td></tr>`).join('')}
    </tbody></table>

    <h2>How team alignment was scored</h2>
    <table class="cmp"><thead><tr><th>Incentive component (incentive_plan_2027.csv)</th><th>Score for your budget</th></tr></thead><tbody>
      ${d.alignmentParts.map((p) => `<tr><td>${esc(p.short)}${p.rewritable ? '' : ' <span class="muted small">(needs the board; not rewritable in December)</span>'}</td><td>${p.value > 0 ? '+1 pays for it' : p.value < 0 ? '−1 pulls effort elsewhere' : '0 neutral'}</td></tr>`).join('')}
    </tbody></table>
    <p class="formula">Alignment = round(50 + 50 × average score)${ui.state.hidden.pivot ? ` − ${R.SALES_PIVOT_PENALTY} (sales pivot to the US after the tariff deal)` : ''} = ${ui.state.meters.alignment}</p>

    <div class="finalbtns"><button class="primary big" id="againBtn">Play again</button><button class="secondary big" id="altBtn">Play the proposal as written</button><button class="ghost big" id="closeFinal">Back to the board</button></div>`;
  $('#finalScreen').classList.remove('hidden');
  $('#finalScreen').scrollTop = 0;
  $('#againBtn').onclick = () => { ui.proposalMode = false; reset(); $('#startScreen').classList.remove('hidden'); };
  $('#altBtn').onclick = () => { ui.proposalMode = true; reset(); };
  $('#closeFinal').onclick = () => { $('#finalScreen').classList.add('hidden'); const nb = $('#nextBtn'); nb.textContent = 'See the board summary'; nb.classList.remove('hidden'); };
}

// ------------------------------------------------------------------ facts drawer + popover
function renderDrawer(filter = '') {
  const q = filter.trim().toLowerCase();
  const groups = {};
  let n = 0;
  for (const x of factList()) {
    const hay = `${x.id} ${x.label} ${x.value} ${x.source_file} ${x.note}`.toLowerCase();
    if (q && !hay.includes(q)) continue;
    (groups[x.group] ||= []).push(x);
    n++;
  }
  $('#factCount').textContent = `(${n})`;
  $('#factList').innerHTML = Object.entries(groups).map(([g, xs]) => `<div class="factgroup"><h3>${esc(g)}</h3>${xs.map(factHtml).join('')}</div>`).join('');
}
function factValue(x) {
  const v = typeof x.value === 'number' ? (Number.isInteger(x.value) ? x.value.toLocaleString('en-US') : String(Math.round(x.value * 10000) / 10000)) : x.value;
  return `${esc(v)}${x.unit && x.unit !== 'date' ? ' <span class="muted small">' + esc(x.unit) + '</span>' : ''}`;
}
function factHtml(x) {
  return `<div class="fact" id="fact-${esc(x.id)}"><div class="fl">${esc(x.label)}</div><div class="fv">${factValue(x)}</div>
    ${x.note ? `<div class="fm">${esc(x.note)}</div>` : ''}<div class="fm">id <b>${esc(x.id)}</b> · source <b>${esc(x.source_file)}</b></div></div>`;
}
function openDrawer(highlightId) {
  $('#drawer').classList.add('open');
  $('#drawer').setAttribute('aria-hidden', 'false');
  if (highlightId) {
    $('#factSearch').value = '';
    renderDrawer();
    const n = document.getElementById('fact-' + highlightId);
    if (n) { n.classList.add('hl'); n.scrollIntoView({ block: 'center' }); }
  }
}
function openFact(id) {
  const x = fact(id);
  const p = $('#factPop');
  p.innerHTML = `<div class="fl">${esc(x.label)}</div><div class="fv">${factValue(x)}</div>${x.note ? `<div class="fm">${esc(x.note)}</div>` : ''}
    <div class="fm">id <b>${esc(x.id)}</b> · source <b>${esc(x.source_file)}</b></div>
    <div class="row"><button class="ghost" data-act="all">Show in fact list</button><button class="primary" data-act="close">Close</button></div>`;
  p.classList.remove('hidden');
  p.querySelector('[data-act="close"]').onclick = () => p.classList.add('hidden');
  p.querySelector('[data-act="all"]').onclick = () => { p.classList.add('hidden'); openDrawer(id); };
}

// ------------------------------------------------------------------ events
function bindGlobal() {
  $('#commitBtn').addEventListener('click', commit);
  $('#nextBtn').addEventListener('click', nextTurn);
  $('#restartBtn').addEventListener('click', () => { ui.proposalMode = false; reset(); $('#startScreen').classList.remove('hidden'); });
  $('#factsBtn').addEventListener('click', () => openDrawer());
  $('#drawerClose').addEventListener('click', () => { $('#drawer').classList.remove('open'); $('#drawer').setAttribute('aria-hidden', 'true'); });
  $('#factSearch').addEventListener('input', (e) => renderDrawer(e.target.value));
  $('#quickBtn').addEventListener('click', () => { ui.proposalMode = true; $('#startScreen').classList.add('hidden'); reset(); });
  $('#freeBtn').addEventListener('click', () => { ui.proposalMode = false; $('#startScreen').classList.add('hidden'); reset(); });
  document.addEventListener('click', (e) => {
    const chip = e.target.closest('[data-fact]');
    if (chip) { e.stopPropagation(); openFact(chip.dataset.fact); }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { $('#factPop').classList.add('hidden'); $('#drawer').classList.remove('open'); }
  });
}

// ------------------------------------------------------------------ autoplay (?auto=proposal | ?auto=strong)
async function autoplay(kind) {
  $('#startScreen').classList.add('hidden');
  const paths = {
    proposal: PROPOSAL_PATH,
    strong: [['budget_sea', 'incentives', 'brno_fix'], ['pp_grant', 'ren_discount'], ['hr_reneg']],
  };
  const path = paths[kind] || PROPOSAL_PATH;
  ui.proposalMode = kind === 'proposal';
  reset();
  for (let i = 0; i < 3; i++) {
    ui.selection = new Set(path[i]);
    renderMoves();
    await commit();
    await sleep(400);
    nextTurn();
    await sleep(200);
  }
  document.title = 'AUTOPLAY DONE ' + document.title;
}

boot().catch((err) => {
  console.error(err);
  document.body.insertAdjacentHTML('afterbegin', `<div style="background:#ef5b5b;color:#000;padding:12px 20px;font-weight:700">Could not start: ${esc(err.message)}</div>`);
});
