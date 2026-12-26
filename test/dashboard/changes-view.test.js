// The Changes view on the page (features/changes): the commits and the files not committed, the diff of the file picked
// as text (never as HTML), the turn each file comes from, and what it says when there is nothing to show. The
// dashboard's scripts are plain browser scripts, so this evaluates the ones the view reads in the page's order, with
// fetch recorded.
// Run with `node --test test/dashboard/changes-view.test.js`.
'use strict';
const vm = require('vm');
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = file => fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'dashboard', file), 'utf8');
const SCRIPTS = [
  'building-blocks/language/i18n.js', 'building-blocks/language/translations/en.js', 'building-blocks/language/selected-language.js',
  'building-blocks/dom.js', 'building-blocks/json-guards.js', 'building-blocks/format.js', 'building-blocks/server-answers.js', 'building-blocks/code-highlight.js',
  'features/changes/model.js', 'features/changes/graph.js', 'features/changes/render.js', 'features/changes/controls.js', 'features/linked/model.js',
];
const NAMES = ['changesViewHtml', 'initChangesControls', 'forgetChanges', 'changesView', 'highlightedLines', 'changesGroups', 'changesGraph', 'graphRowHtml', 'restoreChangesScroll'];

const file = (name, more = {}) => ({ path: name, status: 'modified', added: 1, removed: 1, turn: { seq: 10, likely: false }, ...more });
const commit = (letter, files, more = {}) => ({ sha: letter.repeat(40), subject: `feat: ${letter}`, branch: 'main', time: '2026-12-20T10:00:00.000Z', seq: 12, files, ...more });
const changed = (files, commits = []) => ({ commits, notCommitted: { state: 'ok', branch: 'main', files, left: 0 } });
const diffOf = (...lines) => ({ cut: false, hunks: [{ header: '@@ -1,2 +1,2 @@', lines: lines.map(([kind, text], index) => ({ kind, old: kind === 'added' ? null : index + 1, new: kind === 'removed' ? null : index + 1, text })) }] });

class FakeElement {}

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
  const run = vm.compileFunction(`let viewNeedsDrawing = false, detailSize = 'hidden';
    const { state } = env, allTurns = turns, turnBySeq = new Map([[10, turns[0]], [12, turns[1]]]);
    const contextSessionId = () => (state.sessions.size === 1 ? 's1' : null), sessionName = session => session.name;
    const setDetailSize = size => { detailSize = size; env.sizes.push(size); }, openSessionView = id => env.opened.push(id), selectTurn = (key, seq) => env.opened.push([key, seq]);
    ${SCRIPTS.map(source).join('\n').replace("const viewBox = () => elementById('alt');", 'const viewBox = () => box;')}
    return { ${NAMES.join(', ')} };`, ['env', 'fetch', 'document', 'localStorage', 'location', 'turns', 'box', 'Element']);
  Object.assign(env, run(env, fetch, { getElementById: () => null, documentElement: {} }, { getItem: () => null }, { hostname: '127.0.0.1' }, turns, box, FakeElement));
  env.initChangesControls();
  // draws as the page does, until what it asks the server for has come
  env.draw = async () => { for (let i = 0; i < 3; i++) { env.changesViewHtml(); await new Promise(resolve => setTimeout(resolve, 2)); } return env.changesViewHtml(); };
  env.click = dataset => env.listener({ target: Object.assign(new FakeElement(), { closest: () => ({ dataset, getAttribute: () => String(dataset.expanded ?? false) }) }) });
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
  assert.match(html, /data-chg-turn="10"[^>]*>Turn 1 ↗<\/a><\/span>/);
  // a link too, for a new tab: Route, at the call (its address is made when the link is used: features/linked)
  assert.match(html, /<a data-chg-turn="10" href="[^"]*\?layout=route#session=s1" data-address-turn="s1:1" data-address-view="route" data-address-seq="10"/);
  assert.equal(html.match(/turn not known/g).length, 1, 'in the list: only the file no call names');
  tab.click({ chgFile: 'b.js', chgGroup: '' });
  assert.match(await tab.draw(), /data-chg-turn="12"[^>]*>Turn 2 ↗<\/a> <span[^>]*>likely<\/span>/);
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

test('the branch of the files not committed is named at its newest commit too', async () => {
  const commits = [commit('b', [file('b.js')], { branch: 'feat/two' }), commit('c', [file('c.js')], { branch: 'feat/two' }), commit('d', [file('d.js')], { branch: 'feat/one' }), commit('e', [file('e.js')], { branch: 'feat/one' })];
  const html = await page({ changes: { ...changed([], commits), notCommitted: { state: 'ok', branch: 'feat/two', files: [], left: 0 } }, diffs: {} }).draw();
  const heads = html.match(/<button type="button" class="chg-head"[^]*?<\/button>/g);
  assert.deepEqual(heads.map(head => /chg-branch"[^>]*>([^<]*)/.exec(head)?.[1] ?? null), [null, 'feat/two', null, 'feat/one', null]);
});

test('another worktree: its files not committed, with its branch; a branch is named at its newest commit', async () => {
  const worktree = { folder: 'D:/repo/wt', branch: 'feat/x', files: [file('a.js')], left: 0 };
  const commits = [commit('b', [file('b.js')], { branch: 'feat/x' }), commit('c', [file('c.js')], { branch: 'feat/x' }), commit('d', [file('d.js')]), commit('e', [file('e.js')], { branch: 'feat/x' })];
  const tab = page({ changes: { ...changed([file('a.js')], commits), worktrees: [worktree] }, diffs: {} });
  let html = await tab.draw();
  assert.match(html, /2 files not committed/);
  const heads = html.match(/<button type="button" class="chg-head"[^]*?<\/button>/g);
  assert.deepEqual(heads.map(head => /chg-branch"[^>]*>([^<]*)/.exec(head)?.[1] ?? null), [null, 'feat/x', null, null, 'main', null]);
  assert.match(heads[1], /title="D:\/repo\/wt"/);
  tab.click({ chgFile: 'a.js', chgGroup: 'worktree:D:/repo/wt' });
  html = await tab.draw();
  assert.equal(tab.requests.at(-1), '/api/changes/diff?session=s1&file=a.js&worktree=D%3A%2Frepo%2Fwt');
  assert.match(html, /chg-file cur" data-chg-file="a\.js" data-chg-group="worktree:/);
});

// the graph of commits given as 'sha branch parent,parent', newest first: for each row its lane, and its lines as
// '<part> <from>><to>', with ~ for a dashed one
function graphOf(commits, { head = null, branch = 'main' } = {}) {
  const tab = page({});
  const data = { commits: commits.map(text => { const [sha, name, parents] = text.split(' '); return commit(sha, [], { sha, branch: name, parents: parents ? parents.split(',') : [] }); }), notCommitted: { state: 'ok', branch, head, files: [], left: 0 } };
  const { rows, laneCount } = tab.changesGraph(tab.changesGroups(data));
  return { laneCount, colors: rows.map(row => row.color), rows: rows.map(row => [row.lane, ...row.lines.map(({ part, from, to, dashed }) => `${part} ${from}>${to}${dashed ? '~' : ''}`)].join(' ')) };
}

test('graph: one branch is one line, from the folder\'s commit down; dashed past commits that are not the session\'s', () => {
  const { laneCount, rows } = graphOf(['c main b', 'b main x', 'a main'], { head: 'c' });
  assert.equal(laneCount, 1);
  assert.deepEqual(rows, ['0 out 0>0', '0 in 0>0 out 0>0', '0 in 0>0 out 0>0~', '0 in 0>0~']);
  assert.deepEqual(graphOf(['b feat a', 'a feat'], { head: 'zz' }).rows, ['0', '0 out 0>0', '0 in 0>0'], 'the folder is at a commit of someone else');
});

test('graph: two branches from one commit, a branch on top of another, and a merge', () => {
  const fork = graphOf(['d two a', 'c one b', 'b one a', 'a main'], { head: 'zz', branch: 'other' });
  assert.equal(fork.laneCount, 2);
  assert.deepEqual(fork.rows, ['0', '0 out 0>0', '1 pass 0>0 out 1>1', '1 pass 0>0 in 1>1 out 1>1', '0 in 0>0 in 1>0']);
  assert.equal(fork.colors[2], fork.colors[3]);
  assert.equal(new Set(fork.colors).size, 4, 'each branch has its colour');

  assert.deepEqual(graphOf(['b two a', 'a one'], { head: 'b', branch: 'two' }).rows, ['0 out 0>0', '0 in 0>0 out 0>0', '0 in 0>0'], 'stacked: one line');

  const merge = graphOf(['m main b,c', 'c side a', 'b main a', 'a main'], { head: 'm' });
  assert.deepEqual(merge.rows, ['0 out 0>0', '0 in 0>0 out 0>0 out 0>1', '1 pass 0>0 in 1>1 out 1>1', '0 in 0>0 pass 1>1 out 0>0', '0 in 0>0 in 1>0']);
});

test('graph: the same branch name in two repositories is two branches; no repository, no dot', () => {
  const tab = page({});
  const commits = [commit('b', [], { repository: 1 }), commit('a', [], { repository: 0 })];
  const { rows } = tab.changesGraph(tab.changesGroups({ commits, notCommitted: { state: 'gone' } }));
  assert.deepEqual(rows.map(row => row.lines.length), [0, 0, 0]);
  assert.notEqual(rows[1].color, rows[2].color);
  assert.ok(!tab.graphRowHtml(rows[0], 1, '').includes('<circle'));
});

test('a file picked in another commit: the first one stays open, and its diff stays until the next one is read', async () => {
  const tab = page({ changes: changed([file('a.js')], [commit('b', [file('b.js')])]), diffs: { 'a.js': diffOf(['added', 'one()']), 'b.js': diffOf(['added', 'two()']) } });
  assert.match(await tab.draw(), /one\(\)/);
  tab.click({ chgToggle: 'b'.repeat(40) });
  tab.click({ chgFile: 'b.js', chgGroup: 'b'.repeat(40) });
  const reading = tab.changesViewHtml();
  assert.match(reading, /chg-file cur" data-chg-file="b\.js"/);
  assert.match(reading, /chg-diff busy".*one\(\)/s);
  const read = await tab.draw();
  assert.match(read, /two\(\)/);
  assert.ok(!/one\(\)|busy/.test(read));
  assert.match(read, /data-chg-file="a\.js"/, 'the group it was in is still open');
});

test('‹ and › scroll the list only when the file is out of sight, and a click on a file never does', async () => {
  const tab = page({ changes: changed([file('a.js'), file('b.js')]), diffs: { 'a.js': diffOf(['added', 'one()']) } });
  await tab.draw();
  const scrolled = (click, top, bottom) => {
    const list = { scrollTop: 0, getBoundingClientRect: () => ({ top: 100, bottom: 400, height: 300 }), querySelector: () => ({ getBoundingClientRect: () => ({ top, bottom }) }), dataset: {} };
    tab.click(click);
    const around = { scrollTop: 0 };
    tab.restoreChangesScroll({ querySelector: name => ({ '.chg-list': list, '.chg': around })[name] ?? null }, { sessionId: 's1', list: 900, page: 70 });
    assert.equal(around.scrollTop, 70, 'the page, in a narrow window');
    return list.scrollTop;
  };
  assert.equal(scrolled({ chgStep: '1' }, 120, 146), 900, 'in sight: it stays where it was');
  assert.equal(scrolled({ chgStep: '-1' }, 500, 526), 900 + 400 - 100, 'below');
  assert.equal(scrolled({ chgStep: '1' }, 40, 66), 900 - 60 - 100, 'above');
  assert.equal(scrolled({ chgFile: 'a.js', chgGroup: '' }, 380, 406), 900, 'a click on a row that is cut at the edge');
});

test('the list collapses to the left and expands again; the graph, the commits and the files are still in it', async () => {
  const tab = page({ changes: changed([file('a.js'), file('b.js')], [commit('b', [])]), diffs: { 'a.js': diffOf(['added', 'one()']), 'b.js': diffOf(['added', 'two()']) } });
  const open = await tab.draw();
  assert.match(open, /class="chg-cols" .*chg-list-toggle" data-chg-list aria-expanded="true"/s);
  tab.click({ chgList: '' });
  const shut = await tab.draw();
  assert.match(shut, /class="chg-cols list-shut" .*chg-list-toggle" data-chg-list aria-expanded="false"/s);
  for (const html of [open, shut]) assert.match(html, /chg-graph.*feat: b.*one\(\)/s);
  tab.click({ chgFile: 'b.js', chgGroup: '' });
  assert.match(await tab.draw(), /list-shut.*two\(\)/s, 'a file picked with the list collapsed');
  tab.click({ chgFile: 'a.js', chgGroup: '' });
  tab.click({ chgList: '' });
  assert.equal(await tab.draw(), open);
});

test('with no diff to show, the list stays open', async () => {
  const tab = page({ changes: changed([], [commit('b', [])]) });
  tab.click({ chgList: '' });
  const html = await tab.draw();
  assert.match(html, /chg-group/);
  assert.ok(!html.includes('data-chg-list') && !html.includes('list-shut'));
});

test('graph: 200 branches stay in the width there is, and it draws fast', () => {
  const tab = page({}), started = Date.now();
  const commits = Array.from({ length: 200 }, (_, index) => commit('x', [], { sha: `s${index}`, branch: `b${index}`, parents: index < 199 ? ['s199'] : [] }));
  const { rows, laneCount } = tab.changesGraph(tab.changesGroups({ commits, notCommitted: { state: 'gone' } }));
  const html = rows.map(row => tab.graphRowHtml(row, laneCount, 'a "b" <i>')).join('');
  assert.ok(Date.now() - started < 1000);
  assert.ok(Number(/width="(\d+)"/.exec(html)[1]) <= 110, /width="(\d+)"/.exec(html)[1]);
  assert.ok(!html.includes('<i>'));
});

test('a secret file: its name and why, and its diff is never asked for', async () => {
  const tab = page({ changes: changed([file('.env', { secret: true, status: 'added' })]) });
  const html = await tab.draw();
  assert.match(html, /can hold secrets<\/span>/);
  assert.match(html, /so its content does not show/);
  assert.equal(tab.requests.length, 1);
});

test('a binary file: an image before and after, or the size and why there is no preview', async () => {
  const image = 'data:image/png;base64,AAAA', binary = (before, after) => ({ note: 'binary', before, after });
  const names = ['logo.png', 'new.png', 'a.zip', 'big.png', 'lost.png'];
  const tab = page({ changes: changed(names.map(name => file(name, { binary: true }))), diffs: {
    'logo.png': binary({ size: 2048, image }, { size: 512, image }), 'new.png': binary(null, { size: 9, image }), 'a.zip': binary({ size: 1 }, { size: 2 }),
    'big.png': binary(null, { size: 6 * 1024 ** 2, tooLarge: true }), 'lost.png': binary({ unreadable: true }, null),
  } });
  const shows = async (name, ...expected) => { tab.click({ chgFile: name, chgGroup: '' }); const html = await tab.draw(); for (const each of expected) assert.match(html, each, name); return html; };
  const html = await shows('logo.png', /<b>Before<\/b> <span class="muted">2\.0 KB/, /<b>After<\/b> <span class="muted">512 B/);
  assert.equal(html.match(/<img src="data:image\/png;base64,AAAA"/g).length, 2);
  assert.ok(!(await shows('new.png', /<img /)).includes('<b>Before</b>'));
  assert.ok(!(await shows('a.zip', /No preview for this kind of file/)).includes('<img'));
  await shows('big.png', /6\.0 MB/, /Too large to preview/);
  await shows('lost.png', /Could not read this file/);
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

test('files of other sessions: only their number, in the group, and when there is nothing else', async () => {
  const some = changed([file('a.js')]); some.notCommitted.others = 2;
  assert.match(await page({ changes: some, diffs: {} }).draw(), /2 files not from this session/);
  const none = changed([], [commit('b', [])]); none.notCommitted.others = 1;
  assert.match(await page({ changes: none }).draw(), /no changes · 1 file not from this session/);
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

test('a binary file not committed is read again only when its stamp is new, a text file with each list', async () => {
  const image = file('logo.png', { binary: true, stamp: 'one' });
  const tab = page({ changes: changed([image, file('a.js')]), diffs: { 'logo.png': { note: 'binary', before: null, after: { size: 9, image: 'data:image/png;base64,AAAA' } }, 'a.js': diffOf(['added', 'one()']) } });
  const diffsOf = name => tab.requests.filter(url => url.startsWith('/api/changes/diff') && url.includes(`file=${name}`)).length;
  const listAgain = async () => { Object.assign(tab.changesView, { fetchedAt: Date.now() - 5000 }); tab.state.sessions.get('s1').eventCount++; await tab.draw(); };
  await tab.draw();
  assert.equal(diffsOf('logo.png'), 1);
  await listAgain();
  assert.equal(diffsOf('logo.png'), 1, 'the same stamp');
  image.stamp = 'two';
  await listAgain();
  assert.equal(diffsOf('logo.png'), 2, 'a new stamp');
  tab.click({ chgFile: 'a.js', chgGroup: '' }); await tab.draw();
  const textReads = diffsOf('a.js');
  await listAgain();
  assert.ok(diffsOf('a.js') > textReads, 'a text file: with each list');
});

test('a comment over more lines keeps its colour on each, and each line closes its own tags', () => {
  const { highlightedLines } = page({});
  const lines = highlightedLines(['a(); /* one', 'two <b>', 'three */ b();'], 'js');
  assert.equal(lines.length, 3);
  assert.equal(lines[1], '<span class="tk-c">two &lt;b&gt;</span>');
  for (const line of lines) assert.equal((line.match(/<span/g) || []).length, (line.match(/<\/span>/g) || []).length);
});
