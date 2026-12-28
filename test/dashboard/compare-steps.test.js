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
// a call that failed: its start and its failure
const failedCall = id => [['PreToolUse', { tool_name: 'Bash', tool_use_id: id, tool_input: { command: 'npm ' + id } }], ['PostToolUseFailure', { tool_name: 'Bash', tool_use_id: id, error: 'no ' + id }]];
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

test("each session's longest and most expensive turn are marked, when there is one", () => {
  const { page } = openSteps([prompt('a'), call, ['Stop']], [prompt('a'), call, ['Stop']]);
  const turn = (ms, cost, more = {}) => ({ ms, waitMs: 0, cost, costPartial: false, stops: [{ kind: 'step' }], ...more });
  const standouts = turns => ({ ...page.run(`standoutTurns(${JSON.stringify(turns)})`) });
  assert.deepEqual(standouts([turn(10, 1), turn(30, 2), turn(20, 5)]), { longest: 1, costliest: 2 });
  assert.deepEqual(standouts([turn(10, 1), turn(90, 2, { waitMs: 85 })]), { longest: 0, costliest: 1 }, 'the wait for you is not work');
  assert.deepEqual(standouts([turn(10, 1)]), { longest: -1, costliest: -1 }, 'one turn stands out from nothing');
  assert.deepEqual(standouts([turn(10, 1), turn(10, 1)]), { longest: -1, costliest: -1 }, 'nor do equal ones');
  assert.equal(standouts([turn(10, 1), turn(20, 5), turn(5, null)]).costliest, -1, 'a turn without a price may have cost more');
  assert.equal(standouts([turn(10, 1), turn(20, 5, { costPartial: true })]).costliest, 1, 'at least 5 is more than 1');
  assert.equal(standouts([turn(10, 1, { costPartial: true }), turn(20, 5)]).costliest, -1);
});

test('Next failure goes through the failed steps of every session, turn by turn, and starts again after the last', () => {
  const { page, box } = openSteps(
    [prompt('a'), call, ['Stop'], prompt('b'), ...failedCall('one-b'), ['Stop']],
    [prompt('a'), ...failedCall('two-a'), ['Stop'], prompt('b'), ...failedCall('two-b'), ['Stop']]);
  const next = () => {
    page.run('openNextFailure()');
    page.draw();
    return box.querySelector('.cmp-drill').textContent;
  };
  assert.match(next(), /no two-a[^]*npm two-a/, 'the error comes before the input');
  assert.equal(page.run('compareOpenTurns.has(0)'), true, 'its turn is open');
  assert.match(next(), /no one-b/);
  assert.match(next(), /no two-b/);
  assert.ok(box.querySelector('.cmp-drill').textContent.includes(page.run('TEXT.compare.failureOf(3, 3)')));
  assert.match(next(), /no two-a/);
});

test('a denied call is a failed step: its details say why it was denied, before the input', () => {
  const denied = [['PreToolUse', { tool_name: 'Bash', tool_use_id: 'd', tool_input: { command: 'rm all' } }], ['PermissionDenied', { tool_name: 'Bash', tool_use_id: 'd', reason: 'not <allowed> here' }]];
  const { page, box } = openSteps([prompt('a'), ...denied, ['Stop']], [prompt('a'), call, ['Stop']]);
  page.run('openNextFailure()');
  page.draw();
  const details = box.querySelector('.cmp-drill').textContent;
  assert.match(details, /not (<|&lt;)allowed(>|&gt;) here[^]*rm all/);
  assert.ok(details.includes(page.run('TEXT.permissionDenied')));
  assert.ok(!details.includes(page.run('TEXT.compare.noResultYet')));
  const { failedCalls, tools } = page.run("compareMeasureOf('one')");
  assert.deepEqual([failedCalls, tools.Bash.failed, page.run('comparedFailures(comparedSessions(), comparedSessions().map(session => compareMeasureOf(session.id))).count')], [1, 1, 1], 'Summary and Steps count the same');
});

test('the longest turn is marked also when nothing ran in it', () => {
  const { page } = openSteps([prompt('a'), call, ['Stop']], [prompt('a'), call, ['Stop']]);
  const { noWork, longestTurn } = page.run('TEXT.compare');
  const numbers = (ms, isLongest) => page.run(`compareTurnNumbersHtml({ ms: ${ms}, waitMs: 0, stops: [], tools: 0, cost: null, problems: 1 }, ${isLongest}, false)`);
  assert.ok(numbers(600000, true).includes(noWork));
  assert.ok(numbers(600000, true).includes('>' + longestTurn + '<'));
  assert.ok(!numbers(0, false).includes('·'), 'no time to tell');
});

test('a failure after the turns shown first brings them all, and without a failure there is no button', () => {
  const quiet = Array.from({ length: 20 }, () => [prompt('go'), call, ['Stop']]).flat();
  const { page, box } = openSteps([...quiet, prompt('last'), ...failedCall('late'), ['Stop']], [prompt('a'), call, ['Stop']]);
  page.run('openNextFailure()');
  page.draw();
  assert.match(box.querySelector('.cmp-drill').textContent, /no late/);
  assert.ok(box.querySelector('[data-focus-key="turn:20:0"]'));
  const none = openSteps([prompt('a'), call, ['Stop']], [prompt('a'), call, ['Stop']]);
  assert.equal(none.box.querySelector('[data-compare-next-failure]'), null);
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
