// UI smoke test without a browser: a tiny DOM shim, then the real index.html + main.js are run
// through ?auto=<path>. Catches runtime errors, "undefined"/"NaN" in rendered text, missing elements.
// macOS:  jsc -m game/tests/ui_smoke.mjs -- proposal     (or: strong)
const rd = typeof readFile === 'function' ? readFile : read;
const ARGS = Array.from(typeof scriptArgs !== 'undefined' ? scriptArgs : (typeof arguments !== 'undefined' ? arguments : []));
const MODE = ARGS.find((a) => a === 'proposal' || a === 'strong') || 'proposal';
const errors = [];
const out = print;

// ---------------- fast timers + fake clock
let clock = 0;
const realSetTimeout = setTimeout;
globalThis.setTimeout = (fn, ms) => realSetTimeout(() => { clock += ms || 0; fn(); }, 0);
globalThis.performance = { now: () => (clock += 50) };
globalThis.requestAnimationFrame = (fn) => globalThis.setTimeout(() => fn(performance.now()), 16);
globalThis.console = { log: (...a) => out(a.join(' ')), error: (...a) => { errors.push(a.map(String).join(' ')); out('console.error: ' + a.map((x) => (x && x.stack) || x).join(' ')); }, warn: () => {} };

// ---------------- mini DOM
const VOID = new Set(['input', 'br', 'img', 'meta', 'link', 'hr']);
class Node {
  constructor(tag, attrs = {}) { this.tag = tag; this.attrs = attrs; this.children = []; this.parent = null; this.listeners = {}; this.style = {}; this.text = null; this.disabled = 'disabled' in attrs; this.value = attrs.value || ''; }
  get id() { return this.attrs.id || ''; }
  get className() { return this.attrs.class || ''; }
  set className(v) { this.attrs.class = v; }
  get classList() {
    const self = this; const list = () => self.className.split(/\s+/).filter(Boolean);
    return { add: (...c) => { self.className = [...new Set([...list(), ...c])].join(' '); }, remove: (...c) => { self.className = list().filter((x) => !c.includes(x)).join(' '); }, contains: (c) => list().includes(c), toggle: (c) => (list().includes(c) ? self.classList.remove(c) : self.classList.add(c)) };
  }
  get dataset() {
    const self = this;
    return new Proxy({}, {
      get: (_, k) => self.attrs['data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())],
      set: (_, k, v) => { self.attrs['data-' + String(k).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase())] = String(v); return true; },
    });
  }
  set title(v) { this.attrs.title = v; } get title() { return this.attrs.title; }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  getAttribute(k) { return this.attrs[k]; }
  appendChild(n) { n.parent = this; this.children.push(n); return n; }
  set innerHTML(html) { this.children = []; for (const n of parse(String(html))) this.appendChild(n); }
  get innerHTML() { return this.children.map(serialize).join(''); }
  insertAdjacentHTML(_, html) { const ns = parse(html); ns.forEach((n) => (n.parent = this)); this.children.unshift(...ns); }
  set textContent(t) { const n = new Node('#text'); n.text = String(t); this.children = [n]; n.parent = this; }
  get textContent() { return this.text !== null ? this.text : this.children.map((c) => c.textContent).join(''); }
  addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); }
  click() { this.dispatch('click'); }
  dispatch(ev) {
    const e = { target: this, stopPropagation() { this.stopped = true; }, key: '' };
    let n = this;
    while (n && !e.stopped) { for (const fn of n.listeners[ev] || []) fn(e); if (ev === 'click' && n.onclick && n === this) n.onclick(e); n = n.parent; }
    if (!e.stopped) for (const fn of documentListeners[ev] || []) fn(e);
  }
  matches(sel) { return sel.split(',').some((s) => matchCompound(this, s.trim())); }
  closest(sel) { let n = this; while (n && n.tag !== '#root') { if (n.tag !== '#text' && n.matches(sel)) return n; n = n.parent; } return null; }
  querySelectorAll(sel) { const r = []; const walk = (n) => { for (const c of n.children) { if (c.tag !== '#text' && c.matches(sel)) r.push(c); walk(c); } }; walk(this); return r; }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  scrollIntoView() {} get offsetWidth() { return 100; }
  forEach() {}
}
function matchCompound(n, s) {
  const re = /([a-z0-9]+)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/gi;
  let m; let ok = true; let any = false;
  while ((m = re.exec(s))) {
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
    if (m[1]) { let n = cur; while (n && n.tag !== m[1].toLowerCase()) n = n.parent; if (!n) throw new Error('Unbalanced </' + m[1] + '> in: ' + html.slice(0, 200)); cur = n.parent; continue; }
    if (m[2]) {
      const attrs = {}; const ar = /([^\s=]+)(?:="([^"]*)")?/g; let a;
      while ((a = ar.exec(m[3] || ''))) attrs[a[1]] = a[2] !== undefined ? a[2] : '';
      const n = new Node(m[2].toLowerCase(), attrs); cur.appendChild(n);
      if (!VOID.has(n.tag) && !m[0].endsWith('/>')) cur = n;
      continue;
    }
    if (m[4] !== undefined) { const t = new Node('#text'); t.text = m[4]; cur.appendChild(t); }
  }
  if (cur !== root) throw new Error('Unclosed <' + cur.tag + '> in: ' + html.slice(0, 200));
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
const documentListeners = {};
globalThis.document = {
  title: 'Vireon',
  querySelector: (s) => docRoot.querySelector(s),
  querySelectorAll: (s) => docRoot.querySelectorAll(s),
  getElementById: (id) => docRoot.querySelector('#' + id),
  createElement: (t) => new Node(t),
  addEventListener: (ev, fn) => { (documentListeners[ev] ||= []).push(fn); },
  body: { insertAdjacentHTML: (_, h) => { errors.push('boot error banner: ' + h); } },
};
globalThis.window = { scrollTo() {} };
globalThis.location = { search: '?auto=' + MODE };
globalThis.URLSearchParams = class { constructor(s) { this.m = Object.fromEntries(s.replace(/^\?/, '').split('&').filter(Boolean).map((kv) => kv.split('='))); } get(k) { return this.m[k] ?? null; } };
globalThis.fetch = async (url) => ({ ok: true, json: async () => JSON.parse(rd('game/' + url)) });

// NodeList.forEach used by main.js on querySelectorAll results: arrays already have it.

await import('../js/main.js');
for (let i = 0; i < 4000 && !document.title.startsWith('AUTOPLAY DONE'); i++) await new Promise((r) => realSetTimeout(r, 2));
if (!document.title.startsWith('AUTOPLAY DONE')) errors.push('autoplay did not finish');

const check = (label, html) => {
  for (const bad of ['undefined', 'NaN', '[object Object]', 'null%', 'Infinity']) if (html.includes(bad)) errors.push(`${label} contains "${bad}": …${html.slice(Math.max(0, html.indexOf(bad) - 120), html.indexOf(bad) + 40)}…`);
};
const final = document.querySelector('#finalBox').innerHTML;
const fs = document.querySelector('#finalScreen');
if (fs.classList.contains('hidden')) errors.push('final screen not shown');
check('final screen', final);
check('timeline', document.querySelector('#timeline').innerHTML);
check('meters', document.querySelector('#meters').innerHTML);
check('alerts', document.querySelector('#alerts').innerHTML);
check('event', document.querySelector('#event').innerHTML);
check('start', document.querySelector('#startScreen').innerHTML);
// fact chips → popover and drawer
const chip = document.querySelector('[data-fact]');
chip.click();
const pop = document.querySelector('#factPop');
if (pop.classList.contains('hidden')) errors.push('fact popover did not open');
check('fact popover', pop.innerHTML);
pop.querySelector('[data-act="all"]').onclick();
if (!document.querySelector('#drawer').classList.contains('open')) errors.push('drawer did not open');
check('drawer', document.querySelector('#factList').innerHTML);

const strip = (h) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
out(`mode=${MODE} timeline items=${document.querySelector('#timeline').children.filter((c) => c.tag === 'li').length}`);
out('FINAL: ' + strip(final).slice(0, 1400));
out('METERS: ' + strip(document.querySelector('#meters').innerHTML).slice(0, 400));
if (errors.length) { out('\nERRORS:\n' + errors.join('\n')); throw new Error(errors.length + ' UI errors'); }
out('\nUI smoke test passed.');
