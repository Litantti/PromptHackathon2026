// ui/guide.js: the Guide, a text box under the table (and on the board summary). After every quarter, and once at the
// end, an AI writes an English overview of what happened and why; the player can ask follow-up questions.
// The answer streams from the game server (POST /api/guide, NDJSON lines). The game record comes from core/guide_context.js.
import { $, esc, store, apiHeaders, toast } from './dom.js';
import { icon } from './icons.js';

const S = {
  el: null, available: false, models: [], model: '', offline: '',
  messages: [], // { role, content, kind: 'overview'|'chat', hidden, title, model, pending, error, stopped, id }
  chips: [], ctrl: null, busy: false, open: false, inSummary: false, seq: 0,
  getContext: () => ({}), getQuestions: () => [],
};
const q = (sel) => (S.el ? S.el.querySelector(sel) : null);
const modelLabel = (id) => (S.models.find((m) => m.id === id) || {}).label || '';

// status: the server's /api/status (null without the game server). getContext(): the game record for the guide.
export function initGuide({ status, getContext, getQuestions }) {
  S.el = $('#guide');
  S.getContext = getContext;
  S.getQuestions = getQuestions;
  const g = status?.guide || {};
  S.available = !!g.available;
  S.models = g.models || [];
  const saved = store.get('srs.guideModel', '');
  S.model = S.models.some((m) => m.id === saved) ? saved : (g.default || S.models[0]?.id || '');
  S.offline = status ? 'The guide is off: start the game server with OPENROUTER_API_KEY or ANTHROPIC_API_KEY set.'
    : 'The guide needs the game server: run python3 game/server.py with OPENROUTER_API_KEY or ANTHROPIC_API_KEY set.';
  $('#guideMark').innerHTML = icon('sparkle');
  const sel = $('#guideModel');
  sel.innerHTML = S.models.map((m) => `<option value="${esc(m.id)}" ${m.id === S.model ? 'selected' : ''}>${esc(m.label)}</option>`).join('');
  sel.value = S.model;
  $('#guideModelWrap').classList.toggle('hidden', S.models.length < 2);
  sel.addEventListener('change', () => { S.model = sel.value; store.set('srs.guideModel', S.model); renderHead(); });
  $('#guideToggle').onclick = () => setOpen(!S.open);
  $('#guideChevron').onclick = () => setOpen(!S.open);
  $('#guideSend').onclick = () => (S.busy ? stop() : send());
  const ta = $('#guideInput');
  ta.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!S.busy) send(); } });
  ta.addEventListener('input', () => { ta.style.height = 'auto'; ta.style.height = `${Math.min(120, ta.scrollHeight || 38)}px`; });
  initResize();
  $('#guideLog').addEventListener('click', (e) => {
    const retry = e.target.closest && e.target.closest('[data-retry]');
    if (retry) retryAnswer(Number(retry.dataset.retry));
  });
  $('#guideChips').addEventListener('click', (e) => {
    const chip = e.target.closest && e.target.closest('[data-q]');
    if (chip && !S.busy) ask({ prompt: chip.dataset.q, kind: 'chat' });
  });
  render();
}

// Editor-style resizing on wide screens: drag the top edge of the open guide; the height is remembered.
const wide = () => typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(min-width: 1000px) and (min-height: 600px)').matches;
function applyHeight() {
  if (!S.el) return;
  const h = store.get('srs.guideHeight', 0);
  S.el.style.height = S.open && !S.inSummary && h && wide() ? `${Math.min(h, Math.round(window.innerHeight * 0.75))}px` : '';
}
function initResize() {
  const grip = $('#guideGrip');
  grip.addEventListener('pointerdown', (e) => {
    if (!S.open || S.inSummary || !wide()) return;
    e.preventDefault();
    const y0 = e.clientY;
    const h0 = S.el.getBoundingClientRect().height;
    S.el.classList.add('resizing');
    const move = (ev) => { S.el.style.height = `${Math.round(Math.max(160, Math.min(window.innerHeight * 0.75, h0 + y0 - ev.clientY)))}px`; };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      S.el.classList.remove('resizing');
      store.set('srs.guideHeight', parseInt(S.el.style.height, 10) || 0);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  });
  grip.addEventListener('dblclick', () => { store.del('srs.guideHeight'); applyHeight(); });
}

// ------------------------------------------------------------------ hooks for the game
export function guideReset() { stop(); S.messages = []; S.chips = []; S.open = false; render(); }
export function guideRoundStarted() { if (!S.inSummary) setOpen(false); }
export function guideRoundDone(label) {
  if (!S.available) return;
  ask({ prompt: `ROUND OVERVIEW: ${label}`, kind: 'overview', title: `${label}: what happened and why` });
  setOpen(true);
}
export function guideFinal() {
  if (!S.available) return;
  ask({ prompt: 'FINAL OVERVIEW', kind: 'overview', title: 'The whole game: what happened and why' });
}
// Moves the one guide panel between the game screen ('game') and a slot on the board summary (an element).
export function mountGuide(where) {
  const host = where === 'game' ? $('#guideHome') : where;
  if (!S.el || !host) return;
  S.el.remove();
  host.appendChild(S.el);
  S.inSummary = where !== 'game';
  if (S.inSummary) S.open = true;
  render();
}
export function guideBusy() { return S.busy; }
export function guideAvailable() { return S.available; }

// ------------------------------------------------------------------ asking
function setOpen(open) { S.open = open; renderOpen(); if (open) scrollDown(); }
function send() {
  const ta = $('#guideInput');
  const text = String(ta.value || '').trim();
  if (!text) return;
  ta.value = '';
  ta.style.height = '';
  ask({ prompt: text, kind: 'chat' });
}
function stop() {
  if (S.ctrl) S.ctrl.abort();
  S.ctrl = null;
  S.busy = false;
}
// The conversation so far, without answers that failed (and the questions that led to them).
function history(upTo) {
  const out = [];
  for (const m of S.messages) {
    if (m === upTo) break;
    if (m.role === 'assistant' && (m.error || !m.content.trim())) { if (out.length && out[out.length - 1].role === 'user') out.pop(); continue; }
    out.push({ role: m.role, content: m.content });
  }
  return out;
}
function retryAnswer(id) {
  const i = S.messages.findIndex((m) => m.id === id);
  if (i < 1 || S.busy) return;
  const user = S.messages[i - 1];
  const reply = S.messages[i];
  S.messages.splice(i - 1, 2);
  ask({ prompt: user.content, kind: reply.kind, title: reply.title });
}

async function ask({ prompt, kind, title = '' }) {
  if (!S.available) { toast(S.offline, 'warn'); return; }
  stop(); // one answer at a time: a new quarter's overview replaces one still being written
  const user = { role: 'user', content: prompt, kind, hidden: kind === 'overview' };
  const reply = { role: 'assistant', content: '', kind, title, model: modelLabel(S.model), pending: true, id: ++S.seq };
  S.messages.push(user, reply);
  S.chips = [];
  const ctrl = new AbortController();
  S.ctrl = ctrl;
  S.busy = true;
  render();
  scrollDown(true);
  try {
    const r = await fetch('api/guide', { method: 'POST', headers: apiHeaders(), signal: ctrl.signal,
      body: JSON.stringify({ model: S.model, context: S.getContext(), messages: history(reply) }) });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      throw new Error(j.error || `The game server answered ${r.status}.`);
    }
    await readStream(r, (ev) => {
      if (S.ctrl !== ctrl) return;
      if (ev.t === 'start' && ev.model) { reply.model = ev.model; paint(reply); }
      else if (ev.t === 'text') { reply.content += ev.v; reply.pending = false; paint(reply); }
      else if (ev.t === 'error') throw new Error(ev.v || 'The guide stopped with an error.');
    });
    if (!reply.content.trim() && S.ctrl === ctrl) throw new Error('The guide returned an empty answer.');
  } catch (e) {
    if (ctrl.signal?.aborted || S.ctrl !== ctrl) reply.stopped = true;
    else reply.error = String(e?.message || e).replace(/^TypeError: /, '');
  } finally {
    reply.pending = false;
    if (S.ctrl === ctrl) { S.ctrl = null; S.busy = false; }
    if (!reply.error && !reply.stopped) S.chips = S.getQuestions(kind) || [];
    render();
    scrollDown();
  }
}

async function readStream(r, onEvent) {
  const handle = (line) => {
    if (!line.trim()) return;
    let ev;
    try { ev = JSON.parse(line); } catch { return; }
    onEvent(ev);
  };
  if (r.body && typeof r.body.getReader === 'function' && typeof TextDecoder !== 'undefined') {
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n')) >= 0) { handle(buf.slice(0, i)); buf = buf.slice(i + 1); }
      }
      handle(buf + dec.decode());
    } catch (e) {
      try { reader.cancel(); } catch { /* already closed */ }
      throw e;
    }
  } else {
    for (const line of String(await r.text()).split('\n')) handle(line);
  }
}

// ------------------------------------------------------------------ rendering
// A small, safe Markdown subset: paragraphs, "- " and "1." lists, **bold**, `code`. Everything is escaped first.
function inline(s) {
  return s.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
}
export function markdown(text) {
  let html = '';
  let list = null;
  const close = () => { if (list) { html += `</${list}>`; list = null; } };
  for (const raw of esc(text).split('\n')) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const numbered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (bullet || numbered) {
      const kind = bullet ? 'ul' : 'ol';
      if (list !== kind) { close(); html += `<${kind}>`; list = kind; }
      html += `<li>${inline((bullet || numbered)[1])}</li>`;
      continue;
    }
    close();
    if (!line.trim()) continue;
    const head = line.match(/^#{1,6}\s+(.*)$/);
    html += head ? `<p class="g-h">${inline(head[1])}</p>` : `<p>${inline(line)}</p>`;
  }
  close();
  return html;
}

function bodyHtml(m) {
  if (m.role === 'user') return esc(m.content);
  let body = m.content ? markdown(m.content) : '';
  if (m.pending && !m.content) body = `<span class="gm-thinking">${m.kind === 'overview' ? 'Reading the quarter' : 'Thinking'}<span class="gm-dots" aria-hidden="true"></span></span>`;
  else if (m.pending) body += '<span class="gm-caret" aria-hidden="true"></span>';
  if (m.stopped) body += '<p class="gm-note">Stopped.</p>';
  if (m.error) body += `<div class="gm-error">${esc(m.error)} <button type="button" class="linkbtn" data-retry="${m.id}">Try again</button></div>`;
  return body;
}
function msgHtml(m) {
  if (m.hidden) return '';
  if (m.role === 'user') return `<div class="gm user"><div class="gm-body">${bodyHtml(m)}</div></div>`;
  const head = m.kind === 'overview'
    ? `<div class="gm-head">${icon('sparkle', 'tiny')}<b>${esc(m.title)}</b><span class="gm-model">${esc(m.model)}</span></div>`
    : `<div class="gm-head"><span class="gm-model">Guide · ${esc(m.model)}</span></div>`;
  return `<div class="gm bot ${esc(m.kind)}" id="gm-${m.id}">${head}<div class="gm-body">${bodyHtml(m)}</div></div>`;
}
let painting = null;
function paint(m) {
  if (painting) return;
  painting = requestAnimationFrame(() => {
    painting = null;
    const node = q(`#gm-${m.id}`);
    const body = node && node.querySelector('.gm-body');
    if (!body) { render(); return; }
    body.innerHTML = bodyHtml(m);
    const head = node.querySelector('.gm-model');
    if (head) head.textContent = m.kind === 'overview' ? m.model : `Guide · ${m.model}`;
    scrollDown();
  });
}
function scrollDown(force = false) {
  const log = q('#guideLog');
  if (!log || typeof log.scrollHeight !== 'number') return;
  const near = log.scrollHeight - log.scrollTop - log.clientHeight < 120;
  if (force || near) log.scrollTop = log.scrollHeight;
}

function renderHead() {
  const last = [...S.messages].reverse().find((m) => m.role === 'assistant');
  const sub = !S.available ? 'Offline: needs the game server with an AI key'
    : S.busy ? (last?.kind === 'overview' ? `Writing the overview with ${modelLabel(S.model)}…` : `Answering with ${modelLabel(S.model)}…`)
      : last?.kind === 'overview' && last.title ? `${last.title} · ask a follow-up below`
        : 'What happened and why, in plain English · ask anything about the game';
  $('#guideSub').textContent = sub;
}
function renderOpen() {
  if (!S.el) return;
  S.el.classList.toggle('open', S.open);
  S.el.classList.toggle('collapsed', !S.open);
  S.el.classList.toggle('in-summary', S.inSummary);
  S.el.classList.toggle('busy', S.busy);
  S.el.classList.toggle('offline', !S.available);
  $('#guideToggle').setAttribute('aria-expanded', String(S.open));
  const chev = $('#guideChevron');
  chev.innerHTML = icon(S.open ? 'chevronDown' : 'chevronUp');
  chev.setAttribute('aria-label', S.open ? 'Close the guide' : 'Open the guide');
  applyHeight();
}
function render() {
  if (!S.el) return;
  renderOpen();
  renderHead();
  const visible = S.messages.filter((m) => !m.hidden);
  $('#guideLog').innerHTML = visible.length ? visible.map(msgHtml).join('')
    : `<p class="guide-empty">${S.available ? 'After each quarter the guide explains, in plain English, what happened and why: who reacted, what it served for them and what it did to your numbers. Ask it anything about the game here.' : esc(S.offline)}</p>`;
  $('#guideChips').innerHTML = S.chips.map((c) => `<button type="button" class="gchip" data-q="${esc(c)}">${esc(c)}</button>`).join('');
  const ta = $('#guideInput');
  ta.disabled = !S.available;
  ta.placeholder = S.available ? 'Ask the guide a follow-up question…' : 'The guide is offline';
  const btn = $('#guideSend');
  btn.disabled = !S.available;
  btn.innerHTML = S.busy ? `${icon('stop', 'tiny')} Stop` : `${icon('send', 'tiny')} Ask`;
  btn.className = S.busy ? 'secondary' : 'primary';
}
