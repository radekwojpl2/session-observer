'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const JSON_GUARDS_JS = path.join(__dirname, '../../server/dashboard/building-blocks/json-guards.js');
const VIEWS_JS = path.join(__dirname, '../../server/dashboard/app/views.js');
const SHORTCUTS_JS = path.join(__dirname, '../../server/dashboard/features/shortcuts/controls.js');
const SESSIONS_RENDER_JS = path.join(__dirname, '../../server/dashboard/features/sessions/render.js');

function createSandbox(initialStore = {}) {
  const store = { ...initialStore };
  const elements = new Map();
  const makeEl = id => {
    const attrs = new Map();
    const el = {
      id, innerHTML: '', dataset: {}, attributes: attrs,
      hasAttribute: name => attrs.has(name),
      setAttribute: (name, val) => attrs.set(name, String(val)),
      toggleAttribute: (name, force) => {
        if (force === undefined) attrs.has(name) ? attrs.delete(name) : attrs.set(name, '');
        else if (force) attrs.set(name, '');
        else attrs.delete(name);
      },
      focus() {}, select() {},
    };
    elements.set(id, el);
    return el;
  };
  for (const id of ['layouts', 'settingsViews', 'filters', 'panels', 'q', 'keysHelp', 'shortcuts']) makeEl(id);
  const stageEl = makeEl('stage');
  let comparedCalls = [];
  let scheduled = [];
  const context = vm.createContext({
    TEXT: {
      allActivity: 'All activity',
      views: { home: 'Home', usage: 'Usage', compare: 'Compare', overview: 'Overview', route: 'Route', chat: 'Chat', changes: 'Changes', context: 'Context', analyze: 'Analyze', limits: 'Limits', 'left-behind': 'Left behind' },
      viewGroups: { workspace: 'Across sessions', session: n => `Views of ${n}`, scopeTitle: n => n, needsSession: 'Pick a session' },
      compare: { remove: 'Remove', full: 'Full', addThis: 'Add to Compare' },
      shortcuts: { buttonTitle: 'Shortcuts' },
    },
    SETTING_KEYS: { layout: 'so.layout', sessionView: 'so.sessionView', hiddenViews: 'so.hiddenViews' },
    ALL_SESSIONS: '__all__',
    storage: { get: (k, fb) => (k in store ? store[k] : fb), set: (k, v) => { store[k] = String(v); } },
    state: { view: 'home', scope: 's1', sessions: new Map([['s1', { id: 's1', name: 'Session One' }], ['s2', { id: 's2', name: 'Session Two' }]]) },
    compareWide: false, viewNeedsDrawing: false, activityChanged: false, COMPARE_LETTERS: ['A', 'B', 'C'],
    elementById: id => elements.get(id) || null,
    closestTo: (event, selector) => event.target.closest(selector), dataOf: (element, name) => element.dataset[name] ?? '',
    escapeHtml: s => String(s), stripTags: s => String(s), baseName: s => String(s), shorten: s => String(s),
    sessionName: s => s.name || s.id,
    fitPanelsToWindow() {}, renderDetails() {}, scheduleRender: (...parts) => scheduled.push(...parts), showUsage() {}, loadLeftBehindPage() {}, loadLimits() {},
    compareSlotOf: () => -1, isCompareFull: () => false, iconSvg: name => `<svg data-icon="${name}"></svg>`,
    toggleCompared: id => comparedCalls.push(id),
    selectAdjacentTurn() {}, selectEdgeTurn() {}, closeSelectedTurn() {}, selectAdjacentSession() {},
    selectSessionFromKeyboard() {}, selectNextSessionNeedingYou() {}, toggleSelectedSessionPin() {},
    toggleSessionsHidden() {}, toggleDetailSize() {}, toggleCompareWide() {}, toggleFrozen() {}, renderShortcutsDialog() {},
    location: { href: 'http://localhost:3333/?layout=home' },
    history: { pushState() {}, replaceState() {} },
    document: { querySelector: sel => (sel === '.stage' ? stageEl : null), body: { toggleAttribute() {} }, addEventListener() {} },
    URL, Map, Set, Array, Object, Number, String, JSON, Math, Date,
  });
  vm.runInContext(fs.readFileSync(JSON_GUARDS_JS, 'utf8'), context, { filename: 'json-guards.js' });
  vm.runInContext(fs.readFileSync(VIEWS_JS, 'utf8'), context, { filename: 'views.js' });
  vm.runInContext(fs.readFileSync(SHORTCUTS_JS, 'utf8'), context, { filename: 'shortcuts/controls.js' });
  vm.runInContext(fs.readFileSync(SESSIONS_RENDER_JS, 'utf8'), context, { filename: 'sessions/render.js' });
  return { context, store, elements, comparedCalls, scheduled };
}

test('hiding any toggleable view removes its header tab and persists across reload', () => {
  for (const viewId of ['overview', 'route', 'chat', 'changes', 'context', 'analyze', 'compare', 'limits', 'left-behind']) {
    const { context, store, elements } = createSandbox();
    context.renderViewTabs();
    assert.match(elements.get('layouts').innerHTML, new RegExp(`data-layout="${viewId}"`));
    context.setViewVisible(viewId, false);
    assert.doesNotMatch(elements.get('layouts').innerHTML, new RegExp(`data-layout="${viewId}"`));
    const reloaded = createSandbox(store);
    reloaded.context.renderViewTabs();
    assert.doesNotMatch(reloaded.elements.get('layouts').innerHTML, new RegExp(`data-layout="${viewId}"`));
  }
});

test('Home and Usage stay shown and cannot be cleared in Settings -> Views', () => {
  const { context, elements } = createSandbox();
  context.renderSettingsViews();
  const html = elements.get('settingsViews').innerHTML;
  assert.match(html, /data-toggle-view="home" checked disabled/);
  assert.match(html, /data-toggle-view="usage" checked disabled/);
  context.setViewVisible('home', false);
  context.setViewVisible('usage', false);
  assert.equal(context.isViewShown('home'), true);
  assert.equal(context.isViewShown('usage'), true);
});

test('number keys 1-9 follow the visible tabs order', () => {
  const { context, elements } = createSandbox();
  context.setViewVisible('chat', false);
  context.renderViewTabs();
  assert.match(elements.get('layouts').innerHTML, /data-layout="context"[^>]*aria-keyshortcuts="7"/);
  let prevented = false;
  context.handleShortcutKey({ key: '7', ctrlKey: false, metaKey: false, altKey: false, isComposing: false, target: { closest: () => null }, preventDefault: () => { prevented = true; } });
  assert.equal(prevented, true);
  assert.equal(context.state.view, 'context');
});

test('Limits has the key m and Left behind b, and the keys 1-9 stay with the views before it', () => {
  const { context, elements } = createSandbox();
  context.renderViewTabs();
  const keys = Object.fromEntries([...elements.get('layouts').innerHTML.matchAll(/data-layout="([\w-]+)"[^>]*aria-keyshortcuts="(\w)"/g)].map(match => [match[1], match[2]]));
  assert.deepEqual(keys, { home: '1', usage: '2', compare: '3', overview: '4', route: '5', chat: '6', changes: '7', context: '8', analyze: '9', limits: 'm', 'left-behind': 'b' });
  context.handleShortcutKey({ key: 'm', ctrlKey: false, metaKey: false, altKey: false, isComposing: false, target: { closest: () => null }, preventDefault() {} });
  assert.equal(context.state.view, 'limits');
  context.handleShortcutKey({ key: 'b', ctrlKey: false, metaKey: false, altKey: false, isComposing: false, target: { closest: () => null }, preventDefault() {} });
  assert.equal(context.state.view, 'left-behind');
});

test('opening a hidden view (e.g. ?layout=chat) falls back to Home', () => {
  const { context } = createSandbox({ 'so.hiddenViews': JSON.stringify(['chat']) });
  context.setView('chat', 'replace');
  assert.equal(context.state.view, 'home');
});

test('selecting a session when lastSessionView is hidden opens the first visible session view', () => {
  const { context } = createSandbox({ 'so.sessionView': 'route', 'so.hiddenViews': JSON.stringify(['route']) });
  context.setView('home', 'replace');
  context.openSessionViews('s1');
  assert.equal(context.state.view, 'overview');
});

test('hiding all session views keeps current view on session select and hides session name/tabs in header', () => {
  const allSessionViews = ['overview', 'route', 'chat', 'changes', 'context', 'analyze'];
  const { context, elements } = createSandbox({ 'so.hiddenViews': JSON.stringify(allSessionViews) });
  context.setView('usage', 'replace');
  context.renderViewTabs();
  assert.doesNotMatch(elements.get('layouts').innerHTML, /class="vsession"/);
  context.openSessionViews('s1');
  assert.equal(context.state.view, 'usage');
});

test('hiding Compare removes the session list compare button and disables key c', () => {
  const { context, comparedCalls } = createSandbox({ 'so.hiddenViews': JSON.stringify(['compare']) });
  assert.equal(context.sessionCompareHtml({ id: 's1' }), '');
  let prevented = false;
  context.handleShortcutKey({ key: 'c', ctrlKey: false, metaKey: false, altKey: false, isComposing: false, target: { closest: () => null }, preventDefault: () => { prevented = true; } });
  assert.equal(comparedCalls.length, 0);
  assert.equal(prevented, false);
});
