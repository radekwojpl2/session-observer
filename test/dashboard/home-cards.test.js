// Home's Running section as Cards, its first choice, the numbers at the top and the folded timeline.
// Run with `node --test test/dashboard/home-cards.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openHome, homeSession, ago, MINUTE_MS, HOUR_MS } = require('./home-page.js');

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
  page.run("pickHomeState('working'); pickHomeState('working')");
  assert.equal(page.draw().querySelector('[data-home-state="working"]').getAttribute('aria-pressed'), 'false');
});

test('the timeline folds the older finished sessions, but not with a filter on', () => {
  const ended = n => homeSession('e' + n, { ended: true, agentOpen: false, last: ago(n * HOUR_MS), started: ago(n * HOUR_MS + MINUTE_MS) });
  const page = openHome([working('one'), ...[1, 2, 3, 4, 5].map(ended)], { store: { ...CARDS } });
  const rows = () => page.draw().querySelectorAll('.htl-sess').length;
  assert.equal(rows(), 4);
  assert.equal(page.box.querySelector('[data-home-ended]').textContent, '+2 more');
  page.run('homeAllEndedShown = true');
  assert.equal(rows(), 6);
  page.run("homeAllEndedShown = false; state.agent = 'claude'");
  assert.equal(rows(), 6);
});
