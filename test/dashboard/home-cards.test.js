// Home's Running section as Cards, its first choice, the numbers at the top and the folded timeline.
// Run with `node --test test/dashboard/home-cards.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openHome, homeSession, ago, MINUTE_MS, HOUR_MS } = require('./home-page.js');
const { QUIET_GAP_MS } = require('../../server/lib/features/sessions/sessions.js');

const CARDS = { 'so.missionControlMode': 'cards' };
const noWindow = { canFocus: false, canPicture: false };
const working = (id, fields) => homeSession(id, { busy: true, promptAt: ago(12 * MINUTE_MS), lastPrompt: `do ${id}`, lastTool: { name: 'Bash', arg: 'npm test', ts: ago(4000) }, ...fields });
const waiting = id => working(id, { needsYou: [{ key: 'k', kind: 'permission', tool: 'Bash', text: 'rm -r build', since: ago(5000) }] });
const names = box => box.querySelectorAll('.ac-name').map(name => name.textContent);

test('a card says what its agent does and for how long, with or without a window', () => {
  const box = openHome([working('one'), working('two', noWindow)], { store: { ...CARDS } }).draw();
  assert.deepEqual(names(box).sort(), ['one', 'two']);
  const card = box.querySelector('.ac');
  assert.match(card.querySelector('.ac-state').textContent, /^working · 12m/);
  assert.equal(card.querySelector('.ac-call .mono').textContent, 'npm test');
  assert.equal(box.querySelectorAll('.ac-focus').length, 1);
});

test('a working agent with no event for a while says for how long, in amber from 10 minutes', () => {
  const quiet = (ms, fields) => openHome([working('one', { last: ago(ms), promptAt: ago(3 * HOUR_MS), ...fields })], { store: { ...CARDS } });
  assert.equal(quiet(2 * MINUTE_MS).draw().querySelector('.ac-quiet'), null);
  let line = quiet(4.5 * MINUTE_MS).draw().querySelector('.ac-quiet');
  assert.deepEqual([line.textContent, line.classList.contains('long')], ['no activity for 4m', false]);
  line = quiet(45.5 * MINUTE_MS).draw().querySelector('.ac-quiet');
  assert.deepEqual([line.textContent, line.classList.contains('long')], ['no activity for 45m', true]);
  assert.equal(quiet(45 * MINUTE_MS, { busy: false }).draw().querySelector('.ac-quiet'), null, 'an idle agent has its time in its state');
  for (const held of ['state.connectionLostAt = Date.now()', 'toggleFrozen()']) {
    const page = quiet(45 * MINUTE_MS);
    page.run(held);
    assert.equal(page.draw().querySelector('.ac-quiet'), null, held);
  }
});

test('a tile with a window says for how long its agent was quiet too, in place of its last event', () => {
  const tile = openHome([working('one', { last: ago(12.5 * MINUTE_MS) })]).draw().querySelector('.mc-tile');
  assert.ok(tile.querySelector('.ac-quiet').classList.contains('long'));
  assert.doesNotMatch(tile.querySelector('.mc-facts').textContent, /ago/);
});

test('a card of a finished turn shows its reply in place of its last tool call; one with no prompt says so', () => {
  const box = openHome([working('one', { busy: false, lastReply: 'Fixed the cart total.' }), homeSession('shop', { turns: 0, lastPrompt: null })], { store: { ...CARDS } }).draw();
  const [one, empty] = ['one', 'shop'].map(id => box.querySelectorAll('.ac').find(card => card.dataset.item === id));
  assert.equal(one.querySelector('.ac-reply').textContent, 'Fixed the cart total.');
  assert.equal(one.querySelector('.ac-call'), null);
  assert.match(empty.querySelector('.ac-prompt').textContent, /^No prompt yet · started /);
  assert.equal(empty.querySelector('.hneed-project'), null, 'its name is its folder already');
});

test('a session whose turn ended works on while its subagents run', () => {
  const subagent = fields => ({ id: 'a', type: 'Explore', started: ago(MINUTE_MS), ended: null, background: true, ...fields });
  const page = openHome([homeSession('one', { subagentList: [subagent(), subagent({ id: 'b' }), subagent({ id: 'c', ended: ago(1000) })] })], { store: { ...CARDS } });
  let box = page.draw();
  assert.match(box.querySelector('.ac-state').textContent, /^working · 2 subagents running/);
  assert.equal(box.querySelector('[data-home-state="working"] b').textContent, '1');
  page.setSessions([homeSession('one', { last: ago(45 * MINUTE_MS), subagentList: [subagent()] })]);
  assert.match(page.draw().querySelector('.ac-state').textContent, /^working · 1 subagent running/, 'also after a quiet half hour');
  page.setSessions([homeSession('one', { subagentList: [subagent({ ended: ago(1000) })] })]);
  assert.match(page.draw().querySelector('.ac-state').textContent, /^your turn/);
});

test('a tool call of an earlier turn is not what it does now', () => {
  const box = openHome([working('one', { lastTool: { name: 'Bash', arg: 'old', ts: ago(HOUR_MS) } })], { store: { ...CARDS } }).draw();
  assert.equal(box.querySelector('.ac-call'), null);
});

test('an agent that waits on you is at the top only', () => {
  const box = openHome([waiting('one'), working('two')], { store: { ...CARDS } }).draw();
  assert.equal(box.querySelectorAll('.hneed').length, 1);
  assert.deepEqual(names(box), ['two']);
  assert.equal(box.querySelector('.mc-running .hcount').textContent, '1');
});

test('a number shows only the agents in its state, then all again; what waits on you always stays', () => {
  const page = openHome([waiting('one'), working('two'), homeSession('three')], { store: { ...CARDS } });
  page.draw();
  page.run("pickHomeState('yourTurn')");
  const box = page.draw();
  assert.deepEqual(names(box), ['three']);
  assert.equal(box.querySelectorAll('.hneed').length, 1);
  assert.equal(box.querySelector('[data-home-state="yourTurn"]').getAttribute('aria-pressed'), 'true');
  assert.match(box.querySelector('.vhead-sub').textContent, /3 sessions/, 'the header still counts them all');
  assert.equal(box.querySelector('.hsessions .hcount').textContent, '1 of 3');
  assert.equal(box.querySelector('[data-home-state="idle"]').hasAttribute('disabled'), true);
  page.setSessions([waiting('one'), working('two')]);
  assert.deepEqual(names(page.draw()), ['two'], 'the last one left that state');
  page.run("pickHomeState('working')");
  assert.ok(page.draw().querySelector('[data-home-state-all]'));
  assert.equal(page.run('clearHomeState()'), true);
  assert.equal(page.draw().querySelector('[data-home-state-all]'), null);
  assert.equal(page.run('clearHomeState()'), false, 'Esc is then free for the turn');
  page.run("pickHomeState('working'); pickHomeState('working')");
  assert.equal(page.draw().querySelector('[data-home-state="working"]').getAttribute('aria-pressed'), 'false');
});

test('the timeline folds the older finished sessions, but not with a filter on', () => {
  const ended = n => homeSession('e' + n, { ended: true, agentOpen: false, last: ago(n * HOUR_MS), started: ago(n * HOUR_MS + MINUTE_MS) });
  const page = openHome([working('one'), ...[1, 2, 3, 4, 5].map(ended)], { store: { ...CARDS } });
  const rows = () => page.draw().querySelectorAll('.htl-sess').length;
  assert.equal(rows(), 4);
  assert.equal(page.box.querySelector('[data-home-ended]').textContent, '+2 ended sessions');
  page.run('homeAllEndedShown = true');
  assert.equal(rows(), 6);
  page.run("homeAllEndedShown = false; state.agent = 'claude'");
  assert.equal(rows(), 6);
});

test('until you pick a span, the timeline shows the shortest that holds every session whole', () => {
  const pressed = page => page.draw().querySelectorAll('[data-home-span]').find(button => button.getAttribute('aria-pressed') === 'true').dataset.homeSpan;
  const started = hours => homeSession('s' + hours, { started: ago(hours * HOUR_MS) });
  assert.equal(pressed(openHome([started(0.5)])), '1');
  const page = openHome([started(0.5), started(3)]);
  assert.equal(pressed(page), '6');
  page.setSessions([started(0.5), started(9)]);
  assert.equal(pressed(page), 'all');
  page.run("setHomeSpan('1')");
  assert.equal(pressed(page), '1');
});

test('a bar is pale where the session was quiet', () => {
  const ms = minutes => Date.now() - minutes * MINUTE_MS;
  const gaps = activeSpans => openHome([homeSession('one', { started: ago(HOUR_MS), activeSpans })]).draw().querySelectorAll('.htl-gap').length;
  assert.equal(gaps([[ms(60), ms(0)]]), 0);
  assert.equal(gaps([[ms(60), ms(50)], [ms(20), ms(0)]]), 1);
  assert.equal(gaps([[ms(60), ms(50)], [ms(30), ms(25)]]), 2, 'also after its last event, while it is open');
});

test('the page and the server part a bar at the same time, and every language names it', () => {
  for (const language of ['en', 'de', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'pt', 'zh']) {
    const page = openHome([], { language });
    assert.equal(page.run('QUIET_GAP_MS'), QUIET_GAP_MS);
    assert.ok(page.run('TEXT.home.quietGap').includes(String(QUIET_GAP_MS / MINUTE_MS)), language);
  }
});

test('from the fourth wait on, a tile is compact', () => {
  const box = openHome([1, 2, 3, 4, 5].map(n => waiting('w' + n))).draw();
  assert.deepEqual(box.querySelectorAll('.hneed').map(tile => tile.classList.contains('compact')), [false, false, false, true, true]);
});

test('on Home the toolbar has only the views that show something with no session picked', () => {
  const page = openHome([working('one'), working('two')]);
  page.run('renderViewTabs()');
  const html = page.run('lastViewTabsHtml');
  assert.match(html, /data-layout="route"/);
  assert.doesNotMatch(html, /data-layout="changes"/);
});

test('the timeline tells an idle session from an ended one, and the legend names both', () => {
  const quiet = fields => homeSession('s', { last: ago(HOUR_MS), started: ago(2 * HOUR_MS), ...fields });
  const row = fields => openHome([quiet(fields)]).draw().querySelector('.htl-sess');
  assert.ok(row({}).classList.contains('act-idle'));
  assert.ok(row({ ended: true, agentOpen: false }).classList.contains('act-ended'));
  const box = openHome([quiet({})]).draw();
  assert.ok(box.querySelector('.htl-key-idle') && box.querySelector('.htl-key-ended'));
});
