// What needs you on Home, and on the Route it opens: a wait stays for as long as its agent is open, Home never says
// "nothing needs you" when it cannot know, and what a session asks is all there to read.
// Run with `node --test test/dashboard/home-waits.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openHome, homeSession, ago, MINUTE_MS, HOUR_MS } = require('./home-page.js');

const COMMAND = 'kubectl -n production rollout restart deployment/api-gateway && kubectl -n production rollout status deployment/api-gateway --timeout=120s && echo done, tell the team';
const permission = (fields = {}) => ({ key: 'k1', kind: 'permission', tool: 'Bash', text: COMMAND, since: ago(5000), ...fields });
const quiet = (id, fields) => homeSession(id, { busy: true, last: ago(2 * HOUR_MS), needsYou: [permission({ since: ago(2 * HOUR_MS) })], ...fields });
const closed = { agentOpen: false, canFocus: false, canPicture: false };
const alertsOf = page => page.run('newAlerts([...state.sessions.values()]).length');

test('a wait stays for as long as its agent is open, and alerts once', () => {
  const page = openHome([quiet('two')]);
  const box = page.draw();
  assert.equal(box.querySelectorAll('.hneed').length, 1);
  assert.equal(box.querySelector('.hneeds-empty'), null);
  assert.equal(box.querySelector('[data-home-state="needsYou"] b').textContent, '1');
  assert.deepEqual([alertsOf(page), alertsOf(page)], [0, 0], 'it waited when the page opened');
});

test('a quiet wait whose agent may be closed is "may still be waiting", not "nothing needs you"', () => {
  const page = openHome([quiet('two', closed)]);
  const box = page.draw();
  assert.match(box.querySelector('.hmaybe').textContent, /“two” may still be waiting for you/);
  assert.equal(box.querySelector('.hneeds-empty'), null);
  assert.equal(box.querySelector('.hneed'), null);
  for (const gone of [{ agentGone: true }, { ended: true }, { last: ago(13 * HOUR_MS) }]) {
    page.setSessions([quiet('two', { ...closed, ...gone })]);
    assert.ok(page.draw().querySelector('.hneeds-empty'), JSON.stringify(gone));
  }
});

test('without its connection, Home does not say that nothing needs you', () => {
  const page = openHome([homeSession('one')]);
  page.run('state.connected = false; state.connectionLostAt = Date.now();'); // no event ever came
  const box = page.draw();
  assert.match(box.querySelector('.hneeds-lost').textContent, /Connection to the server lost at .* start a new agent session/);
  assert.doesNotMatch(box.textContent, /Nothing needs you/);
  assert.ok(box.querySelector('.home.lost'));
  page.run('state.connected = true; state.connectionLostAt = null');
  assert.match(page.draw().querySelector('.hneeds-empty').textContent, /No questions or permissions waiting. 1 agent finished its turn./);
  page.setSessions([homeSession('one', { last: ago(HOUR_MS) })]);
  assert.match(page.draw().querySelector('.hneeds-empty').textContent, /Nothing needs you right now/);
});

test('without its connection, what waited still shows, under a line that says it may be out of date', () => {
  const page = openHome([homeSession('one', { needsYou: [permission()] })]);
  page.run('state.connected = false; state.connectionLostAt = Date.now();');
  const box = page.draw();
  assert.ok(box.querySelector('.hneeds-lost'));
  assert.equal(box.querySelectorAll('.hneed').length, 1);
});

test('while the sessions load, Home says so and no more', () => {
  const page = openHome([]);
  page.run('state.connected = false; state.sessionsLoaded = false');
  const box = page.draw();
  assert.match(box.textContent, /Loading the sessions…/);
  assert.equal(box.querySelector('.hnums'), null);
  assert.doesNotMatch(box.textContent, /Nothing needs you|No sessions/);
});

test('a lost connection, and its return, are said to a screen reader once', () => {
  const page = openHome([]);
  const news = () => page.document.getElementById('waitNews').textContent;
  page.run('announceConnection()');
  assert.equal(news(), '');
  page.run('state.connectionLostAt = Date.now(); announceConnection()');
  assert.match(news(), /Connection to the server lost/);
  page.run('state.connectionLostAt = null; announceConnection()');
  assert.equal(news(), 'Connected to the server again.');
});

test('a frozen page holds Home as it was, but for what needs you', () => {
  const working = fields => homeSession('one', { busy: true, promptAt: ago(MINUTE_MS), ...fields });
  const page = openHome([working(), homeSession('two')], { store: { 'so.missionControlMode': 'cards' } });
  page.run('toggleFrozen()');
  page.setSessions([working({ busy: false }), homeSession('two', { needsYou: [permission()] }), homeSession('three')]);
  let box = page.draw();
  const count = activity => box.querySelector(`[data-home-state="${activity}"] b`).textContent;
  assert.deepEqual(['needsYou', 'working', 'yourTurn'].map(count), ['1', '1', '0']);
  assert.deepEqual(box.querySelectorAll('.ac-name').map(name => name.textContent), ['one'], 'the one that waits stands above');
  assert.match(box.querySelector('.vhead-sub').textContent, /Frozen: only what needs you is live/);
  page.run('toggleFrozen()');
  box = page.draw();
  assert.deepEqual(['needsYou', 'working', 'yourTurn'].map(count), ['1', '0', '2']);
});

test('a frozen page judges its sessions at the time you froze it, and still shows a pin', async () => {
  const page = openHome([homeSession('one', { busy: true, promptAt: ago(HOUR_MS), last: ago(29 * MINUTE_MS), ...closed })], { store: { 'so.missionControlMode': 'cards' } });
  const later = 'const realNow = Date.now; Date.now = () => realNow() + 5 * 60000;';
  page.run('toggleFrozen()');
  page.run(later);
  assert.equal(page.draw().querySelectorAll('.ac').length, 1);
  page.run('answerOrThrow = askServer = async route => ({ answer: null, error: null }); loadSessions = async () => {}');
  await page.run("setSessionPin('one', true)");
  assert.equal(page.draw().querySelectorAll('.hpins .hsess').length, 1);
  page.run('toggleFrozen()');
  assert.equal(page.draw().querySelectorAll('.ac').length, 0);
});

test('a Focus that failed says why beside its button, not in an alert', async () => {
  const page = openHome([homeSession('one', { needsYou: [permission()] }), homeSession('two')], { store: { 'so.missionControlMode': 'cards' } });
  page.draw();
  await page.run("focusSessionWindow(document.querySelector('.hneed-focus'))");
  const box = page.draw();
  assert.equal(box.querySelectorAll('.focus-failed').length, 1);
  assert.match(box.querySelector('.hneed .focus-failed').textContent, /Something went wrong while bringing the window/);
  page.run('showFocusFailure(null)');
  assert.equal(page.draw().querySelector('.focus-failed'), null);
});

test('the whole command is on its tile; one the server cut ends with "…"', () => {
  const page = openHome([homeSession('one', { needsYou: [permission()] })]);
  assert.equal(page.draw().querySelector('.hwait-text.mono').textContent, COMMAND);
  page.setSessions([homeSession('one', { needsYou: [permission({ text: 'x'.repeat(300) })] })]);
  assert.equal(page.draw().querySelector('.hwait-text.mono').textContent, 'x'.repeat(300) + '…');
});

test('collapsed, "Needs you" opens again when another wait comes, and on the next visit', () => {
  const one = homeSession('one', { needsYou: [permission()] });
  const page = openHome([one, homeSession('two')]);
  page.draw();
  page.run("toggleHomeSection('needs')");
  assert.equal(page.draw().querySelector('.hneed'), null, 'the same wait leaves it shut');
  page.setSessions([one, homeSession('two', { needsYou: [permission({ since: ago(1000) })] })]);
  assert.equal(page.draw().querySelectorAll('.hneed').length, 2);
  page.run("toggleHomeSection('needs')");
  const next = openHome([homeSession('one', { needsYou: [permission()] })], { store: page.store });
  assert.equal(next.draw().querySelectorAll('.hneed').length, 1);
});

test('a new wait is said to a screen reader, one that was there is not', () => {
  const one = homeSession('one', { needsYou: [permission()] });
  const page = openHome([one]);
  const news = () => page.document.getElementById('waitNews').textContent;
  page.run('state.connected = true; announceWaits(sessionsNeedingYou([...state.sessions.values()]));');
  assert.equal(news(), '');
  page.setSessions([one, homeSession('two', { needsYou: [permission()] })]);
  page.run('announceWaits(sessionsNeedingYou([...state.sessions.values()]));');
  assert.equal(news(), 'two needs you');
});

test('each view of a waiting session says what it asks, with Focus, and the Route no longer says "running"', () => {
  const page = openHome([homeSession('one', { needsYou: [permission()], last: ago(MINUTE_MS) })]);
  const html = page.run("sessionWaitsHtml(state.sessions.get('one'))");
  assert.ok(html.includes('--timeout=120s') && html.includes('data-focus-session="one"'));
  assert.match(page.run('routeStateHtml(true, null, {}, true)'), /needs you/);
  assert.equal(page.run("state.scope = 'one'; state.view = 'chat'; bannerSession().id"), 'one');
  assert.equal(page.run("state.view = 'usage'; bannerSession()"), null);
});

test('with a filter that leaves nothing, Home offers to reset it', () => {
  const page = openHome([homeSession('one')]);
  page.run("state.searchText = 'no such text'");
  const box = page.draw();
  assert.ok(box.querySelector('.hsessions [data-home-reset]'));
  assert.match(box.querySelector('.hsessions').textContent, /No sessions match “no such text”/);
  assert.match(box.querySelector('.vhead-sub').textContent, /0 of 1 sessions match/);
  page.run("state.searchText = ''");
  assert.equal(page.draw().querySelector('[data-home-reset]'), null);
});

test('sessions older than the range: Home offers to show them all; with none at all it says how to start', () => {
  const page = openHome([homeSession('old', { last: ago(48 * HOUR_MS), agentOpen: false, canFocus: false, canPicture: false })]);
  const section = page.draw().querySelector('.hsessions');
  assert.match(section.textContent, /No sessions in this range\./);
  assert.equal(section.querySelector('[data-home-range]').textContent, '1 earlier session: show all');
  page.setSessions([]);
  const box = page.draw();
  assert.match(box.textContent, /No sessions yet\. Start an agent/);
  assert.equal(box.querySelector('.hnums'), null);
});

test('a search that only sessions older than the range match says so, and counts those', () => {
  const old = (id, fields) => homeSession(id, { last: ago(48 * HOUR_MS), ...closed, ...fields });
  const page = openHome([homeSession('new'), old('cart'), old('login')]);
  page.run("state.searchText = 'cart'");
  const section = page.draw().querySelector('.hsessions');
  assert.match(section.textContent, /No sessions in this range\./);
  assert.equal(section.querySelector('[data-home-range]').textContent, '1 earlier session: show all');
  assert.ok(section.querySelector('[data-home-reset]'));
});

test('Shift+U that fails shows why on Home when nothing else in sight can: with Needs you collapsed, or from another view', async () => {
  const page = openHome([homeSession('one', { needsYou: [permission()] })]);
  page.run('setView = view => { state.view = view; }'); // (the page's own needs the whole of dashboard.html)
  page.draw();
  page.run("toggleHomeSection('needs')");
  assert.equal(page.draw().querySelector('.hneed'), null);
  await page.run('focusLongestWaiting()');
  assert.ok(page.draw().querySelector('.hneed .focus-failed'));
  page.run("showFocusFailure(null); setView('usage')");
  await page.run('focusLongestWaiting()');
  assert.equal(page.run('state.view'), 'home');
  assert.ok(page.draw().querySelector('.hneed .focus-failed'));
});

test('Shift+U focuses the window that waits the longest, and its button shows the key', async () => {
  const wait = minutes => [permission({ since: ago(minutes * MINUTE_MS) })];
  const page = openHome([homeSession('new', { needsYou: wait(1) }), homeSession('old', { needsYou: wait(9) }), homeSession('nowhere', { needsYou: wait(20), canFocus: false })]);
  const box = page.draw();
  const keyed = box.querySelectorAll('.hneed-focus').filter(button => button.hasAttribute('aria-keyshortcuts'));
  assert.deepEqual(keyed.map(button => button.dataset.focusSession), ['old']);
  page.run('setView = view => { state.view = view; }'); // (the page's own needs the whole of dashboard.html)
  await page.run('focusLongestWaiting()');
  assert.deepEqual(page.requests.filter(url => url.endsWith('/focus')), ['/api/sessions/old/focus']);
});

test("a session's hover card names its subagents, those that run first", () => {
  const subagent = fields => ({ id: 'a', started: ago(9 * MINUTE_MS), ended: ago(7 * MINUTE_MS), type: 'Explore', description: 'find it', ...fields });
  const box = openHome([homeSession('one', { subagentList: [subagent(), subagent({ id: 'b', type: 'Plan', ended: null })] })]).draw();
  assert.deepEqual(box.querySelectorAll('.htl-card-sub').map(line => line.textContent), ['Plan · find it · working', 'Explore · find it · 2m 00s']);
});
