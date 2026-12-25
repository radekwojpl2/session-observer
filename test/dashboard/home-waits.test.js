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
  page.run('state.connected = false; state.lastUpdateAt = Date.now();');
  assert.match(page.draw().querySelector('.hneeds-lost').textContent, /disconnected · last update/);
  page.run('state.connected = true');
  assert.match(page.draw().querySelector('.hneeds-empty').textContent, /Nothing needs you/);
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
  assert.ok(page.draw().querySelector('.hsessions [data-home-reset]'));
  page.run("state.searchText = ''");
  assert.equal(page.draw().querySelector('[data-home-reset]'), null);
});
