// The Changes view on the page (features/changes): the commits and the files not committed, the diff of the file picked
// as text (never as HTML), the turn each file comes from, and what it says when there is nothing to show. The
// dashboard's scripts are plain browser scripts, so this evaluates the ones the view reads in the page's order, with
// fetch recorded.
// Run with `node --test test/dashboard/changes-view.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = file => fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'dashboard', file), 'utf8');
const SCRIPTS = [
  'building-blocks/language/i18n.js', 'building-blocks/language/translations/en.js', 'building-blocks/language/selected-language.js',
  'building-blocks/dom.js', 'building-blocks/format.js', 'building-blocks/code-highlight.js',
  'features/changes/model.js', 'features/changes/render.js', 'features/changes/controls.js',
];
const NAMES = ['changesViewHtml', 'initChangesControls', 'forgetChanges', 'changesView', 'highlightedLines'];

const file = (name, more = {}) => ({ path: name, status: 'modified', added: 1, removed: 1, turn: { seq: 10, likely: false }, ...more });
const commit = (letter, files, more = {}) => ({ sha: letter.repeat(40), subject: `feat: ${letter}`, branch: 'main', time: '2026-12-20T10:00:00.000Z', seq: 12, files, ...more });
const changed = (files, commits = []) => ({ commits, notCommitted: { state: 'ok', branch: 'main', files, left: 0 } });
const diffOf = (...lines) => ({ cut: false, hunks: [{ header: '@@ -1,2 +1,2 @@', lines: lines.map(([kind, text], index) => ({ kind, old: kind === 'added' ? null : index + 1, new: kind === 'removed' ? null : index + 1, text })) }] });

// a page with one session of two turns (calls 10 and 12 in them); answers: what the server has, by path
function page(answers) {
  const env = { requests: [], opened: [], sizes: [], state: { view: 'changes', frozen: false, sessions: new Map([['s1', { id: 's1', name: 'One', eventCount: 1, last: 'a' }]]) } };
  const turns = [{ key: 's1:1', sessionId: 's1' }, { key: 's1:11', sessionId: 's1' }];
  const box = { addEventListener: (name, listener) => { env.listener = listener; } };
  const fetch = async url => {
    env.requests.push(url);
    const { pathname, searchParams } = new URL(url, 'http://x');
    const answer = pathname === '/api/changes' ? answers.changes : answers.diffs?.[searchParams.get('file')];
    return answer ? { ok: true, json: async () => answer } : { ok: false, status: 500, json: async () => ({ error: 'it broke' }) };
  };
  const run = new Function('env', 'fetch', 'document', 'localStorage', 'location', 'turns', 'box', `let viewNeedsDrawing = false, detailSize = 'hidden';
    const { state } = env, allTurns = turns, turnBySeq = new Map([[10, turns[0]], [12, turns[1]]]);
    const contextSessionId = () => (state.sessions.size === 1 ? 's1' : null), sessionName = session => session.name;
    const setDetailSize = size => { detailSize = size; env.sizes.push(size); }, openSessionView = id => env.opened.push(id), selectTurn = (key, seq) => env.opened.push([key, seq]);
    ${SCRIPTS.map(source).join('\n').replace("const viewBox = () => elementById('alt');", 'const viewBox = () => box;')}
    return { ${NAMES.join(', ')} };`);
  Object.assign(env, run(env, fetch, { getElementById: () => null, documentElement: {} }, { getItem: () => null }, { hostname: '127.0.0.1' }, turns, box));
  env.initChangesControls();
  // draws as the page does, until what it asks the server for has come
  env.draw = async () => { for (let i = 0; i < 3; i++) { env.changesViewHtml(); await new Promise(resolve => setTimeout(resolve, 2)); } return env.changesViewHtml(); };
  env.click = dataset => env.listener({ target: { closest: () => ({ dataset, getAttribute: () => String(dataset.expanded ?? false) }) } });
  return env;
}

test('not committed and each commit, with the files of the first one and the diff of its first file', async () => {
  const tab = page({ changes: changed([file('src/a.js'), file('new.js', { status: 'added', added: 24, removed: 0 })], [commit('b', [file('b.js')]), commit('c', [file('c.js')])]), diffs: { 'src/a.js': diffOf(['removed', 'old()'], ['added', 'now()']) } });
  const html = await tab.draw();
  assert.match(html, /Changes · 2 files not committed · 2 commits · branch main/);
  assert.match(html, /Not committed<\/b><span class="chg-when">2 files/);
  assert.match(html, /bbbbbbb<\/span><span class="chg-subject">feat: b/);
  assert.match(html, /<bdi>src\/<\/bdi><\/span><b>a\.js<\/b>/);
  assert.match(html, /chg-tag new">new<\/span><span class="chg-counts"><span class="ins">\+24<\/span> <span class="del">−0/);
  assert.ok(!html.includes('data-chg-file="b.js"'), 'a commit is closed until you open it');
  assert.match(html, /chg-line del"><span class="n">1<\/span><span class="n"><\/span><span class="m">−<\/span><code>old\(\)/);
  assert.match(html, /chg-line ins"><span class="n"><\/span><span class="n">2<\/span><span class="m">\+<\/span><code>now\(\)/);
  assert.match(html, /File 1 of 2/);
  tab.click({ chgToggle: 'b'.repeat(40) });
  assert.match(await tab.draw(), /data-chg-file="b\.js"/);
  assert.deepEqual(tab.requests, ['/api/changes?session=s1', '/api/changes/diff?session=s1&file=src%2Fa.js'], 'each is read once');
});

test('a file, a subject and a line of code never run as HTML', async () => {
  const bad = '<img src=x onerror=alert(1)>';
  const tab = page({ changes: changed([file(bad)], [commit('b', [], { subject: bad, branch: bad })]), diffs: { [bad]: diffOf(['added', bad], ['same', bad]) } });
  const html = await tab.draw();
  assert.ok(!html.includes('<img'));
  assert.ok(html.includes('&lt;img'));
});

test('the turn of a file: its number, "likely", or not known', async () => {
  const tab = page({ changes: changed([file('a.js'), file('b.js', { turn: { seq: 12, likely: true } }), file('c.js', { turn: null }), file('d.js', { turn: { seq: 99, likely: false } })]), diffs: {} });
  let html = await tab.draw();
  assert.match(html, /data-chg-turn="10"[^>]*>Turn 1 ↗<\/button><\/span>/);
  assert.equal(html.match(/turn not known/g).length, 1, 'in the list: only the file no call names');
  tab.click({ chgFile: 'b.js', chgGroup: '' });
  assert.match(await tab.draw(), /data-chg-turn="12"[^>]*>Turn 2 ↗<\/button> <span[^>]*>likely<\/span>/);
  for (const name of ['c.js', 'd.js']) { // d.js: a call the page does not hold
    tab.click({ chgFile: name, chgGroup: '' });
    html = await tab.draw();
    assert.ok(!html.includes('data-chg-turn'), name);
  }
});

test('the turn link opens the call on Route with Details; the file is still the one shown after', async () => {
  const tab = page({ changes: changed([file('a.js'), file('b.js')]), diffs: {} });
  await tab.draw();
  tab.click({ chgStep: '1' });
  assert.match(await tab.draw(), /File 2 of 2/);
  tab.click({ chgTurn: '10' });
  assert.deepEqual([tab.opened, tab.sizes], [['route', ['s1:1', 10]], ['side']]);
  assert.match(await tab.draw(), /File 2 of 2/);
});

test('the file you looked at is committed: the view stays on it, in its commit', async () => {
  const answers = { changes: changed([file('a.js'), file('b.js')]), diffs: {} };
  const tab = page(answers);
  await tab.draw();
  tab.click({ chgFile: 'b.js', chgGroup: '' });
  await tab.draw();
  answers.changes = changed([file('a.js')], [commit('c', [file('x.js'), file('b.js')])]);
  Object.assign(tab.changesView, { fetchedAt: 1 });
  const html = await tab.draw();
  assert.match(html, new RegExp(`chg-file cur" data-chg-file="b\\.js" data-chg-group="${'c'.repeat(40)}"`));
});

test('another worktree: its files not committed, with its branch; a branch shows only where it changes', async () => {
  const worktree = { folder: 'D:/repo/wt', branch: 'feat/x', files: [file('a.js')], left: 0 };
  const commits = [commit('b', [file('b.js')], { branch: 'feat/x' }), commit('c', [file('c.js')], { branch: 'feat/x' }), commit('d', [file('d.js')])];
  const tab = page({ changes: { ...changed([file('a.js')], commits), worktrees: [worktree] }, diffs: {} });
  let html = await tab.draw();
  assert.match(html, /2 files not committed/);
  const heads = html.match(/<button type="button" class="chg-head"[^]*?<\/button>/g);
  assert.deepEqual(heads.map(head => /chg-branch"[^>]*>([^<]*)/.exec(head)?.[1] ?? null), [null, 'feat/x', null, null, 'main']);
  assert.match(heads[1], /title="D:\/repo\/wt"/);
  tab.click({ chgFile: 'a.js', chgGroup: 'worktree:D:/repo/wt' });
  html = await tab.draw();
  assert.equal(tab.requests.at(-1), '/api/changes/diff?session=s1&file=a.js&worktree=D%3A%2Frepo%2Fwt');
  assert.match(html, /chg-file cur" data-chg-file="a\.js" data-chg-group="worktree:/);
});

test('a secret or binary file: its name and why, and its diff is never asked for', async () => {
  const tab = page({ changes: changed([file('.env', { secret: true, status: 'added' }), file('logo.png', { binary: true })]) });
  let html = await tab.draw();
  assert.match(html, /can hold secrets<\/span>/);
  assert.match(html, /so its content does not show/);
  tab.click({ chgStep: '1' });
  html = await tab.draw();
  assert.match(html, /This is a binary file/);
  assert.equal(tab.requests.length, 1);
});

test('nothing to show: the view says why', async () => {
  const nothing = notCommitted => page({ changes: { commits: [], notCommitted } }).draw();
  assert.match(await nothing({ state: 'ok', branch: 'main', files: [], left: 0 }), /no changes/);
  assert.match(await nothing({ state: 'noRepository' }), /this folder is no git repository/);
  assert.match(await nothing({ state: 'gone' }), /the folder is gone/);
  assert.match(await nothing({ state: 'failed', error: 'dubious ownership' }), /Could not read the changes: dubious ownership/);
  assert.match(await page({}).draw(), /Could not read the changes: it broke/);
  // the folder is gone, its commits are not
  const html = await page({ changes: { commits: [commit('b', null), commit('c', [file('c.js')])], notCommitted: { state: 'gone' } }, diffs: {} }).draw();
  assert.match(html, /the folder is gone/);
  assert.match(html, /no longer in the repository/);
  assert.match(html, /data-chg-file="c\.js"/);
});

test('it is read again when the session goes on, not while the page is frozen, and after the server started again', async () => {
  const tab = page({ changes: changed([]) });
  await tab.draw();
  const aged = () => Object.assign(tab.changesView, { fetchedAt: Date.now() - 5000 });
  aged(); await tab.draw();
  assert.equal(tab.requests.length, 1, 'nothing happened');
  tab.state.sessions.get('s1').eventCount++;
  tab.state.frozen = true; await tab.draw();
  assert.equal(tab.requests.length, 1, 'frozen');
  tab.state.frozen = false; await tab.draw();
  assert.equal(tab.requests.length, 2);
  tab.forgetChanges(); await tab.draw();
  assert.equal(tab.requests.length, 3);
});

test('a comment over more lines keeps its colour on each, and each line closes its own tags', () => {
  const { highlightedLines } = page({});
  const lines = highlightedLines(['a(); /* one', 'two <b>', 'three */ b();'], 'js');
  assert.equal(lines.length, 3);
  assert.equal(lines[1], '<span class="tk-c">two &lt;b&gt;</span>');
  for (const line of lines) assert.equal((line.match(/<span/g) || []).length, (line.match(/<\/span>/g) || []).length);
});
