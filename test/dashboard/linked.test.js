'use strict';
// Linked tabs (server/dashboard/features/linked), run in a sandbox: the address of a session, a turn or a tool call
// (so a link opens it in a new tab or the browser's split view), and the turn one tab picks, picked by the linked tabs
// that show the same session. Two sandboxes share one channel, as two tabs of one dashboard do.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = file => fs.readFileSync(path.join(__dirname, '../../server/dashboard/features/linked', file), 'utf8');

// the events of session s1: a call before the first prompt, then two turns; the dashboard holds them all
const events = [
  { seq: 1, session_id: 's1', event: 'SessionStart' },
  { seq: 2, session_id: 's1', event: 'UserPromptSubmit' },
  { seq: 3, session_id: 's1', event: 'PreToolUse', data: { tool_use_id: 'toolu_a' } },
  { seq: 4, session_id: 's1', event: 'UserPromptSubmit' },
  { seq: 5, session_id: 's2', event: 'UserPromptSubmit' },
];
const turns = [
  { key: 's1:1', events: [events[0]] },
  { key: 's1:2', events: [events[1], events[2]] },
  { key: 's1:4', events: [events[3]] },
  { key: 's2:5', events: [events[4]] },
];

// a tab: the linked scripts with the surrounding page; channel: the BroadcastChannel the tabs share; hash: the
// address it opened at; x: where its window is (tabs of one split view share the window); shown: false behind another tab
// stored: the tab's sessionStorage, which a reload keeps
function tab(channel, { scope = 's1', view = 'chat', sessionTurns = 2, linked = true, hash = '', x = 0, shown = true, stored = new Map(linked ? [['so.linked', 'on']] : []) } = {}) {
  const buttons = { linked: { dataset: {}, classList: { toggle() {} }, setAttribute() {} }, linkedTxt: { textContent: '' } };
  const picked = [];
  const scopes = []; // the sessions selectScope opened in this tab
  const context = vm.createContext({
    state: { scope, view, events, sessions: new Map([['s1', { turns: sessionTurns }], ['s2', { turns: 1 }]]), selectedTurnKey: null, openEventSeqs: new Set() },
    SESSION_VIEWS: ['overview', 'route', 'chat', 'changes', 'context', 'analyze'], lastSessionView: 'route', ALL_SESSIONS: 'all',
    location: { pathname: '/', hash }, viewNeedsDrawing: false, screenX: x, screenY: 0, outerWidth: 1600, outerHeight: 900,
    TEXT: { linked: 'Linked', linkedTabs: n => `Linked · ${n} tabs` },
    setInterval: () => 0, addEventListener() {}, requestAnimationFrame() {},
    findTurn: key => turns.find(turn => turn.key === key),
    escapeHtml: text => String(text), elementById: id => buttons[id],
    closestTo: (event, selector) => event.target.closest(selector), closestOfKind: (event, selector) => event.target.closest(selector),
    dataOf: (element, name) => element.dataset[name] ?? '', HTMLButtonElement: class {}, HTMLAnchorElement: class {},
    sessionStorage: { getItem: key => stored.get(key) ?? null, setItem: (key, value) => stored.set(key, value) },
    document: {
      visibilityState: shown ? 'visible' : 'hidden',
      addEventListener() {},
      createElement: () => ({ textContent: '' }),
      head: { append: style => { buttons[style.id] = style; } },
    },
    BroadcastChannel: function BroadcastChannel() { return channel.join(); },
  });
  context.selectScope = id => {
    scopes.push(id);
    context.state.scope = id;
    context.announceLinkedPlace(); // as the header does when it draws again
  };
  context.selectTurn = (key, seq) => {
    picked.push([key, seq ?? null]);
    context.state.selectedTurnKey = key;
    context.announceLinkedTurn(key, seq); // as the real selectTurn does
  };
  vm.runInContext(read('model.js'), context, { filename: 'linked/model.js' });
  vm.runInContext(read('controls.js'), context, { filename: 'linked/controls.js' });
  context.initLinkedControls();
  // setView(): a view change, as setView makes it (app/views.js)
  const setView = next => { context.state.view = next; context.announceLinkedPlace(); };
  // moveTo(): the tab goes to the window at x, or is shown or hidden, and says so (controls.js checks every second)
  const moveTo = ({ x: nextX = context.screenX, shown: nextShown = context.document.visibilityState === 'visible' }) => {
    context.screenX = nextX;
    context.document.visibilityState = nextShown ? 'visible' : 'hidden';
    context.announceLinkedPlace();
  };
  return { context, picked, scopes, setView, moveTo, label: () => buttons.linkedTxt.textContent, outline: () => buttons.linkedBeside?.textContent ?? '' };
}

// a BroadcastChannel: what one member posts, every other member gets
function sharedChannel() {
  const members = [];
  return {
    join() {
      const member = {
        onmessage: null, listeners: [],
        addEventListener: (name, listener) => member.listeners.push(listener),
        postMessage: data => {
          for (const other of members) {
            if (other === member) continue;
            other.onmessage?.({ data: structuredClone(data) });
            for (const listener of other.listeners) listener({ data: structuredClone(data) });
          }
        },
      };
      members.push(member);
      return member;
    },
  };
}

test('the address of a session opens the view the tab shows, or the last session view from Home', () => {
  const { context } = tab(sharedChannel());
  assert.equal(context.sessionAddress('s1'), '/?layout=chat#session=s1&linked=1');
  context.state.view = 'home';
  assert.equal(context.sessionAddress('s1'), '/?layout=route#session=s1&linked=1');
});

test('the address of a turn counts prompts as an inspect link does; a tool call is named by its id', () => {
  const { context } = tab(sharedChannel());
  assert.equal(context.turnAddress('s1:1', 'chat'), '/?layout=chat#session=s1&turn=0&linked=1', 'before the first prompt');
  assert.equal(context.turnAddress('s1:4', 'chat'), '/?layout=chat#session=s1&turn=2&linked=1');
  assert.equal(context.turnAddress('s1:2', 'route', 3), '/?layout=route#session=s1&tool=toolu_a&linked=1');
});

test('a session whose first prompts the dashboard lacks: the numbers start after them', () => {
  const { context } = tab(sharedChannel(), { sessionTurns: 5 });
  assert.equal(context.turnAddress('s1:4', 'chat'), '/?layout=chat#session=s1&turn=5&linked=1');
  assert.equal(context.turnAddress('s1:1', 'chat'), '/?layout=chat#session=s1&linked=1', 'no number fits a turn before the first held prompt');
});

test('a middle click, Ctrl+click or Shift+click is for the browser; a plain click is for the dashboard', () => {
  const { context } = tab(sharedChannel());
  const opensElsewhere = vm.runInContext('opensElsewhere', context); // (a const: not a property of the sandbox)
  assert.equal(opensElsewhere({ button: 0 }), false);
  for (const click of [{ button: 1 }, { button: 0, ctrlKey: true }, { button: 0, metaKey: true }, { button: 0, shiftKey: true }]) {
    assert.equal(opensElsewhere(click), true, JSON.stringify(click));
  }
});

test('linked tabs that show the same session pick the same turn, and do not send it back', () => {
  const channel = sharedChannel();
  const changes = tab(channel, { view: 'changes' }), chat = tab(channel, { view: 'chat' });
  changes.context.announceLinkedTurn('s1:2', 3);
  assert.deepEqual(chat.picked, [['s1:2', 3]]);
  assert.deepEqual(changes.picked, [], 'the tab that sent it picks nothing more');
  assert.equal(chat.context.viewNeedsDrawing, true, 'Chat draws again, at the turn');
});

test('a tab with another session, a tab not linked, or a turn the tab does not hold: nothing changes', () => {
  const channel = sharedChannel();
  const sender = tab(channel), other = tab(channel, { scope: 's2' }), off = tab(channel, { linked: false });
  sender.context.announceLinkedTurn('s1:4');
  assert.deepEqual(other.picked, []);
  assert.deepEqual(off.picked, []);
  const receiver = tab(channel);
  sender.context.announceLinkedTurn('s1:999');
  assert.deepEqual(receiver.picked, []);
});

test('a tab not linked sends nothing; linking it sends its picked turn at once', () => {
  const channel = sharedChannel();
  const sender = tab(channel, { linked: false }), receiver = tab(channel);
  sender.context.state.selectedTurnKey = 's1:4';
  sender.context.announceLinkedTurn('s1:4');
  assert.deepEqual(receiver.picked, []);
  sender.context.setLinked(true);
  assert.deepEqual(receiver.picked, [['s1:4', null]]);
});

test('linked tabs count each other, and a tab that unlinks or goes quiet leaves the count', () => {
  const channel = sharedChannel();
  const first = tab(channel), second = tab(channel), other = tab(channel, { linked: false });
  assert.equal(first.label(), 'Linked · 2 tabs');
  assert.equal(second.label(), 'Linked · 2 tabs');
  assert.equal(other.label(), 'Linked', 'a tab not linked counts no one');
  second.context.setLinked(false);
  assert.equal(first.label(), 'Linked');
  second.context.setLinked(true);
  assert.equal(first.label(), 'Linked · 2 tabs');
  assert.equal(first.context.forgetGoneLinkedPeers(Date.now() + 26000), true, 'no "here" for 25 s: gone');
});

test('a link from a linked tab opens a linked tab', () => {
  const channel = sharedChannel();
  const linked = tab(channel), unlinked = tab(channel, { linked: false });
  assert.equal(linked.context.sessionAddress('s1'), '/?layout=chat#session=s1&linked=1');
  assert.equal(unlinked.context.sessionAddress('s1'), '/?layout=chat#session=s1');
  const opened = tab(channel, { linked: false, hash: '#session=s1&turn=2&linked=1' });
  assert.equal(opened.label(), 'Linked · 2 tabs', 'with the tab it came from; the tab not linked does not count');
  linked.context.announceLinkedTurn('s1:4');
  assert.deepEqual(opened.picked, [['s1:4', null]]);
});

test('Linked turned off in a tab opened from a link stays off at a reload, though the address still says linked', () => {
  const stored = new Map(), hash = '#session=s1&linked=1';
  const opened = tab(sharedChannel(), { hash, stored });
  assert.equal(vm.runInContext('isLinked', opened.context), true);
  opened.context.setLinked(false);
  const reloaded = tab(sharedChannel(), { hash, stored });
  assert.equal(vm.runInContext('isLinked', reloaded.context), false);
});

// #299: a session picked on Home or Usage opens in the linked tabs beside it
test('a session picked on Home or Usage opens in the linked tab beside it, and the picking tab stays', () => {
  for (const view of ['home', 'usage']) {
    const channel = sharedChannel();
    const list = tab(channel, { view }), chat = tab(channel, { view: 'chat' });
    assert.equal(list.context.sendLinkedSession('s2'), true, view);
    assert.deepEqual(chat.scopes, ['s2'], 'the tab beside opens it, in the view it shows');
    assert.equal(chat.context.state.view, 'chat');
    assert.deepEqual(list.scopes, [], 'the picking tab does not change');
    assert.match(list.outline(), /data-home-session="s2"/, 'it marks the session the tab beside shows');
    assert.doesNotMatch(list.outline(), /"s1"/);
  }
});

// a new split view: both tabs show a session, and the first pick is in the sessions list of one of them
test('a session picked in a session view tab opens in that tab and in the tab beside', () => {
  const channel = sharedChannel();
  const changes = tab(channel, { view: 'changes' }), chat = tab(channel, { view: 'chat' });
  assert.equal(changes.context.sendLinkedSession('s2'), false, 'the session opens in its own tab too');
  changes.context.selectScope('s2'); // as the click does (sessions/controls.js)
  assert.deepEqual(chat.scopes, ['s2'], 'and in the tab beside, in its own view');
  assert.equal(chat.context.state.view, 'chat');
  assert.equal(chat.context.sendLinkedSession('s1'), false);
  assert.deepEqual(changes.scopes, ['s2', 's1'], 'either tab can pick');
});

test('Compare sends no session: its picks fill its own slots', () => {
  const channel = sharedChannel();
  const compare = tab(channel, { view: 'compare' }), chat = tab(channel, { view: 'chat' });
  assert.equal(compare.context.sendLinkedSession('s2'), false);
  assert.deepEqual(chat.scopes, []);
});

test('no tab follows, or Linked is off: the session opens in the picking tab, as today', () => {
  const channel = sharedChannel();
  const home = tab(channel, { view: 'home' });
  tab(channel, { view: 'home' });
  tab(channel, { view: 'compare' });
  const off = tab(channel, { view: 'chat', linked: false });
  assert.equal(home.context.sendLinkedSession('s2'), false, 'a Home, a Compare and a tab not linked do not follow');
  assert.deepEqual(off.scopes, []);
  home.context.setLinked(false);
  tab(channel, { view: 'chat' });
  assert.equal(home.context.sendLinkedSession('s2'), false, 'Linked is off in the picking tab');
});

test('two tabs follow: both open the session, each in its own view', () => {
  const channel = sharedChannel();
  const home = tab(channel, { view: 'home' }), chat = tab(channel, { view: 'chat' }), changes = tab(channel, { view: 'changes', scope: 's2' });
  home.context.sendLinkedSession('s1');
  assert.deepEqual(chat.scopes, [], 'it shows s1 already');
  assert.deepEqual(changes.scopes, ['s1']);
  assert.equal(changes.context.state.view, 'changes');
});

test('a tab that leaves its session view stops following, and loses its mark', () => {
  const channel = sharedChannel();
  const home = tab(channel, { view: 'home' }), other = tab(channel, { view: 'chat' });
  assert.match(home.outline(), /"s1"/);
  other.setView('home');
  assert.equal(home.outline(), '', 'the mark goes as soon as the tab says where it is');
  assert.equal(home.context.sendLinkedSession('s2'), false);
  other.setView('route');
  assert.equal(home.context.sendLinkedSession('s2'), true);
  assert.deepEqual(other.scopes, ['s2']);
});

test('All activity, or a session the tab beside does not know, is not sent or not opened', () => {
  const channel = sharedChannel();
  const home = tab(channel, { view: 'home' }), chat = tab(channel, { view: 'chat' });
  assert.equal(home.context.sendLinkedSession('all'), false);
  home.context.sendLinkedSession('s9');
  assert.deepEqual(chat.scopes, []);
});

// Linked works only between the two tabs of one split view: both shown, in the same window
test('a linked tab in another window, or behind another tab, is not linked with this one', () => {
  const channel = sharedChannel();
  const home = tab(channel, { view: 'home' }), elsewhere = tab(channel, { view: 'chat', x: 1600 }), behind = tab(channel, { view: 'chat', shown: false });
  assert.equal(home.label(), 'Linked', 'it counts neither');
  assert.equal(home.context.sendLinkedSession('s2'), false, 'the session opens in this tab, as without Linked');
  assert.deepEqual(elsewhere.scopes, []);
  assert.deepEqual(behind.scopes, []);
  const chat = tab(channel, { view: 'chat' });
  chat.context.announceLinkedTurn('s1:4');
  assert.deepEqual(elsewhere.picked, [], 'a turn does not go to another window');
  assert.deepEqual(behind.picked, [], 'or to a tab behind another');
});

test('a tab put into the split view links; one taken out of it, or hidden, unlinks', () => {
  const channel = sharedChannel();
  const home = tab(channel, { view: 'home' }), other = tab(channel, { view: 'chat', x: 1600 });
  assert.equal(home.label(), 'Linked');
  other.moveTo({ x: 0 });
  assert.equal(home.label(), 'Linked · 2 tabs');
  assert.equal(home.context.sendLinkedSession('s2'), true);
  assert.deepEqual(other.scopes, ['s2']);
  other.moveTo({ shown: false });
  assert.equal(home.label(), 'Linked');
  assert.equal(home.context.sendLinkedSession('s1'), false);
  assert.equal(home.outline(), '', 'the mark goes too');
});

// "started by" and "started" in a session's header (sessions/links.js): a pick like one in the sessions list
test('a link to the session that started this one, or that it started, opens in the tab beside too', () => {
  const channel = sharedChannel();
  const route = tab(channel, { view: 'route' }), chat = tab(channel, { view: 'chat' });
  const { context } = route, clicks = [];
  const pageElement = context.elementById;
  context.elementById = id => (id === 'sessions' ? { addEventListener() {} } : pageElement(id));
  context.document.addEventListener = (name, listener) => { if (name === 'click') clicks.push(listener); };
  context.initSessionsSizeControls = () => {};
  context.openSessionView = view => { context.state.view = view; };
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../../server/dashboard/features/sessions/controls.js'), 'utf8'), context, { filename: 'sessions/controls.js' });
  context.initSessionsControls();
  const link = { dataset: { openSession: 's2' } };
  for (const click of clicks) click({ target: { closest: selector => (selector === '[data-open-session]' ? link : null) }, preventDefault() {}, stopPropagation() {} });
  assert.deepEqual(route.scopes, ['s2']);
  assert.deepEqual(chat.scopes, ['s2']);
  assert.equal(chat.context.state.view, 'chat', 'in the view it shows');
});
