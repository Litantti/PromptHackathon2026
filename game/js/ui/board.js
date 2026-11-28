// ui/board.js: the game screen. Rendering and animation only; all numbers come from js/core.
import {
  createGame, beginTurn, ruleReactions, finishTurn, validateSelection, moveBlocked, band, meterOf, signalOf, actorOf, moveOf, turnLabel, isOver,
} from '../core/engine.js';
import { validateAiReactions } from '../core/validate.js';
import { thresholdText } from '../core/summary.js';
import { $, $$, esc, sleep, num, withUnit, signed, toast } from './dom.js';
import { icon, ACTOR_TYPE_ICON, CATEGORY_ICON } from './icons.js';
import { infoBtn } from './info.js';

const FLIP_MS = 600;
let G = null;     // current game
let CTX = null;   // app context: { mode, aiAvailable, onFinish(state, path) }

export function startGame(scn, ctx) {
  CTX = ctx;
  G = { scn, s: createGame(scn), selection: new Set(), busy: false, path: [], shown: {}, quick: ctx.quickPath || null };
  G.shown = { ...G.s.meters };
  $('#cards').innerHTML = '';
  $('#alerts').innerHTML = '';
  $('#timeline').innerHTML = '';
  resetEvent();
  $('#nextBtn').classList.add('hidden');
  renderMeters(true);
  renderTurns();
  preselect();
  renderMoves();
}
export function currentGame() { return G; }

// ------------------------------------------------------------------ helpers
const meterShort = (scn, id) => (meterOf(scn, id) || signalOf(scn, id) || { name: id }).name;
function effectText(scn, e) {
  const def = e.meter ? meterOf(scn, e.meter) : signalOf(scn, e.signal);
  const val = e.set !== undefined ? `→ ${withUnit(e.set, def)}` : `${signed(e.delta, def.decimals ?? 0)}${def.unit === '%' ? ' pts' : def.unit ? ' ' + def.unit : ''}`;
  const tags = [];
  if (e.when) tags.push('if conditions hold');
  if (e.delay) tags.push(e.delay === 1 ? 'next turn' : `in ${e.delay} turns`);
  return `${def.name} ${val}${tags.length ? ` (${tags.join(', ')})` : ''}${e.label ? ': ' + e.label : ''}`;
}
function chip(scn, ap, via = false) {
  const def = ap.kind === 'signal' ? signalOf(scn, ap.id) : meterOf(scn, ap.id);
  const good = ap.kind === 'signal' ? null : (def.higherIsBetter ? ap.delta > 0 : ap.delta < 0);
  const cls = ap.kind === 'signal' ? 'sig' : Math.abs(ap.delta) < 1e-9 ? '' : good ? 'good' : 'bad';
  const d = def.decimals ?? 0;
  const txt = ap.set && ap.kind === 'signal' ? `${def.name} → ${withUnit(ap.after, def)}` : `${def.name} ${signed(ap.delta, d)}`;
  return `<span class="chip ${cls}${via ? ' via' : ''}" title="${esc(ap.label || '')}">${esc(txt)}</span>`;
}

// ------------------------------------------------------------------ top: turns + meters
function renderTurns() {
  const { scn, s } = G;
  $('#turns').innerHTML = scn.decision.turnLabels.map((l, i) => `<span class="turnpill ${i + 1 === s.turn ? 'active' : i + 1 < s.turn ? 'done' : ''}">${esc(l)}</span>`).join('');
  const t = Math.min(s.turn, scn.decision.turns);
  $('#turnSub').textContent = isOver(scn, s) ? 'Game over' : (scn.decision.turnNotes?.[t - 1] || turnLabel(scn, t));
  $('#movesInfo').innerHTML = infoBtn({
    title: 'How a turn works',
    what: `Pick ${s.turn === scn.decision.chooseInTurn && !s.alternative ? 'one option for the decision and ' : ''}up to ${scn.decision.movesPerTurn} moves, then commit. Actors respond one by one, meters move, tripwires fire, then an event hits.`,
    lines: ['Moves you do not repeat keep running as policies.', 'Some moves only exist in certain turns, or once.'],
  }, 'How a turn works');
}

function meterInfo(m) {
  const asm = G.scn.assumptions.filter((a) => a.meter === m.id);
  const lines = [];
  if (m.red !== undefined) lines.push(`Red: ${m.higherIsBetter ? 'below' : 'above'} ${withUnit(m.red, m)}`);
  if (m.amber !== undefined) lines.push(`Amber: ${m.higherIsBetter ? 'below' : 'above'} ${withUnit(m.amber, m)}`);
  lines.push(`Healthy: ${withUnit(m.good, m)} · start ${withUnit(m.start, m)}`);
  for (const a of asm) lines.push(`Tripwire: ${a.statement} (owner: ${a.owner || 'none'})`);
  return infoBtn({ title: m.name, what: m.explanation, why: m.why, lines, formula: m.formula, facts: m.facts }, `About ${m.name}`);
}
function renderMeters(build = false) {
  const { scn } = G;
  const wrap = $('#meters');
  wrap.style.setProperty('--n', scn.meters.length);
  if (build) {
    wrap.innerHTML = scn.meters.map((m) => `
      <div class="meter" data-id="${esc(m.id)}">
        <div class="m-head">${icon(m.icon, 'm-ic')}<span class="m-name">${esc(m.name)}</span>${meterInfo(m)}</div>
        <div class="m-val"><span data-val></span></div>
        <div class="bar"><div class="fill" data-fill></div>${m.amber !== undefined ? '<div class="tick amber" data-amber></div>' : ''}${m.red !== undefined ? '<div class="tick red" data-red></div>' : ''}</div>
      </div>`).join('');
  }
  for (const m of scn.meters) updateMeter(m.id, G.shown[m.id], false);
}
const pos = (m, v) => Math.max(0, Math.min(100, ((v - m.min) / (m.max - m.min)) * 100));
function updateMeter(id, v, pulse = true) {
  const m = meterOf(G.scn, id);
  const d = document.querySelector(`.meter[data-id="${id}"]`);
  if (!d) return;
  const a = d.querySelector('[data-amber]');
  const r = d.querySelector('[data-red]');
  if (a) a.style.left = pos(m, m.amber) + '%';
  if (r) r.style.left = pos(m, m.red) + '%';
  d.querySelector('[data-fill]').style.width = pos(m, v) + '%';
  const b = band(m, v);
  const prev = d.dataset.band;
  d.className = `meter ${b}`;
  d.dataset.band = b;
  d.setAttribute('aria-label', `${m.name}: ${withUnit(v, m)} (${b})`);
  tween(d.querySelector('[data-val]'), m, v);
  if (pulse && prev && prev !== b) { void d.offsetWidth; d.classList.add('pulse'); }
}
function tween(node, m, to) {
  const from = node.dataset.num === undefined || node.dataset.num === '' ? null : Number(node.dataset.num);
  node.dataset.num = String(to);
  if (from === null || from === to) { node.textContent = withUnit(to, m); return; }
  const t0 = performance.now();
  const step = (now) => {
    const k = Math.min(1, (now - t0) / 700);
    const e = 1 - Math.pow(1 - k, 3);
    node.textContent = withUnit(from + (to - from) * e, m);
    if (k < 1 && node.dataset.num === String(to)) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
function animateApplied(list) {
  for (const ap of list) if (ap.kind === 'meter') { G.shown[ap.id] = ap.after; updateMeter(ap.id, ap.after); }
}
function snap(meters) { for (const k of Object.keys(meters)) { G.shown[k] = meters[k]; updateMeter(k, meters[k]); } }

// ------------------------------------------------------------------ moves
function preselect() {
  if (G.quick) G.selection = new Set(G.quick[G.s.turn - 1] || []);
}
function moveInfo(m) {
  const lines = [];
  if (m.cost) lines.push(`Cost: ${m.cost}`);
  for (const e of m.effects || []) lines.push(effectText(G.scn, e));
  for (const e of m.ongoing || []) lines.push(`${effectText(G.scn, e)} (every later turn)`);
  if (m.turns) lines.push(`Available in: ${m.turns.map((t) => turnLabel(G.scn, t)).join(', ')}`);
  if (m.once) lines.push('Can be played once.');
  if (m.excludes?.length) lines.push(`Not with: ${m.excludes.map((x) => moveOf(G.scn, x)?.name || x).join(', ')}`);
  if (!(m.effects || []).length && !(m.ongoing || []).length) lines.push('No direct meter effect: it changes how others respond.');
  return infoBtn({ title: m.name, what: m.description || m.summary, lines, facts: m.facts }, `About ${m.name}`);
}
function moveCard(m, blocked, current) {
  const sel = G.selection.has(m.id);
  return `<div class="move ${sel ? 'selected' : ''} ${blocked ? 'blocked' : ''}">
      <button type="button" class="move-main" data-move="${esc(m.id)}" ${blocked || G.busy ? 'disabled' : ''} aria-pressed="${sel}">
        <span class="mv-ic">${icon(m.icon || CATEGORY_ICON[m.category] || 'dot')}</span>
        <span class="mv-body"><span class="mv-name">${esc(m.name)}</span><span class="mv-cost">${esc(m.cost)}</span><span class="mv-line">${esc(blocked || m.summary)}</span></span>
        ${current ? '<span class="badge">current</span>' : ''}
      </button>${moveInfo(m)}</div>`;
}
function renderMoves() {
  const { scn, s } = G;
  const list = $('#moveList');
  if (isOver(scn, s)) { list.innerHTML = ''; $('#commitBtn').disabled = true; return; }
  const chooseNow = scn.decision.alternatives.length && s.turn === scn.decision.chooseInTurn && !s.alternative;
  const groups = [];
  if (chooseNow) groups.push({ title: scn.decision.question, cls: 'decision', info: infoBtn({ title: 'The decision', what: scn.decision.move ? `Move being tested: ${scn.decision.move}.` : '', lines: [scn.decision.context || '', ...scn.decision.alternatives.map((a) => `${a.name}: ${a.summary || ''}`)].filter(Boolean) }), moves: scn.decision.alternatives.map((a) => moveOf(scn, a.moveId)) });
  const cats = {};
  for (const m of scn.moves) if (!m.alternative) (cats[m.category] ||= []).push(m);
  for (const [c, ms] of Object.entries(cats)) groups.push({ title: c[0].toUpperCase() + c.slice(1), icon: CATEGORY_ICON[c] || 'dot', moves: ms });
  list.innerHTML = groups.map((g) => `<div class="movegroup ${g.cls || ''}"><h3>${g.icon ? icon(g.icon, 'gh-ic') : ''}${esc(g.title)} ${g.info || ''}</h3><div class="mgrid">
      ${g.moves.map((m) => moveCard(m, moveBlocked(scn, s, m), m.sets && Object.entries(m.sets).every(([k, v]) => s.flags[k] === v) && !m.once)).join('')}</div></div>`).join('');
  $$('[data-move]', list).forEach((b) => b.addEventListener('click', () => toggle(b.dataset.move)));
  const ids = [...G.selection];
  const err = validateSelection(scn, s, ids);
  $('#selInfo').textContent = err ? err : ids.length ? `${ids.length} selected` : 'No moves: policies carry on';
  $('#selInfo').classList.toggle('warn', !!err && ids.length > 0);
  $('#commitBtn').disabled = !!err || G.busy;
}
function toggle(id) {
  if (G.busy) return;
  const { scn } = G;
  const m = moveOf(scn, id);
  const sel = G.selection;
  if (sel.has(id)) sel.delete(id);
  else {
    if (m.alternative) for (const x of [...sel]) if (moveOf(scn, x).alternative) sel.delete(x);
    for (const x of m.excludes || []) sel.delete(x);
    for (const x of [...sel]) if ((moveOf(scn, x).excludes || []).includes(id)) sel.delete(x);
    const others = [...sel].filter((x) => !moveOf(scn, x).alternative);
    if (!m.alternative && others.length >= scn.decision.movesPerTurn) { toast(`At most ${scn.decision.movesPerTurn} moves besides the decision. Deselect one first.`, 'warn'); return; }
    sel.add(id);
  }
  renderMoves();
}

// ------------------------------------------------------------------ reactions
function actorCard(c, attributed) {
  const { scn } = G;
  const a = actorOf(scn, c.actor);
  const src = c.source === 'ai' ? 'Live AI (validated, effects clamped)' : c.source === 'template' ? `Generic rule-based template (${c.template})` : 'Scenario rule';
  const info = infoBtn({
    title: a.name, what: c.detail || '', lines: [a.goal ? `Goal: ${a.goal}` : '', a.cares ? `Cares about: ${a.cares}` : '', a.levers?.length ? `Levers: ${a.levers.join(', ')}` : '', `Source: ${src}`].filter(Boolean), facts: c.facts,
  }, `Why ${a.name} responds this way`);
  const chips = [...(c.applied || []).map((ap) => chip(scn, ap)), ...attributed.map((ap) => chip(scn, ap, true))];
  return `<div class="rcard ${a.side}" data-actor="${esc(a.id)}">
    <div class="face back">${icon(ACTOR_TYPE_ICON[a.type], 'back-ic')}</div>
    <div class="face front">
      <div class="rc-head"><span class="avatar ${a.side}">${icon(ACTOR_TYPE_ICON[a.type])}</span><span class="rc-who"><span class="rc-name">${esc(a.name)}</span><span class="rc-type">${esc(a.side)} · ${esc(a.type)}${c.source === 'ai' ? ' · AI' : ''}</span></span>${info}</div>
      <div class="rc-quote">“${esc(c.quote)}”</div>
      <div class="chips">${chips.join('') || '<span class="chip quiet">No meter change</span>'}</div>
    </div></div>`;
}
function newsCard(e) {
  const info = infoBtn({ title: e.name, what: e.description, facts: e.facts }, `About ${e.name}`);
  return `<div class="rcard news"><div class="face back">${icon('news', 'back-ic')}</div><div class="face front">
    <div class="rc-head"><span class="avatar news">${icon('news')}</span><span class="rc-who"><span class="rc-name">${esc(e.name)}</span><span class="rc-type">news</span></span>${info}</div>
    <div class="rc-quote">${esc(e.summary || '')}</div><div class="chips">${e.applied.map((ap) => chip(G.scn, ap)).join('')}</div></div></div>`;
}
function movesCard(record, applied) {
  const names = record.moveLog.map((m) => m.name);
  const info = infoBtn({ title: 'Your moves this turn', what: names.length ? names.join(' · ') : 'No new moves; earlier policies carry on.', lines: applied.map((ap) => `${meterShort(G.scn, ap.id)} ${signed(ap.delta, 2)}: ${ap.label || ''}`) }, 'Your moves');
  return `<div class="rcard you"><div class="face back">${icon('flag', 'back-ic')}</div><div class="face front">
    <div class="rc-head"><span class="avatar you">${icon('flag')}</span><span class="rc-who"><span class="rc-name">Your moves</span><span class="rc-type">${esc(turnLabel(G.scn, record.turn))}</span></span>${info}</div>
    <div class="rc-quote">${esc(names.length ? names.join(' · ') : 'Policies carry on.')}</div>
    <div class="chips">${applied.map((ap) => chip(G.scn, ap)).join('') || '<span class="chip quiet">No direct change</span>'}</div></div></div>`;
}
function alertNode(al) {
  const { scn } = G;
  const n = document.createElement('div');
  if (al.assumption) {
    const a = scn.assumptions.find((x) => x.id === al.assumption);
    const def = a.meter ? meterOf(scn, a.meter) : signalOf(scn, a.signal);
    n.className = `alert ${al.level}`;
    const head = al.kind === 'already' ? `${def.name} already ${thresholdText(scn, a)}` : `${def.name} ${thresholdText(scn, a)}`;
    n.innerHTML = `${icon('alert', 'al-ic')}<span class="al-text"><b>${esc(head)}</b><span class="al-sub">${esc(withUnit(al.value, def))} · owner: ${esc(a.owner || 'none')}</span></span>${infoBtn({
      title: 'Tripwire: ' + def.name, what: a.statement,
      lines: [`Breaks decision: ${a.decision || 'not recorded'}`, `Assumption owner: ${a.owner || 'no owner recorded'}`, `Now: ${withUnit(al.value, def)} · threshold ${thresholdText(scn, a)}`, a.recordedStatus ? `The decision record says: "${a.recordedStatus}"` : '', al.kind === 'already' ? 'It was already breached when the game started.' : ''].filter(Boolean),
      facts: a.facts }, `Tripwire details for ${def.name}`)}`;
  } else {
    const m = meterOf(scn, al.meter);
    n.className = 'alert red';
    n.innerHTML = `${icon('alert', 'al-ic')}<span class="al-text"><b>${esc(m.name)} in the red</b><span class="al-sub">${esc(withUnit(al.value, m))}</span></span>${infoBtn({ title: m.name, what: `${m.name} crossed its red line (${withUnit(m.red, m)}).`, facts: m.facts })}`;
  }
  return n;
}

// ------------------------------------------------------------------ commit
async function fetchAi(begun, ruleCards) {
  const { scn } = G;
  const w = begun.w;
  const payload = {
    scenario: scn, turn: w.turn, turnLabel: turnLabel(scn, w.turn), moves: w.now, alternative: w.alternative, meters: w.meters, signals: w.signals, flags: w.flags,
    history: G.s.history.map((h) => ({ turn: h.turn, moves: h.moves, events: h.events.map((e) => e.name) })),
    ruleCards: ruleCards.map((c) => ({ actorId: c.actor, quote: c.quote, effects: (c.effects || []).filter((e) => e.meter).map((e) => ({ meter: e.meter, delta: e.delta ?? null, set: e.set ?? null })) })),
  };
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 130000);
  try {
    const r = await fetch('api/reactions', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload), signal: ctrl.signal });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || `server returned ${r.status}`);
    const v = validateAiReactions(scn, j);
    if (!v.cards) throw new Error(v.problems.join(' '));
    if (v.problems.length) console.info('Live AI adjustments:', v.problems);
    return v.cards;
  } finally { clearTimeout(timer); }
}

export async function commit() {
  const { scn, s } = G;
  const ids = [...G.selection];
  if (G.busy || validateSelection(scn, s, ids)) return null;
  G.busy = true;
  renderMoves();
  $('#cards').innerHTML = '';
  $('#alerts').innerHTML = '';
  resetEvent('Waiting for the responses…');
  const begun = beginTurn(scn, s, ids);
  let cards = ruleReactions(scn, begun.w);
  if (CTX.mode === 'ai' && CTX.aiAvailable) {
    $('#reactSub').innerHTML = `${icon('bolt', 'spin')} Asking the actors (live AI)…`;
    try { cards = await fetchAi(begun, cards); } catch (e) { toast(`Live AI unavailable (${e.message}). Using rule-based reactions.`, 'warn'); }
  }
  const { state, record } = finishTurn(scn, begun, cards);
  G.path.push(ids);
  $('#reactSub').textContent = `${turnLabel(scn, record.turn)}: ${record.cards.length} respond`;

  // Animation: news → your moves → each actor (one by one).
  const box = $('#cards');
  const steps = [];
  for (const e of record.startEvents) steps.push({ html: newsCard(e), applied: e.applied });
  const direct = [...record.carried, ...record.moveLog.flatMap((m) => m.applied)];
  if (record.moveLog.length || direct.length) steps.push({ html: movesCard(record, direct), applied: direct });
  for (const c of record.cards) {
    const attributed = direct.filter((ap) => ap.actor === c.actor);
    steps.push({ html: actorCard(c, attributed), applied: c.applied || [] });
  }
  for (const [i, st] of steps.entries()) {
    box.insertAdjacentHTML('beforeend', st.html);
    const node = box.lastElementChild;
    await sleep(i === 0 ? 120 : FLIP_MS);
    node.classList.add('flipped');
    animateApplied(st.applied);
  }
  await sleep(300);
  snap(record.afterReactions.meters);
  for (const al of record.alerts) { $('#alerts').appendChild(alertNode(al)); await sleep(250); }

  await sleep(400);
  G.s = state;
  renderEvent(record);
  snap(state.meters);
  for (const al of record.eventAlerts) $('#alerts').appendChild(alertNode(al));
  addTimeline(record);
  renderTurns();
  const nb = $('#nextBtn');
  nb.innerHTML = isOver(scn, state) ? `See the board summary ${icon('arrowRight')}` : `Next: ${esc(turnLabel(scn, state.turn))} ${icon('arrowRight')}`;
  nb.classList.remove('hidden');
  G.busy = false;
  G.selection = new Set();
  $('#moveList').querySelectorAll('button.move-main').forEach((b) => { b.disabled = true; });
  $('#commitBtn').disabled = true;
  $('#selInfo').textContent = 'Committed.';
  return record;
}

export function next() {
  $('#nextBtn').classList.add('hidden');
  if (isOver(G.scn, G.s)) { CTX.onFinish(G.s, G.path); return; }
  $('#cards').innerHTML = '';
  $('#alerts').innerHTML = '';
  $('#reactSub').textContent = 'Commit to see how others respond.';
  resetEvent();
  preselect();
  renderTurns();
  renderMoves();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ------------------------------------------------------------------ event + signals + timeline
function resetEvent(text = "The quarter's surprise appears here.") {
  $('#event').className = 'event muted';
  $('#event').textContent = text;
  $('#signals').innerHTML = '';
}
function renderEvent(record) {
  const { scn } = G;
  const box = $('#event');
  box.className = 'event';
  box.innerHTML = record.events.length ? record.events.map((e) => `<div class="eventcard">
      <div class="ev-head">${icon('news', 'ev-ic')}<span class="ev-title">${esc(e.name)}</span>${infoBtn({ title: e.name, what: e.description, facts: e.facts }, `About ${e.name}`)}</div>
      <div class="ev-line">${esc(e.summary || '')}</div>
      <div class="chips">${e.applied.map((ap) => chip(scn, ap)).join('')}</div></div>`).join('')
    : '<div class="muted">No surprise this time.</div>';
  if (record.signals.length) {
    $('#signals').innerHTML = `<div class="signals"><div class="sig-title">Tripwires on watched signals ${infoBtn({ title: 'Watched signals', what: 'Indicators the plan said to watch, with the level at which to revisit the decision. They are not scored.' })}</div>
      ${record.signals.map((x) => { const d = signalOf(scn, x.signal); return `<div class="sig ${x.fired ? 'fired' : ''}"><span class="sig-name">${esc(d.name)}</span><span class="sig-val">${esc(withUnit(x.value, d))}</span><span class="sig-rule">revisit ${esc(thresholdText(scn, scn.assumptions.find((a) => a.id === x.assumption)))}</span><span class="status">${x.fired ? 'FIRED' : 'quiet'}</span></div>`; }).join('')}</div>`;
  }
}
function addTimeline(record) {
  const { scn } = G;
  const li = document.createElement('li');
  const alerts = [...record.alerts, ...record.eventAlerts].filter((a) => a.kind !== 'already');
  li.innerHTML = `<span class="tl-turn">${esc(turnLabel(scn, record.turn))}</span>
    <span class="tl-moves">${record.moves.length ? record.moves.map((id) => esc(moveOf(scn, id).name)).join(' · ') : 'No new moves'}</span>
    <span class="tl-meta">${alerts.length ? `<span class="tl-alert">${icon('alert')} ${alerts.length} tripwire${alerts.length > 1 ? 's' : ''}</span>` : ''}${record.events.map((e) => `<span class="tl-event">${icon('news')} ${esc(e.name)}</span>`).join('')}</span>`;
  $('#timeline').appendChild(li);
}
