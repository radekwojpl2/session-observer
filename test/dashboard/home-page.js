// The dashboard's page for the Home tests: every script of dashboard.html except app/main.js, in its order, over a small
// DOM (elements, attributes, the selectors the scripts use), so a test draws Home as the browser does and can ask
// whether an element is still the same one. Requests are recorded, never sent.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SERVER = path.join(__dirname, '..', '..', 'server');
const VOID_TAGS = new Set(['IMG', 'BR', 'INPUT', 'HR']);
const ENTITIES = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'" };
const decode = text => text.replace(/&(?:amp|lt|gt|quot|#39);/g, entity => ENTITIES[entity]);
const kebab = name => 'data-' + name.replace(/[A-Z]/g, letter => '-' + letter.toLowerCase());

class Node {
  constructor(nodeType, nodeName, nodeValue = null) { Object.assign(this, { nodeType, nodeName, nodeValue, childNodes: [], parentNode: null }); }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() { return this.parentNode ? this.parentNode.childNodes[this.parentNode.childNodes.indexOf(this) + 1] || null : null; }
  insertBefore(node, before) {
    node.remove();
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, node);
    node.parentNode = this;
    return node;
  }
  remove() {
    if (!this.parentNode) return;
    if (Element.focused && this.contains(Element.focused)) Element.focused = null; // as a browser does, also when it moves
    this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1);
    this.parentNode = null;
  }
  removeChild(node) { node.remove(); return node; }
  contains(node) { for (let at = node; at; at = at.parentNode) if (at === this) return true; return false; }
  get textContent() { return this.nodeType === 3 ? this.nodeValue : this.childNodes.map(child => child.textContent).join(''); }
  set textContent(text) { while (this.firstChild) this.firstChild.remove(); this.insertBefore(new Node(3, '#text', String(text)), null); }
  get elements() { return this.childNodes.flatMap(child => (child.nodeType === 1 ? [child, ...child.elements] : [])); }
  querySelectorAll(selector) { return this.elements.filter(element => element.matches(selector)); }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

class Element extends Node {
  constructor(tag) {
    super(1, tag.toUpperCase());
    this.map = new Map();
    this.style = { setProperty() {} };
    this.scrollTop = 0;
    this.clientWidth = 480;
    const map = this.map;
    this.dataset = new Proxy({}, {
      get: (_, name) => map.get(kebab(name)), set: (_, name, value) => { map.set(kebab(name), String(value)); return true; },
      has: (_, name) => map.has(kebab(name)), deleteProperty: (_, name) => map.delete(kebab(name)),
    });
    const names = () => (map.get('class') || '').split(/\s+/).filter(Boolean);
    this.classList = Object.assign(names, { contains: name => names().includes(name), add() {}, remove() {}, toggle() {} });
    Object.defineProperty(this.classList, 0, { get: () => names()[0] });
  }
  get tagName() { return this.nodeName; }
  get attributes() { return [...this.map].map(([name, value]) => ({ name, value })); }
  getAttribute(name) { return this.map.has(name) ? this.map.get(name) : null; }
  setAttribute(name, value) { this.map.set(name, String(value)); }
  removeAttribute(name) { this.map.delete(name); }
  hasAttribute(name) { return this.map.has(name); }
  toggleAttribute(name, on = !this.map.has(name)) { if (on) this.map.set(name, ''); else this.map.delete(name); }
  get hidden() { return this.map.has('hidden'); }
  set hidden(on) { this.toggleAttribute('hidden', !!on); }
  set src(url) { this.setAttribute('src', url); }
  set innerHTML(html) { while (this.firstChild) this.firstChild.remove(); parse(String(html), this); }
  get content() { return this; } // a template's
  matches(selector) { return selector.split(',').some(one => matchesChain(this, one.trim().split(/\s+(?![^[]*])/))); }
  closest(selector) { for (let at = this; at && at.nodeType === 1; at = at.parentNode) if (at.matches(selector)) return at; return null; }
  focus() { Element.focused = this; }
  scrollIntoView() {}
  addEventListener(type, listener) { (this.listeners ||= []).push({ type, listener }); }
  getBoundingClientRect() { return { top: 0, left: 0, width: 0, height: 0 }; }
}
Element.focused = null;

// the browser's class for a tag: what `instanceof HTMLButtonElement` asks
const classOfTag = tag => ({ [Symbol.hasInstance]: value => value instanceof Element && value.nodeName === tag });
const ELEMENT_CLASSES = {
  Node, Element, HTMLElement: Element, HTMLButtonElement: classOfTag('BUTTON'), HTMLInputElement: classOfTag('INPUT'),
  HTMLSelectElement: classOfTag('SELECT'), HTMLTextAreaElement: classOfTag('TEXTAREA'), HTMLDetailsElement: classOfTag('DETAILS'), HTMLAnchorElement: classOfTag('A'),
};

// "div.home .a[data-x]": the last part is the element, the parts before it are ancestors, in order
function matchesChain(element, parts) {
  if (!matchesOne(element, parts[parts.length - 1])) return false;
  let left = parts.length - 2;
  for (let at = element.parentNode; at && left >= 0; at = at.parentNode) if (at.nodeType === 1 && matchesOne(at, parts[left])) left--;
  return left < 0;
}
function matchesOne(element, part) {
  const tag = part.match(/^[a-z][\w-]*/i);
  if (tag && element.nodeName !== tag[0].toUpperCase()) return false;
  const id = part.replace(/\[[^\]]*\]/g, '').match(/#([\w-]+)/);
  if (id && element.id !== id[1]) return false;
  if ([...part.replace(/\[[^\]]*\]/g, '').matchAll(/\.([\w-]+)/g)].some(([, name]) => !element.classList.contains(name))) return false;
  return [...part.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].every(([, name, value]) => element.hasAttribute(name) && (value === undefined || element.getAttribute(name) === value));
}

// the HTML the scripts write: well-formed tags with quoted attributes
function parse(html, root) {
  let at = root;
  for (const [, close, tag, attributes, text] of html.matchAll(/<(\/?)([a-z][\w-]*)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/gi)) {
    if (text !== undefined) at.insertBefore(new Node(3, '#text', decode(text)), null);
    else if (close) {
      if (at.nodeName !== tag.toUpperCase()) throw new Error(`</${tag}> closes <${at.nodeName.toLowerCase()}>`);
      at = at.parentNode;
    } else {
      const element = new Element(tag);
      for (const [, name, value = ''] of attributes.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) element.setAttribute(name, decode(value));
      at.insertBefore(element, null);
      if (!VOID_TAGS.has(element.nodeName) && !/^(path|circle|rect|line|polyline|ellipse)$/i.test(tag)) at = element;
      else if (html.includes(`</${tag}>`)) throw new Error(`<${tag}> is written as a void element`);
    }
  }
  if (at !== root) throw new Error(`<${at.nodeName.toLowerCase()}> is not closed`);
}

// Home over these sessions (as /api/sessions sends them). store: the browser's settings; host: the page's address.
// run(code) evaluates in the page; draw() draws the view and returns its box; requests lists the URLs asked for.
function openHome(sessions, { store = {}, host = '127.0.0.1', language = 'en' } = {}) {
  // Running shows windows unless the test asks for its first choice, Cards (store: { 'so.missionControlMode': 'cards' })
  store['so.missionControlMode'] ??= 'picture';
  const byId = new Map(), requests = [];
  const elementOf = id => { if (!byId.has(id)) { byId.set(id, new Element('div')); byId.get(id).id = id; } return byId.get(id); };
  const root = new Element('html'), body = root.insertBefore(new Element('body'), null);
  body.insertBefore(elementOf('alt'), null);
  Element.focused = null;
  const document = {
    documentElement: root, body, hidden: false, getElementById: elementOf, createElement: tag => new Element(tag), addEventListener() {},
    querySelector: selector => root.querySelector(selector), querySelectorAll: selector => root.querySelectorAll(selector),
    get activeElement() { return Element.focused || body; },
  };
  const page = vm.createContext({
    ...ELEMENT_CLASSES,
    document, console, URL, URLSearchParams, Intl, devicePixelRatio: 1, navigator: { languages: [language] }, CSS: { escape: text => text },
    localStorage: { getItem: key => store[key] ?? null, setItem: (key, value) => { store[key] = value; } },
    location: { hostname: host, href: `http://${host}/`, hash: '', pathname: '/', search: '' }, history: { replaceState() {}, pushState() {} },
    fetch: async url => { requests.push(url); const isFocus = url.endsWith('/focus'); return { ok: isFocus, status: isFocus ? 200 : 404, headers: { get: () => null }, json: async () => ({ ok: false, reason: 'failed' }), text: async () => '' }; },
    addEventListener() {}, matchMedia: () => ({ matches: false, addEventListener() {} }), requestAnimationFrame() {}, setInterval() {}, setTimeout() {}, clearTimeout() {}, alert() {}, confirm: () => true,
    getComputedStyle: () => ({ getPropertyValue: () => '' }), ResizeObserver: class { observe() {} }, innerWidth: 1600, innerHeight: 900,
  });
  page.window = page;
  for (const [, file] of fs.readFileSync(path.join(SERVER, 'dashboard.html'), 'utf8').matchAll(/<script src="([^"]+)"/g)) {
    if (!file.endsWith('app/main.js')) vm.runInContext(fs.readFileSync(path.join(SERVER, file), 'utf8'), page, { filename: file });
  }
  const run = code => vm.runInContext(code, page);
  const agents = ['claude', 'codex'].map(id => ({ id, name: { claude: 'Claude Code', codex: 'Codex' }[id], shortName: { claude: 'Claude', codex: 'Codex' }[id], tools: {} }));
  run('setAgents')(agents);
  const setSessions = list => { page.testSessions = new Map(list.map(session => [session.id, session])); run('state.sessions = testSessions; forgetSessionLinks();'); };
  setSessions(sessions);
  run("state.view = 'home'; allReports.list = []; state.connected = true; state.sessionsLoaded = true;");
  return { run, requests, setSessions, store, document, box: elementOf('alt'), draw() { run('viewNeedsDrawing = true; drawView(Date.now());'); return elementOf('alt'); } };
}

const ago = ms => new Date(Date.now() - ms).toISOString();
const MINUTE_MS = 60000, HOUR_MS = 60 * MINUTE_MS;
// a session as the server sends it: its turn done, its agent open in a window the server can picture
const homeSession = (id, fields = {}) => ({
  id, agent: 'claude', title: id, firstPrompt: `prompt of ${id}`, cwd: 'D:\\git\\shop', started: ago(2 * HOUR_MS), last: ago(5000), ended: false, busy: false,
  turns: 3, failures: 0, failedCalls: 0, needsYou: [], subagentList: [], agentOpen: true, canFocus: true, canPicture: true, ...fields,
});

module.exports = { openHome, homeSession, ago, MINUTE_MS, HOUR_MS };
