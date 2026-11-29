// UI smoke test without a browser: a small DOM shim runs the real index.html + js/main.js.
// From the repository root on macOS:
//   JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
//   $JSC -m game/tests/ui_smoke.mjs -- "auto=proposed"     (also auto=best, auto=first)
//   $JSC -m game/tests/ui_smoke.mjs -- start             (opens on Vireon, popovers, modals, no company selector, Play/Step)
// Fails on runtime errors, unbalanced HTML, or "undefined"/"NaN" in rendered text.
const rd = typeof readFile === 'function' ? readFile : read;
const ARGS = Array.from(typeof scriptArgs !== 'undefined' ? scriptArgs : (typeof arguments !== 'undefined' ? arguments : []));
const QUERY = ARGS.find((a) => !a.startsWith('-')) || 'auto=proposed';
const errors = [];
const out = print;

// ---------------- timers, clock, console
let clock = 0;
const realSetTimeout = setTimeout;
globalThis.setTimeout = (fn, ms) => realSetTimeout(() => { clock += ms || 0; fn(); }, 0);
globalThis.clearTimeout = () => {};
globalThis.performance = { now: () => (clock += 50) };
globalThis.requestAnimationFrame = (fn) => globalThis.setTimeout(() => fn(performance.now()), 16);
globalThis.console = { log: (...a) => out(a.join(' ')), info: () => {}, warn: () => {}, error: (...a) => { errors.push('console.error: ' + a.map((x) => (x && x.stack) || (typeof x === 'object' ? JSON.stringify(x) : x)).join(' ')); } };

// ---------------- mini DOM
const VOID = new Set(['input', 'br', 'img', 'meta', 'link', 'hr']);
const listenersDoc = {};
class Node {
  constructor(tag, attrs = {}) { this.tag = tag; this.attrs = attrs; this.children = []; this.parent = null; this.listeners = {}; this.text = null; this._style = {}; this.value = attrs.value ?? (tag === 'textarea' ? '' : ''); this.checked = 'checked' in attrs; }
  get style() { const s = this._style; s.setProperty = (k, v) => { s[k] = v; }; return s; }
  get id() { return this.attrs.id || ''; }
  get className() { return this.attrs.class || ''; } set className(v) { this.attrs.class = v; }
  get disabled() { return 'disabled' in this.attrs; } set disabled(v) { if (v) this.attrs.disabled = ''; else delete this.attrs.disabled; }
  get classList() {
    const self = this; const list = () => self.className.split(/\s+/).filter(Boolean);
    return { add: (...c) => { self.className = [...new Set([...list(), ...c])].join(' '); }, remove: (...c) => { self.className = list().filter((x) => !c.includes(x)).join(' '); }, contains: (c) => list().includes(c), toggle: (c, f) => { const on = f === undefined ? !list().includes(c) : f; if (on) self.classList.add(c); else self.classList.remove(c); return on; } };
  }
  get dataset() {
    const self = this; const key = (k) => 'data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
    return new Proxy({}, { get: (_, k) => self.attrs[key(k)], set: (_, k, v) => { self.attrs[key(k)] = String(v); return true; } });
  }
  set title(v) { this.attrs.title = v; } get title() { return this.attrs.title; }
  set type(v) { this.attrs.type = v; } set accept(v) {} set href(v) {} set download(v) {}
  setAttribute(k, v) { this.attrs[k] = String(v); } getAttribute(k) { return this.attrs[k]; } removeAttribute(k) { delete this.attrs[k]; }
  appendChild(n) { n.parent = this; this.children.push(n); return n; }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter((c) => c !== this); }
  set innerHTML(html) { this.children = []; for (const n of parse(String(html))) this.appendChild(n); }
  get innerHTML() { return this.children.map(serialize).join(''); }
  insertAdjacentHTML(where, html) { const ns = parse(html); ns.forEach((n) => (n.parent = this)); if (where === 'afterbegin') this.children.unshift(...ns); else this.children.push(...ns); }
  get lastElementChild() { return [...this.children].reverse().find((c) => c.tag !== '#text') || null; }
  set textContent(t) { const n = new Node('#text'); n.text = String(t); this.children = [n]; n.parent = this; }
  get textContent() { return this.text !== null ? this.text : this.children.map((c) => c.textContent).join(''); }
  addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); }
  click() { if (!this.disabled) this.dispatch('click'); }
  focus() {} blur() {}
  dispatchEvent(e) { this.dispatch(e.type); return true; }
  dispatch(type) {
    const e = { type, target: this, stopped: false, stopPropagation() { this.stopped = true; }, preventDefault() {}, key: '' };
    let n = this;
    while (n && !e.stopped) { for (const fn of n.listeners[type] || []) fn(e); if (typeof n['on' + type] === 'function') n['on' + type](e); n = n.parent; }
    if (!e.stopped) for (const fn of listenersDoc[type] || []) fn(e);
  }
  matches(sel) { return sel.split(',').some((s) => matchCompound(this, s.trim())); }
  closest(sel) { let n = this; while (n && n.tag !== '#root') { if (n.tag !== '#text' && n.matches(sel)) return n; n = n.parent; } return null; }
  contains(x) { while (x) { if (x === this) return true; x = x.parent; } return false; }
  querySelectorAll(sel) { const r = []; const walk = (n) => { for (const c of n.children) { if (c.tag !== '#text' && c.matches(sel)) r.push(c); walk(c); } }; walk(this); return r; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  scrollIntoView() {} getBoundingClientRect() { return { left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 }; }
  get offsetWidth() { return 100; } get offsetHeight() { return 100; }
}
function matchCompound(n, s) {
  if (/\s/.test(s)) return false; // descendant selectors unsupported: no match
  const re = /^([a-z0-9]+)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/gi;
  let m; let ok = true; let any = false;
  while ((m = re.exec(s))) {
    if (m[0] === '') break;
    any = true;
    if (m[1] && n.tag !== m[1].toLowerCase()) ok = false;
    if (m[2] && n.id !== m[2]) ok = false;
    if (m[3] && !n.classList.contains(m[3])) ok = false;
    if (m[4] && (n.attrs[m[4]] === undefined || (m[5] !== undefined && n.attrs[m[4]] !== m[5]))) ok = false;
  }
  return any && ok;
}
function parse(html) {
  const root = new Node('#frag'); let cur = root;
  const re = /<!--[\s\S]*?-->|<\/([a-z0-9]+)\s*>|<([a-z0-9]+)((?:\s+[^\s=>]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/gi;
  let m;
  while ((m = re.exec(html))) {
    if (m[0].startsWith('<!--')) continue;
    if (m[1]) { let n = cur; while (n && n.tag !== m[1].toLowerCase()) n = n.parent; if (!n || n === root && m[1].toLowerCase() !== root.tag) throw new Error('Unbalanced </' + m[1] + '> in: ' + html.slice(0, 300)); cur = n.parent; continue; }
    if (m[2]) {
      const attrs = {}; const ar = /([^\s=]+)(?:="([^"]*)")?/g; let a;
      while ((a = ar.exec(m[3] || ''))) attrs[a[1]] = a[2] !== undefined ? a[2].replace(/&quot;/g, '"').replace(/&amp;/g, '&') : '';
      const n = new Node(m[2].toLowerCase(), attrs); cur.appendChild(n);
      if (!VOID.has(n.tag) && !m[0].endsWith('/>')) cur = n;
      continue;
    }
    if (m[4] !== undefined) { const t = new Node('#text'); t.text = m[4]; cur.appendChild(t); }
  }
  if (cur !== root) throw new Error('Unclosed <' + cur.tag + '> in: ' + html.slice(0, 300));
  return root.children;
}
function serialize(n) {
  if (n.tag === '#text') return n.text;
  const a = Object.entries(n.attrs).map(([k, v]) => ` ${k}="${v}"`).join('');
  return `<${n.tag}${a}>${VOID.has(n.tag) ? '' : n.children.map(serialize).join('') + `</${n.tag}>`}`;
}

const page = rd('game/index.html');
const body = page.slice(page.indexOf('<body>') + 6, page.indexOf('<script type="module"'));
const docRoot = new Node('#root');
docRoot.innerHTML = body;
globalThis.document = {
  title: 'Response Simulation',
  querySelector: (s) => docRoot.querySelector(s), querySelectorAll: (s) => docRoot.querySelectorAll(s),
  getElementById: (id) => docRoot.querySelector('#' + id), createElement: (t) => new Node(t),
  addEventListener: (ev, fn) => { (listenersDoc[ev] ||= []).push(fn); },
  body: { insertAdjacentHTML: (_, h) => { errors.push('fatal banner: ' + h); }, appendChild: () => {} },
};
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.window = { scrollTo() {}, addEventListener() {}, matchMedia: () => ({ matches: false }), innerWidth: 1400, innerHeight: 900, scrollX: 0, scrollY: 0, print() {} };
globalThis.location = { search: '?' + (QUERY === 'start' ? '' : QUERY) };
globalThis.URLSearchParams = class { constructor(s) { this.m = Object.fromEntries(s.replace(/^\?/, '').split('&').filter(Boolean).map((kv) => kv.split('='))); } get(k) { return this.m[k] ?? null; } };
globalThis.confirm = () => true;
const LS = {};
globalThis.localStorage = { getItem: (k) => (k in LS ? LS[k] : null), setItem: (k, v) => { LS[k] = String(v); }, removeItem: (k) => { delete LS[k]; } };
const AI = QUERY.includes('ai=1');
const REPLAY = QUERY.includes('replay=1');
let aiCalls = 0;
let maxMemory = 0;
const guideCalls = [];
const saved = {};
if (AI) LS['srs.mode'] = JSON.stringify('ai');
if (REPLAY) LS['srs.mode'] = JSON.stringify('replay');
const replayCache = { version: 1, scenario: 'vireon', rounds: { budget_sea: { actions: {
  competitors: { action: 'copy', headline: 'Replayed rival copies the spearhead', quote: 'Replayed from a saved AI run.', why_it_benefits_them: 'It was saved.', effects: [{ meter: 'sea', delta: -3 }], reacts_to: ['player'], fact_ids: [], confidence: 0.8 } } } } };
globalThis.fetch = async (url, opts) => {
  if (AI && url.startsWith('api/status')) return { ok: true, json: async () => ({ ai: true, model: 'mock', guide: { available: true, models: [{ id: 'opus', label: 'Claude Opus 5.5' }, { id: 'gemini', label: 'Gemini 4 Neon (high)' }], default: 'opus' } }) };
  if (AI && url.startsWith('api/guide')) {
    const b = JSON.parse(opts.body);
    guideCalls.push(b);
    const last = b.messages[b.messages.length - 1].content;
    const text = last.startsWith('ROUND OVERVIEW') ? `**${last.slice(16)}: mock guide overview.**\n- **Tallgrass** moved first, because it wants US share.\n- Brno capacity fell.\n**Watch next:**\n1. The renewal tripwire.`
      : last.startsWith('FINAL OVERVIEW') ? '**The game in one line:** mock final overview from the guide.' : `Mock guide answer to: ${last}`;
    const lines = [{ t: 'start', model: b.model === 'gemini' ? 'Gemini 4 Neon (high)' : 'Claude Opus 5.5' }, ...text.match(/[\s\S]{1,12}/g).map((v) => ({ t: 'text', v })), { t: 'done' }];
    return { ok: true, status: 200, text: async () => lines.map((l) => JSON.stringify(l)).join('\n') + '\n', json: async () => ({}) };
  }
  if (AI && url.startsWith('api/agent')) {
    aiCalls++;
    const ctx = JSON.parse(opts.body);
    maxMemory = Math.max(maxMemory, (ctx.memory || []).length);
    if (aiCalls === 8) return { ok: false, status: 502, json: async () => ({ error: 'mock outage' }) }; // round 2: this agent falls back to its rules
    const lever = ctx.agent.levers.find((l) => l.effects.length) || ctx.agent.levers[0];
    return { ok: true, json: async () => ({ action: lever.id, headline: 'Mock AI agent acts', quote: 'Mock AI says hello.', why_it_benefits_them: 'Because it is mine.',
      effects: lever.effects.length ? [{ meter: lever.effects[0].meter, delta: 9999 * (lever.effects[0].min < 0 ? -1 : 1) }] : [], reacts_to: ['player', 'ghost'], fact_ids: ['not.a.fact'], confidence: 0.5 }) };
  }
  if (AI && url.startsWith('api/cache')) { const b = JSON.parse(opts.body); saved[b.key] = b.actions; return { ok: true, json: async () => ({ saved: Object.keys(saved).length }) }; }
  if (REPLAY && url === 'cache/index.json') return { ok: true, json: async () => ({ vireon: { rounds: 1 } }) };
  if (REPLAY && url === 'cache/vireon.json') return { ok: true, json: async () => replayCache };
  if (url.startsWith('api/') || url.startsWith('cache/')) return { ok: false, status: 404, json: async () => ({}) };
  return { ok: true, json: async () => JSON.parse(rd('game/' + url)) };
};
globalThis.AbortController = class { constructor() { this.signal = {}; } abort() {} };

// ---------------- run
const $ = (s) => document.querySelector(s);
const strip = (h) => h.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const check = (label, node) => {
  const html = node ? node.innerHTML : '';
  const text = strip(html);
  for (const bad of ['undefined', 'NaN', '[object Object]', 'Infinity', '{company}', '{move}', '{actor}']) if (text.includes(bad)) errors.push(`${label} shows "${bad}": …${text.slice(Math.max(0, text.indexOf(bad) - 100), text.indexOf(bad) + 40)}…`);
};
const wait = async (cond, n = 6000) => { for (let i = 0; i < n && !cond(); i++) await new Promise((r) => realSetTimeout(r, 1)); return cond(); };

await import('../js/main.js');

const SEATS = () => document.querySelectorAll('.seat');
const { currentGame: currentGameNow } = await import('../js/ui/board.js');
if (QUERY === 'start') {
  await wait(() => !$('#screen-game').classList.contains('hidden') && $('[data-opt]'));
  check('opening screen', $('#screen-game'));
  check('guide', $('#guide'));
  if (!$('#guideLog').innerHTML.includes('needs the game server')) errors.push('without the server the guide should say it is offline');
  if (!$('#guideInput').disabled) errors.push('the guide input should be disabled while offline');
  if (!$('#brandName').textContent.includes('Vireon')) errors.push('the app should open on the Vireon simulation');
  if (!$('#commitBtn').disabled) errors.push('Play should be disabled until a card is picked');
  // The case brief opens on start, closes with its button, and reopens from the company name.
  if ($('#modal').classList.contains('hidden') || !$('#modalBox').innerHTML.includes('Case brief')) errors.push('the case brief should open on start');
  check('case brief', $('#modal'));
  $('#briefStart').click();
  if (!$('#modal').classList.contains('hidden')) errors.push('Start the simulation should close the brief');
  $('#briefBtn').click();
  if ($('#modal').classList.contains('hidden')) errors.push('the company name should reopen the brief');
  $('#modalBox').querySelector('.modal-close').click();
  if (!$('#optList').innerHTML.includes('oc-rows')) errors.push('cards should show labelled rows (cost, moves, pushback)');
  const info = $('#table').querySelector('[data-info]');
  info.click();
  if ($('#pop').classList.contains('hidden')) errors.push('info popover did not open');
  check('popover', $('#pop'));
  listenersDoc.keydown.forEach((fn) => fn({ key: 'Escape', preventDefault() {} }));
  if (!$('#pop').classList.contains('hidden')) errors.push('Esc did not close the popover');
  if ($('#glossaryBtn')) errors.push('the glossary should be removed');
  $('#settingsBtn').click();
  check('settings', $('#modal'));
  if (!$('#modalBox').innerHTML.includes('disabled')) errors.push('Live AI option should be disabled without a server');
  if ($('[data-preset]') || $('#screen-wizard') || $('#wizBtn')) errors.push('there should be no company selector or setup wizard');
  if (currentGameNow().scn.id !== 'vireon') errors.push('the only company should be Vireon');
  check('meters', $('#meters'));
  check('seats', $('#table'));
  check('options', $('#optList'));
  if (SEATS().length !== 6) errors.push(`expected 6 seats, got ${SEATS().length}`);
  if ($('#seatsOut').querySelectorAll('.seat').length !== 3 || $('#seatsIn').querySelectorAll('.seat').length !== 3) errors.push('three seats outside and three inside');
  const cards = $('#optList').querySelectorAll('[data-opt]');
  if (cards.length < 2 || cards.length > 4) errors.push(`expected 2-4 option cards, got ${cards.length}`);
  $('#optList').querySelector('[data-info]').click();
  check('option popover', $('#pop'));
  if (!$('#pop').innerHTML.includes('Expected direction') || !$('#pop').innerHTML.includes('not shown')) errors.push('option info must show expected direction and say the outcome is not revealed');
  $('#table').querySelector('[data-info]').click();
  check('agent popover', $('#pop'));
  // Play: pick a card, press Play in the toolbar, the round runs.
  const currentGame = currentGameNow;
  $('#optList').querySelector('[data-opt]').click();
  if ($('#commitBtn').disabled) errors.push('Play should be enabled once a card is picked');
  $('#commitBtn').click();
  await wait(() => currentGame().path.length === 1 && !currentGame().busy);
  if (currentGame().path.length !== 1) errors.push('Play did not run the round');
  if (!$('#commitBtn').disabled) errors.push('Play should be disabled again until the next card is picked');
  // Step: runs paused, one agent per press.
  $('#optList').querySelector('[data-opt]').click();
  $('#stepBtn').click();
  await wait(() => currentGame().busy && currentGame().paused && $('#seatsOut').innerHTML.includes('b-headline'));
  if (!currentGame().paused) errors.push('Step should start the round paused');
  $('#pauseBtn').click();
  await wait(() => currentGame().path.length === 2 && !currentGame().busy);
  if (currentGame().path.length !== 2) errors.push('un-pausing should finish the round');
  out('start flow: ' + strip($('#optList').innerHTML).slice(0, 300));
} else if (REPLAY) {
  await wait(() => $('[data-opt]'));
  const { commit, currentGame } = await import('../js/ui/board.js');
  currentGame().selection = 'budget_sea';
  await commit();
  const bubble = $('.seat[data-agent="competitors"]').innerHTML;
  if (!bubble.includes('Replayed rival copies the spearhead')) errors.push('replay mode did not use the saved action');
  if (!strip($('.seat[data-agent="sales"]').innerHTML).includes('Sales')) errors.push('agents without a saved action fall back to rules');
  if (!$('#modeBadge').innerHTML.includes('Saved AI run')) errors.push('mode badge should say Saved AI run');
  out('replay: saved action shown, other agents on rules');
} else {
  const ok = await wait(() => document.title.startsWith('AUTOPLAY DONE'));
  if (!ok) errors.push('autoplay did not finish');
  await wait(() => $('#screen-summary').innerHTML.includes('score-num'));
  if ($('#screen-summary').classList.contains('hidden')) errors.push('summary not shown');
  for (const [l, s] of [['summary', '#screen-summary'], ['timeline', '#timeline'], ['meters', '#meters'], ['alerts', '#alerts'], ['event', '#event'], ['signals', '#signals'], ['seats', '#table'], ['domino', '#domino'], ['situation', '#situation'], ['options', '#optList'], ['drawer', '#factList']]) check(l, $(s));
  const sum = strip($('#screen-summary').innerHTML);
  out(`${QUERY}: timeline ${$('#timeline').children.filter((c) => c.tag === 'li').length} rounds · ${sum.slice(0, 1100)}`);
  if (SEATS().length !== 6) errors.push('six seats expected');
  for (const must of ['chain reaction that hurt you most', 'Who gained most at your expense', "Things you didn't see coming", 'Signals to watch', 'Decision points']) if (!sum.includes(must)) errors.push(`summary misses "${must}"`);
  if (!$('#domino').innerHTML.includes('class="chain"')) errors.push('domino chain strip not rendered');
  if ($('#seatsOut').innerHTML.includes('Waiting for your decision')) errors.push('seats still waiting after a full game');
  if (QUERY.includes('vireon') && QUERY.includes('proposed')) {
    const seats = strip($('#table').innerHTML);
    if (!/reacting to/.test(seats)) errors.push('reaction arrows/labels missing on the table');
    if (!$('#arrows').innerHTML.includes('marker-end')) errors.push('no arrow was drawn between agents');
  }
  if (AI) {
    out(`AI calls: ${aiCalls}, saved rounds: ${Object.keys(saved).join(' | ')}, guide calls: ${guideCalls.map((b) => b.messages[b.messages.length - 1].content).join(' | ')}`);
    if (aiCalls !== 18) errors.push(`expected 18 AI calls (one failed call falls back to that agent's rules, the others still ask their AI), got ${aiCalls}`);
    if (maxMemory !== 2) errors.push(`agents should remember the earlier quarters (max memory ${maxMemory}, expected 2)`);
    if (!$('#seatsOut').innerHTML.includes('seat-ai')) errors.push('seats should show that each actor is its own AI agent');
    const kinds = guideCalls.map((b) => b.messages[b.messages.length - 1].content);
    if (kinds.filter((k) => k.startsWith('ROUND OVERVIEW')).length !== 3 || kinds[kinds.length - 1] !== 'FINAL OVERVIEW') errors.push('the guide should write an overview after each quarter and one at the end');
    const ctx = guideCalls[guideCalls.length - 1].context;
    if (!ctx.boardSummary || ctx.quartersPlayed.length !== 3 || !ctx.quartersPlayed[0].actors.length) errors.push('the final overview should get the whole game record and the board summary');
    if (JSON.stringify(ctx).includes('"rules"') || JSON.stringify(ctx).includes('private')) errors.push('the guide must not see rule tables or private facts');
    await wait(() => $('#guideSlot') && $('#guideSlot').innerHTML.includes('mock final overview'));
    if (!$('#guideSlot').innerHTML.includes('mock final overview')) errors.push('the guide should sit on the board summary with the final overview');
    check('guide on the summary', $('#guideSlot'));
    // A follow-up question keeps the conversation and gets an answer.
    $('#guideInput').value = 'Why did Brno fall?';
    $('#guideSend').click();
    await wait(() => $('#guideLog').innerHTML.includes('Mock guide answer to: Why did Brno fall?'));
    if (!$('#guideLog').innerHTML.includes('Mock guide answer to: Why did Brno fall?')) errors.push('a follow-up question should get an answer');
    const lastCall = guideCalls[guideCalls.length - 1];
    if (lastCall.messages.length < 3 || lastCall.messages[lastCall.messages.length - 2].role !== 'assistant') errors.push('follow-ups should carry the conversation so far');
    // Back to the board: the guide returns under the table.
    $('#backBtn').click();
    if (!$('#guideHome').innerHTML.includes('guideLog')) errors.push('the guide should return under the table');
    if (Object.keys(saved).length !== 3) errors.push('each round of a live run should be saved to the cache');
    if (!$('#modeBadge').innerHTML.includes('Live AI')) errors.push('mode badge should say Live AI');
    if (!strip($('#seatsOut').innerHTML).includes('Mock AI') && !strip($('#seatsIn').innerHTML).includes('Mock AI') && !strip($('#timeline').innerHTML)) errors.push('AI actions not rendered');
  }
  // ⓘ on the summary opens a popover with content
  const ib = $('#screen-summary').querySelector('[data-info]');
  ib.click();
  check('summary popover', $('#pop'));
  if ($('#pop').classList.contains('hidden')) errors.push('summary popover did not open');
}

if (errors.length) { out('\nERRORS:\n' + errors.join('\n')); throw new Error(errors.length + ' UI errors'); }
out('UI smoke test passed: ' + QUERY);
