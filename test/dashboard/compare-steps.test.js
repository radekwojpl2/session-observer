// Compare, Steps: what a closed turn says, drawn by the page's own scripts over the small DOM of home-page.js.
// Run with `node --test test/dashboard/compare-steps.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { openHome, homeSession } = require('./home-page.js');

// two sessions side by side; one: rows of [event, data], two: the same, or null when its events could not be loaded
function openSteps(one, two) {
  const page = openHome([homeSession('one', { activity: 'ended' }), homeSession('two', { activity: 'ended' })]);
  page.run(`
    for (const [id, rows] of Object.entries(${JSON.stringify({ one, two })})) {
      const events = (rows || []).map(([event, data = {}], index) => ({ event, seq: index + 1, session_id: id, ts: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(), data }));
      compareData.set(id, rows ? { events, measure: measureSessionEvents(events, '') } : { failed: true });
    }
    setCompareIds(['one', 'two']);
    setCompareTab('steps');
    state.view = 'compare';`);
  const box = page.draw();
  return { page, box, turn: (index, column) => box.querySelector(`[data-focus-key="turn:${index}:${column}"]`) };
}
const call = ['PreToolUse', { tool_name: 'Bash', tool_use_id: 'a', tool_input: { command: 'ls' } }];
const prompt = text => ['UserPromptSubmit', { prompt: text }];

test('a closed turn shows its prompt, and how it ended when it did not simply finish', () => {
  const { page, turn } = openSteps(
    [prompt('fix the bug'), call, ['Interrupt'], prompt('again'), call, ['StopFailure'], prompt('last'), call],
    [prompt('fix it all'), call, ['Stop']]);
  const { interrupted, failedLc, unfinished } = page.run('TEXT');
  assert.match(turn(0, 0).textContent, /fix the bug/);
  assert.ok(turn(0, 0).textContent.includes(interrupted));
  assert.ok(turn(1, 0).textContent.includes(failedLc));
  assert.ok(turn(2, 0).textContent.includes(unfinished));
  for (const word of [interrupted, failedLc, unfinished]) assert.ok(!turn(0, 1).textContent.includes(word), 'a finished turn says nothing more');
});

test('a turn in which nothing ran says so', () => {
  const { page, turn } = openSteps([prompt('hi'), ['Stop']], [prompt('hi'), call, ['Stop']]);
  assert.ok(turn(0, 0).textContent.includes(page.run('TEXT.compare.noWork')));
  assert.ok(!turn(0, 1).textContent.includes(page.run('TEXT.compare.noWork')));
});

test('a session whose events could not be loaded says so in its column, not that it has no such turn', () => {
  const { box, turn } = openSteps([prompt('one'), call, ['Stop'], prompt('two'), call, ['Stop']], null);
  assert.ok(turn(1, 0));
  assert.equal(box.querySelectorAll('[data-focus-key="retry-steps:two"]').length, 1, 'once, with a way to load them');
  assert.ok(!box.querySelector('.cmp-cards').textContent.includes('–'));
});
