// UI smoke test without a browser: a small DOM shim runs the real index.html + js/main.js.
// From the repository root on macOS:
//   JSC=/System/Library/Frameworks/JavaScriptCore.framework/Versions/Current/Helpers/jsc
//   $JSC -m game/tests/ui_smoke.mjs -- "scenario=vireon&auto=proposed"
//   $JSC -m game/tests/ui_smoke.mjs -- "scenario=nordlys&auto=best"
//   $JSC -m game/tests/ui_smoke.mjs -- "wizard=minimal"
//   $JSC -m game/tests/ui_smoke.mjs -- start        (start screen, preset click, popover, modals)
// Fails on runtime errors, unbalanced HTML, or "undefined"/"NaN" in rendered text.
const rd = typeof readFile === 'function' ? readFile : read;
const ARGS = Array.from(typeof scriptArgs !== 'undefined' ? scriptArgs : (typeof arguments !== 'undefined' ? arguments : []));
const QUERY = ARGS.find((a) => !a.startsWith('-')) || 'scenario=vireon&auto=proposed';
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
let aiCalls = 0;
if (AI) LS['srs.mode'] = JSON.stringify('ai');
globalThis.fetch = async (url, opts) => {
  if (AI && url.startsWith('api/status')) return { ok: true, json: async () => ({ ai: true, model: 'mock' }) };
  if (AI && url.startsWith('api/reactions')) {
    aiCalls++;
    const body = JSON.parse(opts.body);
    if (aiCalls === 2) return { ok: false, status: 502, json: async () => ({ error: 'mock outage' }) }; // turn 2: fallback path
    const actor = body.scenario.actors[0].id;
    const meter = body.scenario.meters[0].id;
    return { ok: true, json: async () => ({ reactions: [
      { actorId: actor, quote: 'Mock AI says hello.', detail: 'Because.', effects: [{ meter, delta: 9999, reason: 'too big, must be clamped' }], facts: ['not.a.fact'] },
      { actorId: 'ghost', quote: 'Unknown actor, dropped.', detail: '', effects: [], facts: [] }] }) };
  }
  if (url.startsWith('api/')) return { ok: false, status: 404, json: async () => ({}) };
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

if (QUERY === 'start') {
  await wait(() => $('[data-preset]'));
  check('start screen', $('#screen-start'));
  const info = $('#screen-start').querySelector('[data-info]');
  info.click();
  if ($('#pop').classList.contains('hidden')) errors.push('info popover did not open');
  check('popover', $('#pop'));
  listenersDoc.keydown.forEach((fn) => fn({ key: 'Escape', preventDefault() {} }));
  if (!$('#pop').classList.contains('hidden')) errors.push('Esc did not close the popover');
  $('#glossaryBtn').click();
  if ($('#modal').classList.contains('hidden')) errors.push('glossary did not open');
  check('glossary', $('#modal'));
  $('#settingsBtn').click();
  check('settings', $('#modal'));
  if (!$('#modalBox').innerHTML.includes('disabled')) errors.push('Live AI option should be disabled without a server');
  document.querySelectorAll('[data-preset]').find((b) => b.dataset.preset === 'harborpine' && !b.dataset.quick).click();
  await wait(() => !$('#screen-game').classList.contains('hidden') && $('[data-move]'));
  check('meters', $('#meters'));
  check('moves', $('#moveList'));
  const mvInfo = $('#moveList').querySelector('[data-info]');
  mvInfo.click();
  check('move popover', $('#pop'));
  out('start flow: ' + strip($('#moveList').innerHTML).slice(0, 300));
} else {
  const ok = await wait(() => document.title.startsWith('AUTOPLAY DONE'));
  if (!ok) errors.push('autoplay did not finish');
  await wait(() => $('#screen-summary').innerHTML.includes('score-num'));
  if ($('#screen-summary').classList.contains('hidden')) errors.push('summary not shown');
  for (const [l, s] of [['summary', '#screen-summary'], ['timeline', '#timeline'], ['meters', '#meters'], ['alerts', '#alerts'], ['event', '#event'], ['signals', '#signals'], ['cards', '#cards'], ['drawer', '#factList']]) check(l, $(s));
  const sum = strip($('#screen-summary').innerHTML);
  out(`${QUERY}: timeline ${$('#timeline').children.filter((c) => c.tag === 'li').length} turns · ${sum.slice(0, 900)}`);
  if (AI) {
    out(`AI calls: ${aiCalls}`);
    if (aiCalls !== 3) errors.push('expected one AI call per turn');
    if (!$('#timeline').innerHTML || !$('#modeBadge').innerHTML.includes('Live AI')) errors.push('mode badge should say Live AI');
  }
  // ⓘ on the summary opens a popover with content
  const ib = $('#screen-summary').querySelector('[data-info]');
  ib.click();
  check('summary popover', $('#pop'));
  if ($('#pop').classList.contains('hidden')) errors.push('summary popover did not open');
}

if (errors.length) { out('\nERRORS:\n' + errors.join('\n')); throw new Error(errors.length + ' UI errors'); }
out('UI smoke test passed: ' + QUERY);
