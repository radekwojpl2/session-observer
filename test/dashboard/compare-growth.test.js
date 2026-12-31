// How each session's context grew, in Compare (features/compare/context/growth.js), over events given by the test.
// Run with `node --test test/dashboard/compare-growth.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { homeSession } = require('./home-page.js');
const { openCompare } = require('./compare-page.js');

const prompt = ['UserPromptSubmit', { prompt: 'go' }];
const step = (context, fields = {}) => ['ModelStep', { tokens: { context }, ...fields }];
const call = ['PreToolUse', { tool_name: 'Bash', tool_input: { command: 'npm test' } }];
const compaction = [['PreCompact', { trigger: 'auto' }], ['PostCompact', { trigger: 'auto' }]];

// sessions: { id: its events as [name, data], or null while they load }
async function openGrowth(sessions) {
  const compare = await openCompare(Object.keys(sessions).map(id => homeSession(id)), {});
  for (const [id, list] of Object.entries(sessions)) {
    if (!list) continue;
    // a model step has a later seq than the calls around it, as in the log
    const events = list.map(([event, data], index) => ({ event, seq: index + 1 + (event === 'ModelStep' ? 1000 : 0), session_id: id, agent: 'claude', ts: new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString(), data }));
    compare.page.run(`{ const events = ${JSON.stringify(events)}; compareData.set('${id}', { events, measure: measureSessionEvents(events, '') }); }`);
  }
  await compare.settle();
  const points = index => compare.cells('How it grew')[index].querySelector('.ln').getAttribute('d').slice(1).split('L').map(point => point.split(' ').map(Number));
  return { ...compare, points };
}

test('one prompt with many steps is a line, a point for each step, on one scale for all', async () => {
  const { points } = await openGrowth({ one: [prompt, step(20000), step(50000), step(100000)], two: [prompt, step(20000), step(50000)] });
  assert.deepEqual(points(0), [[0, 80], [50, 50], [100, 0]]);
  assert.deepEqual(points(1), [[0, 80], [100, 50]]);
});

test('the largest jump says its size and turn, and opens its step in Steps', async () => {
  const { page, row, click } = await openGrowth({ one: [prompt, step(20000), step(25000), prompt, step(26000), call, step(64000)], two: [prompt, step(20000), step(20500)] });
  assert.deepEqual(row('How it grew'), ['○ largest jump +38k, Turn 2', '']);
  await click('[data-compare-step]');
  assert.equal(page.run('compareTab'), 'steps');
  assert.equal(page.run('compareDrill.sessionId + compareDrill.seq'), 'one6');
  assert.equal(page.run('compareOpenTurns.has(1)'), true);
});

test('a jump that a prompt made opens its turn, with no details', async () => {
  const { page, click } = await openGrowth({ one: [prompt, step(20000), call, step(22000), prompt, step(64000)], two: [prompt, step(1000), step(2000)] });
  await click('[data-compare-step]');
  assert.equal(page.run('compareTab + compareDrill + compareOpenTurns.has(1)'), 'stepsnulltrue');
});

test('a compaction is marked, and the step after it is not a jump', async () => {
  const { page, row } = await openGrowth({ one: [prompt, step(100000), step(105000), ...compaction, step(120000), step(121000)], two: [prompt, step(1000), step(2000)] });
  assert.match(row('How it grew')[0], /▼ Compacted ○ largest jump \+5k, Turn 1$/);
  assert.deepEqual(page.box.querySelectorAll('.cmp-grow-mark').map(mark => mark.getAttribute('style')), ['left:66.67%'], 'where the context dropped');
});

test('each compaction has a mark: two between the same steps, and one after the last step', async () => {
  const { page, points } = await openGrowth({ one: [prompt, step(100000), ...compaction, ...compaction, step(20000), ...compaction], two: [prompt, step(1000), step(2000)] });
  assert.deepEqual(page.box.querySelectorAll('.cmp-grow-mark').map(mark => mark.getAttribute('style')), ['left:25.00%', 'left:50.00%', 'left:100.00%']);
  assert.deepEqual(points(0), [[0, 0], [50, 80]], 'the line stops at its last step');
});

test('a subagent of an older turn does not hide the call before the largest jump', async () => {
  const { page, click } = await openGrowth({ one: [prompt, step(20000), prompt, step(21000), call, step(64000)], two: [prompt, step(1000), step(2000)] });
  // buildTurns gives a late event of a subagent to the turn that started it
  page.run(`{
    const turns = [{ events: [{ seq: 1 }, { seq: 6 }] }, { events: [{ seq: 3 }, { seq: 5 }, { seq: 7 }] }];
    const events = [{ seq: 1, event: 'UserPromptSubmit' }, { seq: 3, event: 'UserPromptSubmit' }, { seq: 5, event: 'PreToolUse' }, { seq: 6, event: 'PreToolUse', data: { agent_id: 'x' } }, { seq: 7, event: 'ModelStep', data: { tokens: { context: 9 } } }];
    document.growth = contextGrowthOf(events, turns, new Map());
  }`);
  assert.deepEqual([page.document.growth.points[0].callSeq, page.document.growth.points[0].turnIndex], [5, 1]);
  await click('[data-compare-step]');
  assert.equal(page.run('compareDrill.seq'), 5);
});

test('many turns: every start keeps its mark, only fainter', async () => {
  const marksOf = async count => (await openGrowth({ one: Array.from({ length: count }, (_, at) => [prompt, step(1000 + at)]).flat(), two: [prompt, step(1000), step(2000)] })).cells('How it grew')[0].querySelectorAll('.turn');
  assert.equal((await marksOf(41)).filter(mark => !/many/.test(mark.getAttribute('class'))).length, 40);
  assert.equal((await marksOf(60)).filter(mark => /many/.test(mark.getAttribute('class'))).length, 59);
});

test('a subagent has a context of its own: its steps do not count', async () => {
  const { points } = await openGrowth({ one: [prompt, step(20000), step(90000, { subagent: { id: 'x' } }), step(40000)], two: [prompt, step(10000), step(20000)] });
  assert.deepEqual(points(0), [[0, 50], [100, 0]]);
});

test('too few steps, or a session that still loads, leaves the others; with no line at all there is no row', async () => {
  const some = await openGrowth({ one: [prompt, step(20000), step(21000)], two: [prompt, step(20000)], three: null });
  assert.deepEqual(some.row('How it grew'), ['', 'Not enough model steps yet.', '…']);
  const none = await openGrowth({ one: [prompt, step(20000)], two: [prompt] });
  assert.equal(none.row('How it grew'), null);
});
