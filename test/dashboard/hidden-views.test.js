// Settings → Views (server/dashboard/app/views.js): views hidden there leave the header, the keys 1–9 follow the tabs
// shown, a link or a jump to a hidden view opens another, and the choice is kept in the browser. Runs views.js in a vm
// with a fake page. Zero dependencies — run with `node --test test/dashboard/hidden-views.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const VIEWS_JS = path.join(__dirname, '..', '..', 'server', 'dashboard', 'app', 'views.js');
const LABELS = { home: 'Home', overview: 'Overview', route: 'Route', chat: 'Chat', context: 'Context', analyze: 'Analyze', compare: 'Compare', usage: 'Usage' };

// an element of the fake page; focused: the selectors given focus by querySelector(…).focus()
function element(focused = []) {
  return { innerHTML: '', dataset: {}, toggleAttribute() {}, querySelector: selector => ({ focus: () => focused.push(selector) }) };
}

// views.js with its page around it faked; hidden: the views saved as hidden, search: the address's ?…
function loadViews({ hidden, search = '', scope = 'session-1' } = {}) {
  const saved = new Map();
  if (hidden) saved.set('so.hiddenViews', JSON.stringify(hidden));
  const elements = {};
  const rendered = [];
  const focused = [];
  const context = vm.createContext({
    TEXT: {
      views: LABELS,
      viewGroups: { workspace: 'Across sessions', session: name => `Views of ${name}`, scopeTitle: name => name, needsSession: 'Pick a session' },
      viewSettings: { title: 'Views', key: 'key', alwaysShown: 'always shown', sessionGroup: 'The session\'s', keyTitle: n => `Key ${n}`, noKey: 'No key' },
    },
    SETTING_KEYS: { layout: 'so.layout', sessionView: 'so.sessionView', hiddenViews: 'so.hiddenViews' },
    storage: { get: (key, fallback) => saved.has(key) ? saved.get(key) : fallback, set: (key, value) => saved.set(key, value) },
    ALL_SESSIONS: '__all__',
    state: { view: 'home', scope, sessions: new Map([['session-1', { id: 'session-1' }], ['session-2', { id: 'session-2' }]]) },
    location: { href: `http://127.0.0.1:4777/${search}`, search },
    URL, URLSearchParams,
    history: { pushState() {}, replaceState() {} },
    document: { querySelector: () => element(), body: element(), activeElement: null },
    elementById: id => (elements[id] ||= element(focused)),
    escapeHtml: text => String(text),
    shorten: text => text,
    sessionName: session => session.id,
    fitPanelsToWindow() {}, renderDetails() {}, showUsage() {},
    scheduleRender: (...parts) => rendered.push(...parts),
    compareWide: false, viewNeedsDrawing: false, activityChanged: false,
  });
  vm.runInContext(fs.readFileSync(VIEWS_JS, 'utf8'), context, { filename: VIEWS_JS });
  const run = code => vm.runInContext(code, context);
  return { run, saved, elements, rendered, focused, state: context.state, document: context.document };
}

const shownIds = page => page.run('shownViews().map(view => view.id)');
const tabKeys = html => [...html.matchAll(/data-layout="(\w+)"[^>]*aria-keyshortcuts="(\d)"/g)].map(([, id, key]) => `${id}:${key}`);

test('every view is shown until one is hidden', () => {
  const page = loadViews();
  assert.deepEqual([...shownIds(page)], ['home', 'usage', 'compare', 'overview', 'route', 'chat', 'context', 'analyze']);
});

test('the hidden views are read back after a reload; Home, Usage and unknown ids stay shown', () => {
  const page = loadViews({ hidden: ['route', 'home', 'usage', 'nope', 'compare'] });
  assert.deepEqual([...shownIds(page)], ['home', 'usage', 'overview', 'chat', 'context', 'analyze']);
});

test('a stored value that is not a list hides nothing', () => {
  for (const stored of ['{', '"route"', '{"route":1}']) {
    const page = loadViews();
    page.saved.set('so.hiddenViews', stored);
    page.run('hiddenViews = readHiddenViews()');
    assert.equal(shownIds(page).length, 8, stored);
  }
});

test('the header shows only the tabs shown, and the keys 1–9 follow them', () => {
  const page = loadViews({ hidden: ['route', 'context', 'compare'] });
  page.run('renderViewTabs()');
  const html = page.elements.layouts.innerHTML;
  assert.deepEqual(tabKeys(html), ['home:1', 'usage:2', 'overview:3', 'chat:4', 'analyze:5']);
  assert.ok(html.includes('class="vsession"'), 'the session\'s name and tabs show');
});

test('with every session view hidden, the header shows no session name and no session tabs', () => {
  const page = loadViews({ hidden: ['overview', 'route', 'chat', 'context', 'analyze'] });
  page.run('renderViewTabs()');
  const html = page.elements.layouts.innerHTML;
  assert.deepEqual(tabKeys(html), ['home:1', 'usage:2', 'compare:3']);
  assert.ok(!html.includes('vsession') && !html.includes('vscope'));
});

test('a link to a hidden view opens Home', () => {
  assert.equal(loadViews({ hidden: ['chat'], search: '?layout=chat' }).run('viewFromAddress()'), 'home');
  assert.equal(loadViews({ hidden: ['compare'], search: '?layout=compare' }).run('viewFromAddress()'), 'home');
  assert.equal(loadViews({ hidden: ['route'], search: '?layout=chat' }).run('viewFromAddress()'), 'chat');
});

test('a session picked from Home opens the first session view shown when the one used last is hidden', () => {
  const page = loadViews({ hidden: ['route'] });
  page.run(`lastSessionView = 'route'; openSessionViews('session-1')`);
  assert.equal(page.state.view, 'overview');
});

test('a session picked from Home opens the session view used last when it is shown', () => {
  const page = loadViews({ hidden: ['overview'] });
  page.run(`lastSessionView = 'chat'; openSessionViews('session-1')`);
  assert.equal(page.state.view, 'chat');
});

test('with All activity, a session view that shows one session only is passed over', () => {
  const page = loadViews({ hidden: ['overview', 'route', 'chat'], scope: '__all__' });
  page.run(`lastSessionView = 'context'; openSessionViews('__all__')`);
  assert.equal(page.state.view, 'home', 'Context and Analyze have nothing to show for All activity');
});

test('with every session view hidden, picking a session keeps the view open', () => {
  const page = loadViews({ hidden: ['overview', 'route', 'chat', 'context', 'analyze'] });
  page.state.view = 'usage';
  page.run(`openSessionViews('session-1')`);
  assert.equal(page.state.view, 'usage');
});

test('a jump to a hidden session view opens the first session view shown; to hidden Compare, Home', () => {
  const page = loadViews({ hidden: ['overview', 'route', 'compare'] });
  page.run(`setView('route')`);
  assert.equal(page.state.view, 'chat');
  page.run(`setView('compare')`);
  assert.equal(page.state.view, 'home');
});

test('hiding a view saves the choice, and the open view gives way when it is the one hidden', () => {
  const page = loadViews();
  page.run(`setView('route')`);
  page.run(`setViewShown('route', false)`);
  assert.deepEqual(JSON.parse(page.saved.get('so.hiddenViews')), ['route']);
  assert.equal(page.state.view, 'overview');
  assert.ok(page.rendered.includes('sessions'), 'the sessions list redraws (its compare control follows Compare)');
  page.run(`setViewShown('route', true)`);
  assert.deepEqual(JSON.parse(page.saved.get('so.hiddenViews')), []);
});

test('Home and Usage cannot be hidden', () => {
  const page = loadViews();
  page.run(`setViewShown('home', false); setViewShown('usage', false)`);
  assert.ok(page.run(`isViewShown('home') && isViewShown('usage')`));
  page.run('renderViewSettings()');
  const html = page.elements.viewSettings.innerHTML;
  for (const id of ['home', 'usage']) assert.match(html, new RegExp(`data-view-shown="${id}" checked disabled`));
  assert.doesNotMatch(html, /data-view-shown="route"[^>]*disabled/);
});

test('Settings → Views names the key each view shown gets, and none for a hidden one', () => {
  const page = loadViews({ hidden: ['route', 'context', 'compare'] });
  page.run('renderViewSettings()');
  const keys = [...page.elements.viewSettings.innerHTML.matchAll(/data-view-shown="(\w+)".*?class="hviews-key"[^>]*>([^<]+)</g)].map(([, id, key]) => `${id}:${key}`);
  assert.deepEqual(keys, ['home:1', 'usage:2', 'compare:–', 'overview:3', 'route:–', 'chat:4', 'context:–', 'analyze:5']);
});

test('a jump to a hidden view with the session it opens picks a view that has something to show for that session', () => {
  // All activity is selected, so Context has nothing to show now; the session the click selects next has
  const page = loadViews({ hidden: ['overview', 'route', 'chat'], scope: '__all__' });
  page.run(`setView('route', 'push', 'session-1')`);
  assert.equal(page.state.view, 'context');
});

test('a jump to a hidden view without a session picks for the session selected now', () => {
  const page = loadViews({ hidden: ['overview', 'route', 'chat'], scope: '__all__' });
  page.run(`setView('route')`);
  assert.equal(page.state.view, 'home', 'Context and Analyze have nothing to show for All activity');
});

test('a box ticked in Settings → Views keeps the keyboard focus across the redraw', () => {
  const page = loadViews();
  page.document.activeElement = { dataset: { viewShown: 'compare' } };
  page.run(`setViewShown('compare', false)`);
  assert.deepEqual(page.focused, ['[data-view-shown="compare"]']);
});

test('a redraw of Settings → Views moves no focus when no box had it', () => {
  const page = loadViews();
  page.document.activeElement = { dataset: {} };
  page.run('renderViewSettings()');
  assert.deepEqual(page.focused, []);
});

// the shortcuts dialog (features/shortcuts): the keys 1–9 name the views shown, and the Compare keys go with Compare
const SHORTCUTS_DIR = path.join(__dirname, '..', '..', 'server', 'dashboard', 'features', 'shortcuts');

function shortcutsHtml(hidden) {
  // the views in the header's order, as views.js lists them
  const views = ['home', 'usage', 'compare', 'overview', 'route', 'chat', 'context', 'analyze'].map(id => ({ id, label: LABELS[id] }));
  const context = vm.createContext({
    TEXT: { shortcuts: new Proxy({ views: 'Views' }, { get: (words, key) => words[key] ?? `<${String(key)}>` }) },
    shownViews: () => views.filter(view => !hidden.includes(view.id)),
    isViewShown: id => !hidden.includes(id),
    escapeHtml: text => String(text),
  });
  for (const file of ['model.js', 'render.js']) vm.runInContext(fs.readFileSync(path.join(SHORTCUTS_DIR, file), 'utf8'), context, { filename: file });
  return vm.runInContext('shortcutSectionHtml(SHORTCUT_SECTIONS[0])', context);
}

test('the shortcuts dialog names only the views shown for the keys 1–9', () => {
  const html = shortcutsHtml(['compare', 'route']);
  assert.match(html, /Views: Home, Usage, Overview, Chat, Context, Analyze</);
});

test('the shortcuts dialog leaves out the Compare keys while Compare is hidden', () => {
  assert.doesNotMatch(shortcutsHtml(['compare']), /<compareSession>|<compareWide>/);
  const shown = shortcutsHtml([]);
  assert.match(shown, /<compareSession>/);
  assert.match(shown, /<compareWide>/);
});

// Home's Reports section (features/home/render.js): each report opens in Analyze, so the section goes while Analyze is
// hidden. Runs render.js in a vm with what homeReportsHtml reads faked.
const HOME_RENDER_JS = path.join(__dirname, '..', '..', 'server', 'dashboard', 'features', 'home', 'render.js');

function loadHomeReports({ analyzeShown }) {
  let fetched = 0;
  const context = vm.createContext({
    storage: { get: (key, fallback) => fallback },
    SETTING_KEYS: { homeCollapsed: 'so.homeCollapsed' },
    TEXT: { expand: 'Expand', collapse: 'Collapse', home: { more: n => `${n} more` }, analyze: { reportsTitle: 'Reports', newCount: n => `${n} new` } },
    state: { sessions: new Map([['session-1', { id: 'session-1' }]]) },
    allReports: { list: null },
    fetchAllReports: () => { fetched++; },
    isReportNew: () => false,
    isViewShown: id => id !== 'analyze' || analyzeShown,
    escapeHtml: text => String(text),
  });
  vm.runInContext(fs.readFileSync(HOME_RENDER_JS, 'utf8'), context, { filename: HOME_RENDER_JS });
  const run = code => vm.runInContext(code, context);
  run('homeReportRowHtml = report => `<li data-home-report="${report.sessionId}"></li>`'); // the row's own look is not tested here
  return { run, fetched: () => fetched };
}

test('Home shows no Reports section while Analyze is hidden, and fetches no reports for it', () => {
  const page = loadHomeReports({ analyzeShown: false });
  assert.equal(page.run('homeReportsHtml()'), '');
  assert.equal(page.fetched(), 0);
});

test('Home shows its Reports section while Analyze is shown', () => {
  const page = loadHomeReports({ analyzeShown: true });
  page.run('homeReportsHtml()');
  assert.equal(page.fetched(), 1, 'the list is fetched the first time');
  page.run(`allReports.list = [{ sessionId: 'session-1', kind: 'review', savedAt: 0 }]`);
  assert.match(page.run('homeReportsHtml()'), /data-home-report="session-1"/);
});
