// The line of facts on a tile of Home → Running: how full the context is (a badge: green, amber from 50%, red from 80%), the last event
// and the turns, after the failed tool calls, each only when it is known.
// Run with `node --test test/dashboard/home-facts.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openHome, homeSession, ago, MINUTE_MS, HOUR_MS } = require('./home-page.js');

const context = pct => ({ tokens: pct * 200000, window: 200000, pct });
const tileOf = fields => openHome([homeSession('one', fields)]).draw().querySelector('.mc-tile');
const factsOf = tile => (tile.querySelector('.mc-facts')?.elements || []).map(fact => fact.textContent);

test('the facts: failures, context, last event and turns, so a narrow tile drops the turns first', () => {
  assert.deepEqual(factsOf(tileOf({ turns: 12, failedCalls: 2, context: context(0.41), last: ago(3.5 * MINUTE_MS) })), ['✕ 2', 'ctx 41%', '3m ago', '12 turns']);
});

test('the context is a badge: green, amber from 50%, red from 80%', () => {
  const level = pct => tileOf({ context: context(pct) }).querySelector('.mc-facts .mc-ctx').getAttribute('class');
  assert.deepEqual([0.23, 0.49, 0.5, 0.79, 0.8, 0.97].map(level), ['mc-ctx ok', 'mc-ctx ok', 'mc-ctx mid', 'mc-ctx mid', 'mc-ctx warn', 'mc-ctx warn']);
});

test('what is not known has no fact, and no failure has no mark', () => {
  assert.deepEqual(factsOf(tileOf({ context: null, turns: 1 })), ['just now', '1 turn']);
  assert.deepEqual(factsOf(tileOf({ context: null, turns: 0, last: ago(2 * HOUR_MS) })), []);
  assert.deepEqual(factsOf(tileOf({ context: null, turns: 1, failures: 1 })), ['just now', '1 turn']); // the turn hit a rate limit: no call failed
});

test('an idle agent has its time in its state only', () => {
  const tile = tileOf({ turns: 4, last: ago(2 * HOUR_MS + MINUTE_MS) });
  assert.deepEqual(factsOf(tile), ['4 turns']);
  assert.equal(tile.querySelector('.mc-state').textContent, 'idle · 2h');
});

test('the facts stand above the model\'s line, which stays', () => {
  const modelSummary = { model: 'small', result: { turn: 3, at: ago(1000), outcome: 'finished', line: 'Fixed the cart', about: '' }, progress: null, turns: [] };
  const classes = tileOf({ modelSummary }).childNodes.filter(node => node.nodeType === 1).map(node => node.classList[0]);
  assert.deepEqual(classes, ['mc-head', 'mc-facts', 'sum-now', 'mc-shot']);
});

test('the time changes a tile only when a minute passes', () => {
  const at = seconds => tileOf({ last: ago(seconds * 1000) }).textContent;
  assert.equal(at(2), at(40));
  assert.equal(at(65), at(100));
  assert.notEqual(at(40), at(65));
});
