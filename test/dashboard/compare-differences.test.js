// The Differences tile of Compare (features/compare/differences): which changes from A make a line, and in what order.
// Run with `node --test test/dashboard/compare-differences.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { homeSession } = require('./home-page.js');
const { openCompare } = require('./compare-page.js');

const CONTEXT = 'GET /api/context', PROGRAMS = 'GET /api/sessions/<id>/processes', LEFT = 'GET /api/sessions/<id>/left-behind';
// 1 character per token; mcp: the tokens of the MCP tools
const context = mcp => ({ agent: 'claude', window: 200000, measured: { cpt: 1 }, items: [{ kind: 'step', ctx: 50000 }], subagents: {}, system: '', tools: [{ name: 'mcp__a__b', description: 'x'.repeat(mcp - 11), schema: {} }], instructions: [], skills: [], agents: [], mcp: [], deferred: null });
const left = (untracked = 0) => ({ scratchpad: null, worktrees: [], untracked: { count: untracked, files: [] } });
const session = (id, fields = {}) => homeSession(id, { toolCalls: 40, scratchpad: '/tmp/' + id, ...fields });

// each: { fields of the session, mcp, untracked, programs }
async function openDifferences(each, prompts = each.map(() => 'same')) {
  const ids = each.map((_, index) => 'abc'[index]);
  const answersOf = make => Object.fromEntries(ids.map((id, index) => [id, make(each[index])]));
  const compare = await openCompare(ids.map((id, index) => session(id, each[index].fields)), {
    [CONTEXT]: answersOf(({ mcp = 2000 }) => context(mcp)), [LEFT]: answersOf(({ untracked }) => left(untracked)),
    [PROGRAMS]: answersOf(({ programs = 0 }) => ({ state: 'stopped', count: programs, programs: [] })),
  });
  compare.measure(prompts);
  await compare.settle();
  const lines = () => compare.page.box.querySelectorAll('.cmp-diff').map(line => line.childNodes.map(part => part.textContent).join(' '));
  const tile = () => compare.page.box.querySelectorAll('.cmp-tile').map(one => one.textContent).find(text => text.startsWith('Differences')) ?? null;
  return { ...compare, lines, tile };
}

test('a line says the session, the value and its change; a click goes to its row', async () => {
  const { page, lines, click } = await openDifferences([{}, { mcp: 18000 }]);
  assert.deepEqual(lines(), ['B Context: MCP tools 18k +16k']);
  await click('.cmp-diff');
  assert.equal(page.document.activeElement.getAttribute('data-focus-key'), 'row:context-mcpt');
  assert.equal(page.document.activeElement.textContent, 'MCP tools');
});

test('the largest changes come first, at most five of them, over all sessions', async () => {
  const { lines } = await openDifferences([{}, { mcp: 18000, untracked: 1, fields: { toolCalls: 400, filesEdited: 9 } }, { mcp: 90000, untracked: 40, programs: 2, fields: { toolCalls: 60 } }]);
  assert.equal(lines().length, 5);
  assert.deepEqual(lines().slice(0, 3), ['C Untracked files 40 +40', 'C Context: MCP tools 90k +88k', 'B Tool calls 400 ×10']);
});

test('small changes make no line, and the tile says that there is no large one', async () => {
  const { lines, tile } = await openDifferences([{}, { mcp: 2300, fields: { toolCalls: 44 } }]);
  assert.deepEqual(lines(), []);
  assert.match(tile(), /No large difference/);
});

test('model steps and lines removed make a line too', async () => {
  const { page, lines, settle } = await openDifferences([{ fields: { modelSteps: 10 } }, { fields: { modelSteps: 900 } }]);
  assert.deepEqual(lines(), ['B Model steps 900 ×90']);
  page.run("compareData.get('b').measure.linesRemoved = 5000;");
  await settle();
  assert.ok(lines().some(line => line.startsWith('B Lines removed 5000')), lines().join('\n'));
});

test('green and red only for the same task', async () => {
  const classes = async prompts => (await openDifferences([{}, { programs: 1 }], prompts)).page.box.querySelector('.cmp-diff .cmp-d').getAttribute('class').trim();
  assert.equal(await classes(['same', 'same']), 'cmp-d worse');
  assert.equal(await classes(['same', 'another']), 'cmp-d');
});

test('a run that ended in another way comes first; one still being read holds the lines back', async () => {
  const { page, lines, tile, settle } = await openDifferences([{}, { mcp: 18000 }]);
  page.run("compareData.get('a').measure.turns[0].done = true; compareData.get('b').measure.turns[0].failed = true;");
  await settle();
  assert.deepEqual(lines(), ['B Outcome failed A: completed', 'B Context: MCP tools 18k +16k']);
  page.run("compareSources.left.set('b', { data: null, error: null, loading: true, last: null })");
  await settle();
  assert.match(tile(), /loading/);
});

test('one session alone has no differences', async () => {
  const { tile } = await openDifferences([{}]);
  assert.equal(tile(), null);
});
