// The Left behind tile of Compare (features/compare/left-behind), over the server's answers given by the test.
// Run with `node --test test/dashboard/compare-left-behind.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { homeSession } = require('./home-page.js');
const { openCompare } = require('./compare-page.js');

const PROGRAMS = 'GET /api/sessions/<id>/processes', LEFT = 'GET /api/sessions/<id>/left-behind';
const stopped = (count = 0) => ({ state: 'stopped', count, programs: [] });
const left = (fields = {}) => ({ scratchpad: null, worktrees: [], untracked: { count: 0, files: [] }, ...fields });
const folder = (files, bytes, fields = {}) => ({ path: '/tmp/s', files, bytes, lastChange: '2026-01-01T00:00:00.000Z', largest: [], ...fields });
const session = (id, fields = {}) => homeSession(id, { scratchpad: '/tmp/' + id, ...fields });
const verdicts = cells => cells.map(cell => /better|worse/.exec(cell.querySelector('.cmp-d')?.getAttribute('class') ?? '')?.[0] ?? null);
const tileText = page => page.box.querySelectorAll('.cmp-tile').map(tile => tile.textContent).find(text => text.startsWith('Left behind'));

test('one session left more: the values, and its change from A is worse', async () => {
  const { page, row, cells, measure, settle } = await openCompare([session('one'), session('two')], {
    [PROGRAMS]: { one: stopped(), two: stopped(1) },
    [LEFT]: { one: left(), two: left({ scratchpad: folder(312, 8912896), worktrees: [{ folder: 'w', branch: 'x', changed: 3, notPushed: 1, sessions: ['two'] }], untracked: { count: 2, files: [] } }) },
  });
  measure(['same', 'same']);
  await settle();
  assert.deepEqual(row('Programs left running'), ['0', '1+1']);
  assert.match(row('Scratchpad')[1], /^312 files · 8\.5 MB/);
  assert.equal(row('Scratchpad')[0], '0');
  assert.match(row('Worktrees')[1], /^1 · 3 changed files, 1 commit not pushed/);
  assert.deepEqual(row('Untracked files'), ['0', '2+2']);
  for (const label of ['Programs left running', 'Scratchpad', 'Worktrees', 'Untracked files']) assert.deepEqual(verdicts(cells(label)), [null, 'worse'], label);
  measure(['same', 'another']);
  await settle();
  assert.deepEqual(verdicts(cells('Programs left running')), [null, null], 'different tasks are not scored');
  assert.match(tileText(page), /different tasks/);
});

test('an agent that still runs has left no programs yet: agent open, with no change', async () => {
  const { row, measure, settle } = await openCompare([session('one'), session('two')], {
    [PROGRAMS]: { one: stopped(2), two: { state: 'running', count: 4, programs: [] } }, [LEFT]: { one: left(), two: left() },
  });
  measure(['same', 'same']);
  await settle();
  assert.deepEqual(row('Programs left running'), ['2', 'agent open']);
});

test('n/a, never 0, for what an agent does not report or the system cannot read', async () => {
  const { page, row } = await openCompare([session('one'), session('two', { agent: 'codex', scratchpad: null })], {
    [PROGRAMS]: { one: { state: 'unsupported', count: 0, programs: [] }, two: { state: 'unknown', count: 0, programs: [] } }, [LEFT]: { one: left(), two: left() },
  });
  assert.deepEqual(row('Programs left running'), ['n/a', 'n/a']);
  assert.deepEqual(row('Scratchpad'), ['0', 'n/a']);
  assert.doesNotMatch(tileText(page), /Nothing left behind/);
});

test('git could not read a repository: n/a, or at least what it did read', async () => {
  const failed = left({ worktreesError: 'bad config', untracked: { error: 'bad config', count: 0, files: [] } }), partly = left({ untracked: { error: 'bad config', count: 3, files: [] } });
  const { page, row, cells } = await openCompare([session('one'), session('two')], { [PROGRAMS]: { one: stopped(), two: stopped() }, [LEFT]: { one: failed, two: partly } });
  assert.deepEqual(row('Worktrees'), ['n/a', '0']);
  assert.deepEqual(row('Untracked files'), ['n/a', '≥ 3']);
  assert.match(cells('Worktrees')[0].querySelector('.muted').getAttribute('title'), /bad config/);
  assert.doesNotMatch(tileText(page), /Nothing left behind/);
});

test('when every value is known and none left anything, one line says so', async () => {
  const { page, row } = await openCompare([session('one'), session('two')], { [PROGRAMS]: { one: stopped(), two: stopped() }, [LEFT]: { one: left({ scratchpad: folder(0, 0) }), two: left() } });
  assert.match(tileText(page), /Nothing left behind\./);
  assert.equal(row('Worktrees'), null);
});

test('one source that fails leaves the others, and its Retry reads only what failed', async () => {
  const answers = { [PROGRAMS]: { one: stopped(), two: stopped(1) }, [LEFT]: { one: left(), two: new Error('disk busy') } };
  const { page, row, click, asked } = await openCompare([session('one'), session('two')], answers);
  page.run('setCompareDifferencesOnly(true)');
  assert.deepEqual(row('Programs left running'), ['0', '1+1']);
  assert.match(row('Scratchpad')[1], /disk busy/);
  assert.equal(row('Worktrees')[1], 'n/a');
  answers[LEFT].two = left({ untracked: { count: 5, files: [] } });
  const before = asked.length;
  await click('[data-focus-key="read:left:two"]');
  assert.deepEqual(asked.slice(before), [`${LEFT} two`]);
  assert.deepEqual(row('Untracked files'), ['0', '5+5']);
});

test('a value opens the Overview of its session', async () => {
  const { page, click } = await openCompare([session('one'), session('two')], { [PROGRAMS]: { one: stopped(), two: stopped(1) }, [LEFT]: { one: left(), two: left() } });
  await click('[data-focus-key="programs-programs:two"]');
  assert.deepEqual([page.run('state.view'), page.run('state.scope')], ['overview', 'two']);
});
