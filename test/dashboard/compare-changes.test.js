// The Changes tab of Compare (features/compare/changes), over the server's answers given by the test.
// Run with `node --test test/dashboard/compare-changes.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { homeSession } = require('./home-page.js');
const { openCompare } = require('./compare-page.js');

const CHANGES = 'GET /api/changes', DIFF = 'GET /api/changes/diff';
const file = (path, added = 1, removed = 0, fields = {}) => ({ path, status: 'modified', added, removed, turn: null, ...fields });
const commit = (sha, files, fields = {}) => ({ sha, parents: [], subject: 'commit ' + sha, branch: 'main', repository: 0, time: '2026-01-01T00:00:00.000Z', seq: 1, files, ...fields });
const changes = (commits = [], files = [], fields = {}) => ({ commits, worktrees: [], notCommitted: { state: 'ok', folder: '/w', branch: 'main', repository: 0, files, others: 0, left: 0, ...fields } });
const noRepository = { commits: [], worktrees: [], notCommitted: { state: 'noRepository' } };
// a diff whose one line says where it was asked
const diff = params => ({ cut: false, hunks: [{ header: '@@ -0,0 +1 @@', lines: [{ kind: 'added', old: null, new: 1, text: `${params.session} ${params.commit ?? 'now'}` }] }] });

async function openChanges(answers, options = { tab: 'changes' }) {
  const ids = Object.keys(answers);
  const compare = await openCompare(ids.map(id => homeSession(id)), { [CHANGES]: answers, [DIFF]: Object.fromEntries(ids.map(id => [id, diff])) }, options);
  const fileRow = path => {
    const button = compare.page.box.querySelector(`[data-compare-change="${path}"]`), all = button.parentNode.childNodes, start = all.indexOf(button) + 1;
    return all.slice(start, start + ids.length).map(cell => cell.textContent.trim());
  };
  const openFile = path => compare.click(`[data-compare-change="${path}"]`);
  const code = () => compare.page.box.querySelectorAll('.cmp-gitdiff .chg-code code').map(line => line.textContent);
  return { ...compare, fileRow, openFile, code, diffsAsked: () => compare.asked.filter(each => each.startsWith(DIFF)).length, text: () => compare.page.box.textContent };
}

test('a file both changed is one row, and opens to the diff of each', async () => {
  const { fileRow, openFile, code, text } = await openChanges({ one: changes([commit('aaa', [file('src/app.js', 12, 3)])]), two: changes([commit('bbb', [file('src/app.js', 4, 0, { status: 'added' })])]) });
  assert.deepEqual(fileRow('src/app.js'), ['+12 −3', 'new+4 −0']);
  assert.match(text(), /In every session · 1/);
  await openFile('src/app.js');
  assert.deepEqual(code(), ['one aaa', 'two bbb']);
  await openFile('src/app.js');
  assert.deepEqual(code(), []);
});

test('a file only one changed is empty for the other, and only its diff shows', async () => {
  const { page, fileRow, openFile, text } = await openChanges({ one: changes(), two: changes([commit('bbb', [file('src/new.js')])]) });
  assert.deepEqual(fileRow('src/new.js'), ['–', '+1 −0']);
  assert.match(text(), /Only in B · 1/);
  await openFile('src/new.js');
  assert.equal(page.box.querySelectorAll('.cmp-diffcol').length, 1);
});

test('the totals add up the commits and the files not committed, with no verdict', async () => {
  const { page, row } = await openChanges({
    one: changes([commit('a2', [file('x.js', 2, 1)]), commit('a1', [file('x.js', 5, 0), file('y.js', 1, 1)])], [file('z.js', 3, 0)], { others: 2 }),
    two: changes([commit('b1', [file('x.js', 20, 0)])]),
  });
  assert.deepEqual(row('Commits'), ['2', '1−1']);
  assert.deepEqual(row('Files changed'), ['3', '1−2']);
  assert.deepEqual(row('Lines added'), ['11', '20+9']);
  assert.deepEqual(row('Lines removed'), ['2', '0−2']);
  assert.deepEqual(row('Not committed'), ['1 · 2 files not from this session', '0−1']);
  assert.equal(page.box.querySelector('.better, .worse, .best'), null);
});

test('a file in more commits has a diff for each: the newest is open, another is read once opened', async () => {
  const { page, fileRow, openFile, click, code, diffsAsked } = await openChanges({ one: changes([commit('a2', [file('x.js', 2, 1)]), commit('a1', [file('x.js', 5, 0, { status: 'added' })])]), two: changes() });
  assert.deepEqual(fileRow('x.js')[0], 'new+7 −12 commits');
  await openFile('x.js');
  assert.deepEqual(code(), ['one a2']);
  assert.equal(diffsAsked(), 1);
  await click(`[data-compare-diff="${page.box.querySelectorAll('.cmp-diffhead')[1].getAttribute('data-compare-diff')}"]`);
  assert.deepEqual(code(), ['one a2', 'one a1']);
});

test('a session with no repository says so, and the other shows its changes', async () => {
  const { row, fileRow } = await openChanges({ one: changes([commit('a1', [file('x.js')])]), two: noRepository });
  assert.deepEqual(row('Commits'), ['1', 'this folder is no git repository']);
  assert.deepEqual(row('Files changed'), ['1', 'n/a']);
  assert.deepEqual(fileRow('x.js'), ['+1 −0', 'n/a']);
});

test('a session that could not be read leaves the other, and Retry reads it', async () => {
  const answers = { one: changes([commit('a1', [file('x.js')])]), two: new Error('git is busy') };
  const { row, click, fileRow, text } = await openChanges(answers);
  assert.match(row('Commits')[1], /git is busy/);
  assert.doesNotMatch(text(), /Only in A/, 'not known before B is read');
  answers.two = changes([commit('b1', [file('x.js', 9)])]);
  await click('[data-focus-key="read:changes:two"]');
  assert.deepEqual(fileRow('x.js'), ['+1 −0', '+9 −0']);
});

test('a file that can hold secrets shows no content, and its diff is not asked for', async () => {
  const { page, openFile, diffsAsked } = await openChanges({ one: changes([commit('a1', [file('.env', null, null, { secret: true })])]), two: changes() });
  await openFile('.env');
  assert.match(page.box.querySelector('.cmp-gitdiff').textContent, /its content does not show/);
  assert.equal(diffsAsked(), 0);
});

test('with three sessions a switch picks the two whose diffs show in a narrow window', async () => {
  const changed = sha => changes([commit(sha, [file('x.js')])]);
  const { page, openFile, click } = await openChanges({ one: changed('a'), two: changed('b'), three: changed('c') });
  const spare = () => page.box.querySelectorAll('.cmp-diffcol').map(column => /spare/.test(column.getAttribute('class')));
  await openFile('x.js');
  assert.deepEqual(spare(), [false, false, true]);
  await click('[data-compare-pair="one three"]');
  assert.deepEqual(spare(), [false, true, false]);
});

test('git is read only while the tab is open', async () => {
  const { page, asked, settle } = await openChanges({ one: changes(), two: changes() }, { tab: 'summary' });
  assert.deepEqual(asked.filter(each => each.startsWith(CHANGES)), []);
  page.run("setCompareTab('changes')");
  await settle();
  assert.deepEqual(asked.filter(each => each.startsWith(CHANGES)), [`${CHANGES} one`, `${CHANGES} two`]);
});

test('a file not committed is read again after Refresh; a commit is not', async () => {
  const { page, openFile, click, diffsAsked } = await openChanges({ one: () => changes([], [file('x.js')]), two: () => changes([commit('b', [file('x.js')])]) });
  await openFile('x.js');
  assert.equal(diffsAsked(), 2);
  page.run("for (const id of ['one', 'two']) state.sessions.get(id).last = '2099-01-01T00:00:00.000Z';");
  page.draw();
  await click('[data-focus-key="read:changes:one"]');
  await click('[data-focus-key="read:changes:two"]');
  assert.equal(diffsAsked(), 3);
});
