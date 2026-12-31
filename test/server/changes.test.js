// What a session changed (server/lib/features/changes), in real repositories: the files of its commits and the files not
// committed, the call each file comes from for every agent, one file's diff, and what is never shown or run.
// Run with `node --test test/server/changes.test.js`.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { ingest, sessions } = require('../../server/lib/features/sessions/sessions');
const { sessionChanges, fileDiff } = require('../../server/lib/features/changes/changes-service');
const { hunksOfPatch, MAX_DIFF_LINES, MAX_PREVIEW_BYTES } = require('../../server/lib/features/changes/changes-repository');
const { imageTypeOf } = require('../../server/lib/features/changes/image-type');
const { pathWordsOf, foldersGoneTo } = require('../../server/lib/features/changes/shell-paths');
const { editedFilesOf } = require('../../server/lib/agents/registry');

const folders = [];
let count = 0;
let isRealClock = false; // for what the system's own file times decide
const timeNow = () => (isRealClock ? new Date() : new Date(Date.UTC(2026, 11, 20, 10, 0, count))).toISOString(); // the tests' clock: each event is a second

// a repository with one commit, and a session in it that has the calls and commits a test gives it, a second apart
function newSession(agent = 'claude', { files = { 'app.js': 'one\ntwo\n' }, parents, repo = null } = {}) {
  const id = `C-${agent}-${++count}`;
  let folder = repo;
  if (!folder) {
    folder = fs.mkdtempSync(path.join(os.tmpdir(), 'so-changes-'));
    folders.push(folder);
  }
  const git = (...args) => execFileSync('git', args, { cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GIT_AUTHOR_DATE: timeNow(), GIT_COMMITTER_DATE: timeNow() } }).trim();
  const write = (name, text) => { fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true }); fs.writeFileSync(path.join(folder, name), text); };
  if (!repo) {
    git('init', '-q', '-b', 'main');
    for (const [name, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git('config', name, value);
    for (const [name, text] of Object.entries(files)) write(name, text);
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', 'start');
  }
  const send = (event, data = {}) => {
    count++;
    const ts = timeNow();
    return ingest({ ts, event, session_id: id, agent, data, ...(event === 'SessionStart' && parents && { parents }) }).events.at(-1);
  };
  send('SessionStart', { cwd: folder });
  if (!repo) send('PreToolUse', { tool_name: agent === 'claude' || agent === 'codex' ? 'Bash' : 'bash', tool_use_id: `work_${count}`, tool_input: { command: 'node build' } }); // it worked here
  const self = {
    id, folder, git, write, send,
    prompt: () => send('UserPromptSubmit', { prompt: 'go' }),
    call(tool, input, { data = {}, result = 'PostToolUse' } = {}) {
      const useId = `call_${++count}`;
      const { seq } = send('PreToolUse', { tool_name: tool, tool_use_id: useId, tool_input: input, ...data });
      send(result, { tool_name: tool, tool_use_id: useId, tool_input: input, ...data });
      return Object.assign(Object(seq), { useId });
    },
    // commits everything with the agent's shell tool, as features/git finds it
    commit(message = 'change', tool = 'Bash', args = []) {
      const seq = Number(self.call(tool, { command: `git add -A && git commit -m "${message}"` }));
      git('add', '-A');
      git('commit', '-q', '-m', message, ...args);
      const sha = git('rev-parse', 'HEAD');
      const session = sessions.get(id);
      (session.git ||= { commits: [], prs: [] }).commits.push({ sha, subject: message, branch: 'main', time: session.events.find(event => event.seq === seq).ts, folder, seq });
      return { sha, seq };
    },
    changes: () => sessionChanges(sessions.get(id)),
    diff: (sha, file, folder) => fileDiff(sessions.get(id), sha, file, folder),
  };
  return self;
}
const fileOf = (files, name) => files.find(file => file.path === name);
const turnIn = async (session, sha, name) => fileOf((await session.changes()).commits.find(commit => commit.sha === sha).files, name).turn;
const sure = call => ({ seq: Number(call), likely: false });
const likely = call => ({ seq: Number(call), likely: true });

before(() => { process.env.GIT_CONFIG_GLOBAL = path.join(os.tmpdir(), 'so-no-git-config'); }); // not the settings of who runs the test
after(() => { for (const folder of folders) fs.rmSync(folder, { recursive: true, force: true, maxRetries: 3 }); });

test('an edit that someone else committed is not the turn of a later change to the file', async () => {
  const session = newSession();
  session.write('app.js', 'edited\n');
  const edit = session.call('Edit', { file_path: path.join(session.folder, 'app.js') });
  assert.deepEqual(fileOf((await session.changes()).notCommitted.files, 'app.js').turn, sure(edit));
  count++;
  session.git('commit', '-q', '-a', '-m', 'by hand'); // no call of the session
  session.write('app.js', 'changed by hand\n');
  assert.equal(fileOf((await session.changes()).notCommitted.files, 'app.js').turn, null);
  count++;
  const later = session.call('Edit', { file_path: path.join(session.folder, 'app.js') });
  assert.deepEqual(fileOf((await session.changes()).notCommitted.files, 'app.js').turn, sure(later));
});

// ---- the files of commits

test('a commit: its files with their added and removed lines, and the whole diff of one', async () => {
  const session = newSession('claude', { files: { 'app.js': 'one\ntwo\nthree\n', 'old name.js': 'a\nb\nc\nd\ne\n', 'gone.js': 'x\n' } });
  session.write('app.js', 'one\n2\nthree\nfour\n');
  session.write('src/new é.js', 'n\n');
  fs.rmSync(path.join(session.folder, 'gone.js'));
  fs.renameSync(path.join(session.folder, 'old name.js'), path.join(session.folder, 'new name.js'));
  const { sha } = session.commit('feat: x');
  const { commits: [commit], notCommitted } = await session.changes();
  assert.deepEqual([commit.sha, commit.subject, commit.branch], [sha, 'feat: x', 'main']);
  const shown = Object.fromEntries(commit.files.map(file => [file.path, [file.status, file.added, file.removed, file.oldPath]]));
  assert.deepEqual(shown, {
    'app.js': ['modified', 2, 1, undefined], 'src/new é.js': ['added', 1, 0, undefined], 'gone.js': ['deleted', 0, 1, undefined], 'new name.js': ['renamed', 0, 0, 'old name.js'],
  });
  assert.deepEqual([notCommitted.state, notCommitted.files, notCommitted.branch], ['ok', [], 'main']);

  const { hunks, cut } = await session.diff(sha, 'app.js');
  assert.equal(cut, false);
  assert.deepEqual(hunks[0].lines.map(line => [line.kind, line.old, line.new, line.text]), [
    ['same', 1, 1, 'one'], ['removed', 2, null, 'two'], ['added', null, 2, '2'], ['same', 3, 3, 'three'], ['added', null, 4, 'four'],
  ]);
  assert.equal((await session.diff(sha, 'src/new é.js')).hunks[0].lines[0].text, 'n');
  assert.deepEqual((await session.diff(sha, 'new name.js')).hunks, []); // only its name changed
});

test('a merge commit shows what it brought to its first parent', async () => {
  const session = newSession();
  session.git('switch', '-q', '-c', 'side');
  session.write('side.js', 's\n');
  session.git('add', '-A');
  session.git('commit', '-q', '-m', 'side');
  session.git('switch', '-q', 'main');
  session.git('merge', '-q', '--no-ff', '--no-edit', 'side');
  const sha = session.git('rev-parse', 'HEAD'), seq = Number(session.call('Bash', { command: 'git merge side' }));
  sessions.get(session.id).git = { commits: [{ sha, subject: 'merge', branch: 'main', time: '2026-12-20T10:00:00.000Z', folder: session.folder, seq }], prs: [] };
  assert.deepEqual((await session.changes()).commits[0].files.map(file => file.path), ['side.js']);
  assert.equal((await session.diff(sha, 'side.js')).hunks[0].lines.length, 1);
});

test('a commit git no longer has: it is listed without files; the others keep theirs', async () => {
  const session = newSession();
  session.write('app.js', 'x\n');
  const { sha } = session.commit();
  sessions.get(session.id).git.commits.push({ sha: 'ab'.repeat(20), subject: 'lost', branch: null, time: '2026-12-20T11:00:00.000Z', folder: session.folder, seq: 1 });
  const { commits } = await session.changes();
  assert.deepEqual(commits.map(commit => [commit.subject, commit.files?.length ?? null]), [['lost', null], ['change', 1]]);
  assert.equal(commits[1].sha, sha);
  assert.equal(await session.diff('ab'.repeat(20), 'app.js'), null);
});

test('a commit made in a worktree that was removed: read in the session\'s repository, its turn still known', async () => {
  const session = newSession();
  const worktree = path.join(session.folder, 'wt');
  session.git('worktree', 'add', '-q', '-b', 'feat', worktree);
  const edit = session.call('Edit', { file_path: path.join(worktree, 'app.js'), old_string: 'one', new_string: '1' }, { data: { cwd: worktree } });
  fs.writeFileSync(path.join(worktree, 'app.js'), '1\ntwo\n');
  const seq = Number(session.call('Bash', { command: 'git commit -am x' }, { data: { cwd: worktree } }));
  execFileSync('git', ['commit', '-q', '-am', 'x'], { cwd: worktree });
  const sha = session.git('rev-parse', 'feat');
  sessions.get(session.id).git = { commits: [{ sha, subject: 'x', branch: 'feat', time: '2026-12-20T10:59:00.000Z', folder: worktree, seq }], prs: [] };
  sessions.get(session.id).cwd = session.folder;
  session.git('worktree', 'remove', '--force', worktree);
  assert.deepEqual(await turnIn(session, sha, 'app.js'), sure(edit));
});

test('files not committed in another worktree the session worked in, each from the calls of its own worktree', async () => {
  const session = newSession('claude', { files: { 'app.js': 'one\n', 'b.js': 'one\n' } });
  const at = name => path.join(session.folder, '.claude', 'worktrees', name); // in a folder of the main one, as Claude Code makes them
  session.write('.gitignore', '.claude/\n');
  for (const name of ['edited', 'shell', 'not-used', 'clean']) session.git('worktree', 'add', '-q', '-b', name, at(name));
  const write = (worktree, name, text) => fs.writeFileSync(path.join(at(worktree), name), text);
  const edit = session.call('Edit', { file_path: path.join(at('edited'), 'app.js') });
  write('edited', 'app.js', 'in the worktree\n');
  const shell = session.call('Bash', { command: `cd "${at('shell').replace(/\\/g, '/')}" && sed -i s/one/1/ b.js` });
  write('shell', 'b.js', '1\n');
  write('not-used', 'app.js', 'by someone else\n');
  session.call('Bash', { command: 'git status' }, { data: { cwd: at('clean') } });
  session.write('app.js', 'in the main one\n'); // by hand
  session.write('b.js', 'in the main one\n');
  sessions.get(session.id).cwd = session.folder;
  const { notCommitted, worktrees } = await session.changes();
  assert.deepEqual(worktrees.map(({ branch, files }) => [branch, files.map(file => [file.path, file.turn])]).sort(), [['edited', [['app.js', sure(edit)]]], ['shell', [['b.js', likely(shell)]]]]);
  assert.deepEqual(notCommitted.files.map(file => [file.path, file.turn]), [['.gitignore', null], ['app.js', null], ['b.js', null]]);

  const folder = worktrees.find(worktree => worktree.branch === 'edited').folder;
  assert.equal((await session.diff(null, 'app.js', folder)).hunks[0].lines.at(-1).text, 'in the worktree');
  assert.equal((await session.diff(null, 'app.js')).hunks[0].lines.at(-1).text, 'in the main one');
  const notUsed = folder.replace(/edited$/, 'not-used');
  for (const other of [notUsed, path.dirname(folder), '', '..']) assert.equal(await session.diff(null, 'app.js', other), null, other);

  // the session is in one worktree: the main folder is the other one; and a worktree that is removed is gone
  sessions.get(session.id).cwd = at('edited');
  session.call('Edit', { file_path: path.join(session.folder, 'app.js') });
  const inWorktree = await session.changes();
  assert.equal(inWorktree.notCommitted.branch, 'edited');
  assert.deepEqual(inWorktree.worktrees.map(worktree => worktree.branch).sort(), ['main', 'shell']);
  session.git('worktree', 'remove', '--force', at('edited'));
  const removed = await session.changes();
  assert.deepEqual(removed.notCommitted, { state: 'gone' });
  assert.deepEqual(removed.worktrees.map(worktree => worktree.branch).sort(), ['main', 'shell']);
});

test('worktrees of a repository whose folder is written in another way in the log: through a link', async () => {
  const real = newSession(), links = fs.mkdtempSync(path.join(os.tmpdir(), 'so-links-'));
  folders.push(links);
  fs.symlinkSync(path.dirname(real.folder), path.join(links, 'l'), 'junction'); // the folder that holds the repository
  const linked = path.join(links, 'l', path.basename(real.folder));
  const beside = `${path.basename(real.folder)}-wt`;
  real.git('worktree', 'add', '-q', '-b', 'beside', path.join('..', beside));
  real.git('worktree', 'add', '-q', '-b', 'inside', path.join('.wt'));
  folders.push(path.join(path.dirname(real.folder), beside));
  const session = newSession('claude', { repo: linked });
  const turns = {};
  for (const [branch, worktree] of [['beside', path.join(links, 'l', beside)], ['inside', path.join(linked, '.wt')]]) {
    turns[branch] = sure(session.call('Edit', { file_path: path.join(worktree, 'app.js') }));
    fs.writeFileSync(path.join(worktree, 'app.js'), 'x\n');
  }
  const { worktrees } = await session.changes();
  assert.deepEqual(Object.fromEntries(worktrees.map(({ branch, files }) => [branch, files[0].turn])), turns);
});

test('a commit on the branch of one worktree does not hide the turn of the same file in another', async () => {
  const session = newSession(), other = path.join(session.folder, '.wt');
  session.git('worktree', 'add', '-q', '-b', 'feat', other);
  const edit = session.call('Edit', { file_path: path.join(other, 'app.js') });
  fs.writeFileSync(path.join(other, 'app.js'), 'x\n');
  session.write('app.js', 'y\n');
  session.call('Edit', { file_path: path.join(session.folder, 'app.js') });
  session.git('commit', '-q', '-am', 'on main');
  const sha = session.git('rev-parse', 'HEAD'), seq = Number(session.call('Bash', { command: 'git commit -am "on main"' }));
  sessions.get(session.id).git = { commits: [{ sha, subject: 'on main', branch: 'main', time: timeNow(), folder: session.folder, seq }], prs: [] };
  const { worktrees } = await session.changes();
  assert.deepEqual(worktrees.map(({ branch, files }) => [branch, files[0].turn]), [['feat', sure(edit)]]);
});

test('the parents of a commit that are the session\'s, each commit before its parents, and the commit the folder is at', async () => {
  const session = newSession();
  session.write('app.js', '1\n');
  const first = session.commit('first');
  session.write('app.js', '2\n');
  const second = session.commit('second');
  session.git('switch', '-q', '-c', 'side', first.sha);
  session.write('b.js', 'b\n');
  const side = session.commit('side');
  session.git('merge', '-q', '--no-edit', second.sha);
  const merged = session.commit('merged', 'Bash', ['--allow-empty', '--amend']);
  const { commits } = sessions.get(session.id).git;
  commits.unshift(commits.splice(1, 1)[0]); // the second one came first, as two of one second can
  const changes = await session.changes();
  const found = changes.commits.map(({ subject, parents }) => [subject, parents]);
  assert.deepEqual(Object.fromEntries(found), { merged: [side.sha, second.sha], side: [first.sha], second: [first.sha], first: [] });
  const order = changes.commits.map(commit => commit.sha);
  for (const { sha, parents } of changes.commits) for (const parent of parents) assert.ok(order.indexOf(sha) < order.indexOf(parent));
  assert.equal(changes.notCommitted.head, merged.sha);
});

// ---- the files not committed

test('not committed: changed, staged and new files, but not ignored ones, also from a folder below the top', async () => {
  const session = newSession('claude', { files: { 'a.js': 'a\n', '.gitignore': 'skip/\n', 'sub/x.js': 'x\n' } });
  session.write('a.js', 'b\n');
  session.write('b.js', 'one\r\ntwo\r\n');
  session.write('staged.js', 's\n');
  session.git('add', 'staged.js');
  session.write('skip/no.js', 'n\n');
  sessions.get(session.id).cwd = path.join(session.folder, 'sub');
  const { notCommitted } = await session.changes();
  assert.deepEqual(notCommitted.files.map(file => [file.path, file.status, file.added, file.removed]), [['a.js', 'modified', 1, 1], ['b.js', 'added', 2, 0], ['staged.js', 'added', 1, 0]]);
  assert.deepEqual((await session.diff(null, 'b.js')).hunks, [{ header: '@@ -0,0 +1,2 @@', lines: [{ kind: 'added', old: null, new: 1, text: 'one' }, { kind: 'added', old: null, new: 2, text: 'two' }] }]);
  assert.equal((await session.diff(null, 'a.js')).hunks[0].lines.length, 2);
  assert.equal(await session.diff(null, 'skip/no.js'), null);
});

test('a repository with no commit yet, a folder that is none, and a folder that is gone', async () => {
  const session = newSession();
  fs.rmSync(path.join(session.folder, '.git'), { recursive: true, force: true });
  assert.deepEqual((await session.changes()).notCommitted, { state: 'noRepository' });
  session.git('init', '-q');
  session.git('add', 'app.js');
  assert.deepEqual((await session.changes()).notCommitted.files.map(file => [file.path, file.status]), [['app.js', 'added']]);
  assert.equal((await session.diff(null, 'app.js')).hunks[0].lines.length, 2);
  sessions.get(session.id).cwd = path.join(session.folder, 'no-such-folder');
  assert.deepEqual((await session.changes()).notCommitted, { state: 'gone' });
});

// ---- whose a file not committed is

// a file's own times are those of the test's run: a test with the tests' clock says when it changed a file
const changeTimes = new Map(); // by the file's real path: a temporary folder can be a link, or have a short name
const realPathOf = name => path.join(fs.realpathSync.native(path.dirname(path.resolve(name))), path.basename(name));
const lstat = fs.promises.lstat;
before(() => { fs.promises.lstat = async (name, options) => {
  const stats = await lstat(name, options), at = options ? null : changeTimes.get(realPathOf(String(name)));
  return at ? Object.assign(stats, { mtimeMs: at, ctimeMs: at }) : stats;
}; });
after(() => { fs.promises.lstat = lstat; });

const ownFiles = async session => { const { notCommitted } = await session.changes(); return [notCommitted.files.map(file => file.path).join(' '), notCommitted.others]; };

test('two sessions in one folder: each has the files it changed, and only the number of the others', async () => {
  const one = newSession('claude', { files: { 'a.js': 'a\n', 'b.js': 'b\n', 'both.js': 'c\n', 'sh.js': 'd\n' } }), two = newSession('codex', { repo: one.folder });
  const asWritten = (name, text = 'x\n') => { one.write(name, text); changeTimes.set(realPathOf(path.join(one.folder, name)), Date.parse(timeNow())); };
  const edit = name => { one.call('Edit', { file_path: path.join(one.folder, name) }); asWritten(name); };
  edit('a.js');
  two.call('apply_patch', { command: PATCH('b.js') }); asWritten('b.js');
  edit('both.js');
  two.call('apply_patch', { command: PATCH('both.js') }); asWritten('both.js'); // the last one to edit it has it
  const sed = one.call('Bash', { command: 'sed -i s/d/x/ sh.js' }); asWritten('sh.js');
  one.call('Bash', { command: 'node script.js' }); asWritten('by-script.md');
  // only read, after they were written
  two.call('Bash', { command: 'cat a.js sh.js by-script.md' });
  assert.deepEqual(await ownFiles(one), ['a.js by-script.md sh.js', 2]);
  assert.deepEqual(await ownFiles(two), ['b.js both.js', 3]);
  const { notCommitted } = await one.changes();
  assert.deepEqual([fileOf(notCommitted.files, 'sh.js').turn, fileOf(notCommitted.files, 'by-script.md').turn], [likely(sed), null]);

  const three = newSession('claude', { repo: one.folder });
  assert.deepEqual(await ownFiles(three), ['', 5], 'it did nothing');
  three.call('Bash', { command: 'ls' });
  assert.deepEqual(await ownFiles(three), ['', 5], 'it came after');
  fs.rmSync(path.join(one.folder, 'a.js')); // deleted by its own call: no time to go by
  one.call('Bash', { command: 'rm a.js' });
  assert.equal(fileOf((await one.changes()).notCommitted.files, 'a.js').status, 'deleted');
});

test('a session in another worktree inside the folder, or in another repository, takes no file', async () => {
  const session = newSession(), inner = path.join(session.folder, '.wt');
  session.git('worktree', 'add', '-q', '-b', 'feat', inner);
  session.write('made.md', 'x\n');
  const other = newSession('claude', { repo: inner }), elsewhere = newSession();
  for (const each of [other, elsewhere]) each.call('Bash', { command: 'sed -i s/a/b/ app.js made.md' });
  assert.equal(fileOf((await session.changes()).notCommitted.files, 'made.md').turn, null);
});

test('a command works in the folder it goes to, or else where it started, whatever else it names', async () => {
  const session = newSession('claude', { files: { 'a.js': 'a\n', 'b.js': 'b\n' } }), elsewhere = newSession();
  session.git('worktree', 'add', '-q', '-b', 'feat', path.join(path.dirname(session.folder), path.basename(session.folder) + '-wt')); // more than one: each call has its worktree
  const named = session.call('Bash', { command: `S=${elsewhere.folder.replace(/\\/g, '/')} && sed -i s/a/x/ a.js && node $S/app.js` });
  session.write('a.js', 'x\n');
  const other = newSession('claude', { repo: session.folder });
  other.call('Bash', { command: `cd "${elsewhere.folder}" && sed -i s/a/b/ a.js` }); // its a.js is another one
  session.write('a.js', 'x\n');
  const guest = newSession();
  const gone = guest.call('Bash', { command: `cd "${session.folder}" && sed -i s/b/x/ b.js` });
  session.write('b.js', 'x\n');
  const { notCommitted } = await session.changes();
  assert.deepEqual([notCommitted.files.map(({ path: name, turn }) => [name, turn]), notCommitted.others], [[['a.js', likely(named)]], 1], `b.js is of call ${gone}`);
});

test('a moved or deleted file is of the session whose command did it, not of one that names it later', async () => {
  isRealClock = true;
  const pause = () => new Promise(resolve => setTimeout(resolve, 40)); // (a system's file times can be some ms behind)
  try {
    const one = newSession('claude', { files: { 'a.js': 'a\n', 'b.js': 'b\n', 'c.js': 'c\n', 'd.js': 'd\n', 'lib/e.js': 'e\n', 'app.js': 'x\n' } }), two = newSession('claude', { repo: one.folder });
    const inFolder = name => path.join(one.folder, name);
    const run = async (command, work) => { await pause(); const call = one.call('Bash', { command }); await pause(); work(); await pause(); return call; };
    two.call('Bash', { command: 'ls' });
    const moved = await run('mv a.js new.js', () => fs.renameSync(inFolder('a.js'), inFolder('new.js')));
    const staged = await run('git mv b.js staged.js', () => one.git('mv', 'b.js', 'staged.js'));
    await run('node move.js', () => fs.renameSync(inFolder('c.js'), inFolder('by-script.js')));
    const removed = await run('git rm d.js', () => one.git('rm', '-q', 'd.js'));
    await run('rm -r lib', () => fs.rmSync(inFolder('lib'), { recursive: true }));
    two.call('Bash', { command: 'cat a.js new.js staged.js by-script.js c.js; ls d.js lib/e.js; git log -- d.js' });
    one.write('later.js', 'x\n'); // the folder changed again, after that
    two.call('Edit', { file_path: inFolder('app.js') });
    one.write('app.js', 'y\n');
    const { notCommitted } = await one.changes();
    const turns = Object.fromEntries(notCommitted.files.map(file => [file.path, file.turn]));
    assert.deepEqual([turns['new.js'], turns['staged.js'], turns['by-script.js'], turns['a.js'], turns['d.js']], [likely(moved), likely(staged), null, likely(moved), likely(removed)]);
    const others = (await two.changes()).notCommitted.files.map(file => file.path);
    for (const name of ['new.js', 'staged.js', 'by-script.js', 'a.js', 'd.js']) assert.ok(!others.includes(name), name);
    assert.ok(others.includes('app.js'));
  } finally { isRealClock = false; }
});

test('a command that was denied changed nothing', async () => {
  const one = newSession(), two = newSession('claude', { repo: one.folder });
  const ran = one.call('Bash', { command: 'sed -i s/one/1/ app.js' });
  two.call('Bash', { command: 'sed -i s/two/2/ app.js' }, { result: 'PermissionDenied' });
  one.write('app.js', '1\ntwo\n');
  assert.deepEqual(fileOf((await one.changes()).notCommitted.files, 'app.js').turn, likely(ran));
  assert.deepEqual(await ownFiles(two), ['', 1]);
});

test('the diff of a file not committed: only for the session that has it', async () => {
  const one = newSession(), two = newSession('claude', { repo: one.folder });
  one.call('Edit', { file_path: path.join(one.folder, 'app.js') });
  one.write('app.js', '1\ntwo\n');
  two.call('Edit', { file_path: path.join(one.folder, 'new.js') });
  one.write('new.js', 'x\n');
  assert.equal((await one.diff(null, 'app.js')).hunks.length, 1);
  assert.equal((await two.diff(null, 'new.js')).hunks.length, 1);
  assert.deepEqual([await one.diff(null, 'new.js'), await two.diff(null, 'app.js')], [null, null]);
});

test('a session finds its file beside thousands that another one made; its own are shown up to a limit', async () => {
  const one = newSession(), two = newSession('claude', { repo: one.folder });
  const at = name => changeTimes.set(realPathOf(path.join(one.folder, name)), Date.parse(timeNow()));
  one.call('Bash', { command: 'node generate.js' });
  for (let index = 0; index < 600; index++) { one.write(`made/${1000 + index}.txt`, 'x\n'); at(`made/${1000 + index}.txt`); }
  const made = two.call('Write', { file_path: path.join(one.folder, 'z.js') });
  one.write('z.js', 'x\ny\n'); at('z.js');
  const { notCommitted } = await two.changes();
  assert.deepEqual([notCommitted.files.map(({ path: name, added, turn }) => [name, added, turn]), notCommitted.others, notCommitted.left], [[['z.js', 2, sure(made)]], 600, 0]);
  assert.equal((await two.diff(null, 'z.js')).hunks.length, 1);
  const all = (await one.changes()).notCommitted;
  assert.deepEqual([all.files.length, all.others, all.left], [500, 1, 100]);
});

// ---- the turn of a file

const PATCH = (...files) => `*** Begin Patch\n${files.map(file => `*** Update File: ${file}\n@@\n-one\n+1\n`).join('')}*** End Patch`;
for (const { agent, tool, shell, input, data } of [
  { agent: 'claude', tool: 'Edit', shell: 'Bash', input: file => ({ file_path: file, old_string: 'one', new_string: '1' }) },
  { agent: 'codex', tool: 'apply_patch', shell: 'Bash', input: () => ({ command: PATCH('app.js') }) },
  { agent: 'opencode', tool: 'edit', shell: 'bash', input: file => ({ filePath: file, oldString: 'one', newString: '1' }) },
  { agent: 'opencode', tool: 'apply_patch', shell: 'bash', input: () => ({ patchText: PATCH('app.js') }) },
  { agent: 'pi', tool: 'edit', shell: 'bash', input: () => ({ path: 'app.js', edits: [{ oldText: 'one', newText: '1' }] }), data: true },
  { agent: 'omp', tool: 'edit', shell: 'bash', input: () => ({ input: '[app.js#B686]\nPUT 1.=1:\n+1' }), data: true },
  { agent: 'omp', tool: 'ast_edit', shell: 'bash', input: () => ({ ops: [{ pat: 'one', out: '1' }], paths: ['src/**/*.ts', 'app.js'] }), data: true },
]) {
  test(`${agent}, ${tool}: a file it edited and then committed in a later turn comes from the edit's call`, async () => {
    const session = newSession(agent);
    session.prompt();
    const edit = session.call(tool, input(path.join(session.folder, 'app.js')), { data: data ? { cwd: session.folder } : {} });
    session.write('app.js', '1\ntwo\n');
    assert.deepEqual(fileOf((await session.changes()).notCommitted.files, 'app.js').turn, sure(edit));
    session.prompt();
    const { sha } = session.commit('x', shell);
    assert.deepEqual(await turnIn(session, sha, 'app.js'), sure(edit));
    assert.equal((await session.diff(sha, 'app.js')).hunks[0].lines.length, 3);
  });
}

test('one patch that changes two files, and moves one: each comes from its call', async () => {
  const session = newSession('codex', { files: { 'a.js': 'one\n', 'b.js': 'one\n', 'c.js': 'l1\nl2\nl3\n' } });
  const patch = session.call('apply_patch', { command: `${PATCH('a.js', 'b.js').replace('*** End Patch', '')}*** Update File: c.js\n*** Move to: d.js\n*** End Patch` });
  session.write('a.js', '1\n');
  session.write('b.js', '1\n');
  session.git('mv', 'c.js', 'd.js');
  const { files } = (await session.changes()).notCommitted;
  assert.deepEqual(files.map(file => [file.path, file.turn]), [['a.js', sure(patch)], ['b.js', sure(patch)], ['d.js', sure(patch)]]);
});

for (const { agent, tool } of [{ agent: 'claude', tool: 'Agent' }, { agent: 'codex', tool: 'spawn_agent' }]) {
  test(`${agent}: a file a subagent edited, in the same session`, async () => {
    const session = newSession(agent);
    session.call(tool, { description: 'sub' });
    const input = agent === 'codex' ? { command: PATCH('app.js') } : { file_path: path.join(session.folder, 'app.js'), old_string: 'one', new_string: '1' };
    const edit = session.call(agent === 'codex' ? 'apply_patch' : 'Edit', input, { data: { agent_id: 'sub-1' } });
    session.write('app.js', '1\ntwo\n');
    assert.deepEqual(fileOf((await session.changes()).notCommitted.files, 'app.js').turn, sure(edit));
  });
}

for (const agent of ['opencode', 'omp']) {
  test(`${agent}: a file a subagent in a session of its own edited comes from the call that started it, also two levels down`, async () => {
    const session = newSession(agent, { files: { 'a.js': 'a\n', 'b.js': 'b\n' } });
    const task = session.call('task', { description: 'sub' });
    const child = newSession(agent, { repo: session.folder, parents: [{ agent, session_id: session.id, tool_call_id: task.useId }] });
    const pathField = agent === 'omp' ? 'path' : 'filePath';
    child.call('write', { [pathField]: path.join(session.folder, 'a.js'), content: '1' });
    const inner = child.call('task', { description: 'sub of sub' });
    const grandchild = newSession(agent, { repo: session.folder, parents: [{ agent, session_id: child.id, tool_call_id: inner.useId }] });
    grandchild.call('write', { [pathField]: path.join(session.folder, 'b.js'), content: '1' });
    session.write('a.js', '1\n');
    session.write('b.js', '1\n');
    assert.deepEqual((await session.changes()).notCommitted.files.map(file => file.turn), [sure(task), sure(task)]);
    assert.deepEqual(fileOf((await child.changes()).notCommitted.files, 'b.js').turn, sure(inner));
  });
}

test('a file a shell command names is likely from its turn; git commands and a commit message do not count', async () => {
  const session = newSession('claude', { files: { 'src/server.js': 'one\n', 'other/server.js': 'one\n' } });
  session.prompt();
  const shell = session.call('Bash', { command: 'sed -i s/one/1/ src/server.js' }, { result: 'PostToolUseFailure' });
  session.write('src/server.js', '1\n');
  session.call('Bash', { command: 'git diff src/server.js && cd src; git add src/server.js' });
  session.call('Bash', { command: 'git commit -q -F - <<\'EOF\'\nfix: it\'s in\n\nsrc/server.js | other\nEOF' });
  session.call('Bash', { command: 'cat other/server.js' });
  const { sha } = session.commit();
  assert.deepEqual(await turnIn(session, sha, 'src/server.js'), likely(shell));
});

test('a file no call names: not known before its commit, then likely from the turn of the commit', async () => {
  const session = newSession();
  session.call('Bash', { command: 'node scripts/docs.js' });
  session.write('events.md', 'x\n');
  assert.equal(fileOf((await session.changes()).notCommitted.files, 'events.md').turn, null);
  const { sha, seq } = session.commit();
  assert.deepEqual(await turnIn(session, sha, 'events.md'), likely(seq));
});

test('a file in two commits, then changed again: each from its own turn; an edit that failed does not count', async () => {
  const session = newSession();
  const edit = (text, options) => { const call = session.call('Edit', { file_path: path.join(session.folder, 'app.js'), old_string: 'x', new_string: text }, options); return call; };
  const first = edit('1'); session.write('app.js', '1\n');
  const one = session.commit('one');
  const second = edit('2'); session.write('app.js', '2\n');
  edit('nope', { result: 'PostToolUseFailure' });
  const two = session.commit('two');
  assert.deepEqual(await turnIn(session, one.sha, 'app.js'), sure(first));
  assert.deepEqual(await turnIn(session, two.sha, 'app.js'), sure(second));
  session.write('app.js', '3\n');
  assert.equal(fileOf((await session.changes()).notCommitted.files, 'app.js').turn, null, 'the edits before its last commit are not it');
});

test('an amended commit: its files still come from the edits before the commit it amends', async () => {
  const session = newSession();
  const edit = session.call('Edit', { file_path: path.join(session.folder, 'app.js'), old_string: 'x', new_string: '1' });
  session.write('app.js', '1\n');
  session.commit('one');
  session.write('b.js', 'b\n');
  const { sha } = session.commit('one again', 'Bash', ['--amend']);
  assert.deepEqual(await turnIn(session, sha, 'app.js'), sure(edit));
});

test('a commit that an amend replaced says so; one of the same parent on another branch does not', async () => {
  const session = newSession(), commits = () => sessions.get(session.id).git.commits;
  session.write('app.js', '1\n');
  const first = session.commit('one');
  session.write('b.js', 'b\n');
  const amended = session.commit('one again', 'Bash', ['--amend']);
  session.write('app.js', '2\n');
  const next = session.commit('two');
  session.git('checkout', '-q', '-b', 'other', 'HEAD~2');
  session.write('c.js', 'c\n');
  const other = session.commit('three');
  commits().at(-1).branch = 'other';
  const found = await session.changes();
  assert.deepEqual(found.commits.filter(commit => commit.isReplaced).map(commit => commit.sha), [first.sha]);
  assert.deepEqual(found.commits.map(commit => commit.sha).sort(), [first, amended, next, other].map(({ sha }) => sha).sort());
  assert.deepEqual(found.repositories, [path.basename(fs.realpathSync.native(session.folder))]);
});

test('an amend that only changes the message does not hide the turn of an edit made before it', async () => {
  const session = newSession(), edit = () => session.call('Edit', { file_path: path.join(session.folder, 'app.js') });
  const amend = (args = []) => {
    const seq = Number(session.call('Bash', { command: 'git commit --amend -m b' }));
    session.git('commit', '-q', '--amend', '-m', 'b', ...args);
    const log = sessions.get(session.id);
    log.git.commits.push({ sha: session.git('rev-parse', 'HEAD'), subject: 'b', branch: 'main', time: log.events.find(event => event.seq === seq).ts, folder: session.folder, seq });
  };
  edit(); session.write('app.js', '1\n'); session.commit('a');
  const later = edit(); session.write('app.js', '2\n');
  amend();
  assert.deepEqual(fileOf((await session.changes()).notCommitted.files, 'app.js').turn, sure(later));
  amend(['-a']); // now with the edit
  session.write('app.js', 'by hand\n');
  assert.equal(fileOf((await session.changes()).notCommitted.files, 'app.js').turn, null);
});

test('the files an edit call names, and calls that name none', () => {
  assert.deepEqual(editedFilesOf('NotebookEdit', { notebook_path: 'n.ipynb' }), ['n.ipynb']);
  assert.deepEqual(editedFilesOf('edit', { input: '[a.ts#B686]\nPUT 1.=1:\n+x\nMV "b c.ts"\n[d.ts#0F0F]\nREM' }), ['a.ts', 'b c.ts', 'd.ts']);
  assert.deepEqual(editedFilesOf('apply_patch', { command: ['apply_patch', '*** Begin Patch\r\n*** Add File: x y.js\r\n+1\r\n*** End Patch'] }), ['x y.js']);
  assert.deepEqual(editedFilesOf('ast_edit', { ops: [], paths: ['src/**/*.ts'] }), []);
  for (const [tool, input] of [['Read', { file_path: 'a.js' }], ['Edit', null], ['Edit', {}], ['Bash', { command: 'x' }]]) assert.deepEqual(editedFilesOf(tool, input), []);
});

test('the paths of a command, read in linear time', () => {
  assert.deepEqual(foldersGoneTo('cd "a b" && git -C ../x status; echo cd y | cat; (cd z)'), ['a b', '../x', 'z']);
  assert.deepEqual([...pathWordsOf('cat "my file.js" src/a.js:12 > out.txt')].filter(word => /\.(js|txt)$/.test(word)).sort(), ['file.js', 'my file.js', 'out.txt', 'src/a.js']);
  assert.ok(!pathWordsOf('git commit -m "$(cat <<EOF\nsay \\"a.js\\" && b.js\nEOF\n)" && echo c.js').has('b.js'));
  assert.ok(pathWordsOf('git status; node - <<EOF\nfs.writeFileSync(\'b.js\', x)\nEOF').has('b.js'));
  for (const attack of ['<<a\n'.repeat(50000), '"'.repeat(200001), '\'a" '.repeat(50000), 'A=b '.repeat(50000), ':1'.repeat(100000), '.!'.repeat(100000)]) {
    const started = Date.now();
    pathWordsOf(attack);
    foldersGoneTo('cd ' + attack);
    assert.ok(Date.now() - started < 1000, `${attack.slice(0, 12)}…: ${Date.now() - started} ms`);
  }
});

test('a path in a command is never looked up on disk: it can name another machine', async t => {
  const session = newSession();
  session.git('worktree', 'add', '-q', '-b', 'feat', path.join(session.folder, '.wt'));
  session.call('Bash', { command: 'curl https://so-no-such-host.invalid/share/a.js //so-no-such-host.invalid/share/b.js' });
  session.call('Bash', { command: 'git status' });
  const looked = [], real = fs.realpathSync.native;
  t.mock.method(fs.realpathSync, 'native', file => { looked.push(String(file)); return real(file); });
  await session.changes();
  assert.ok(looked.length, 'the folder of the call is');
  assert.deepEqual(looked.filter(file => file.includes('so-no-such-host')), []);
});

// ---- what is not shown, and not run

test('files that can hold secrets show no content, and a binary file that is no image only its size', async () => {
  const session = newSession('claude', { files: { 'key.pem': 'old secret\n', 'app.js': 'x\n' } });
  session.write('.env', 'TOKEN=secret\n');
  session.write('.env.example', 'TOKEN=\n');
  session.write('deploy/server.KEY', 'secret\n');
  session.write('logo.png', Buffer.from([1, 0, 2]));
  session.git('mv', 'key.pem', 'renamed.txt');
  const check = async sha => {
    const changes = await session.changes();
    const files = sha ? changes.commits[0].files : changes.notCommitted.files;
    assert.deepEqual(files.filter(file => file.secret).map(file => file.path).sort(), ['.env', 'deploy/server.KEY', 'renamed.txt']);
    for (const name of ['.env', 'deploy/server.KEY', 'renamed.txt']) assert.deepEqual(await session.diff(sha, name), { note: 'secret' });
    assert.deepEqual(await session.diff(sha, 'logo.png'), { note: 'binary', before: null, after: { size: 3 } });
    assert.equal(fileOf(files, 'logo.png').binary, true);
    assert.equal((await session.diff(sha, '.env.example')).hunks[0].lines[0].text, 'TOKEN=');
  };
  await check(null);
  await check(session.commit().sha);
});

const PNG = '\x89PNG\r\n\x1a\n\0\0', imageOf = text => Buffer.from(PNG + text, 'latin1');
const dataUrl = text => `data:image/png;base64,${imageOf(text).toString('base64')}`;

test('an image: before and after, for a changed, new, renamed and deleted one, not committed and committed', async () => {
  const session = newSession('claude', { files: { 'a.png': imageOf('old'), 'gone.png': imageOf('gone'), 'from.png': imageOf('moved') } });
  session.write('a.png', imageOf('new!'));
  session.write('new.txt', imageOf('named as text'));
  fs.rmSync(path.join(session.folder, 'gone.png'));
  session.git('mv', 'from.png', 'to.png');
  const side = text => ({ size: imageOf(text).length, image: dataUrl(text) });
  const check = async sha => {
    const sides = async name => { const { note, before, after } = await session.diff(sha, name); assert.equal(note, 'binary', name); return [before, after]; };
    assert.deepEqual(await sides('a.png'), [side('old'), side('new!')]);
    assert.deepEqual(await sides('new.txt'), [null, side('named as text')]);
    assert.deepEqual(await sides('gone.png'), [side('gone'), null]);
    assert.deepEqual(await sides('to.png'), [side('moved'), side('moved')]);
  };
  await check(null);
  const { sha } = session.commit();
  session.write('a.png', imageOf('later'));
  await check(sha);
});

test('a binary file not committed has a stamp: a new one when it is written again, and none for text or a commit', async () => {
  const session = newSession('claude', { files: { 'a.png': imageOf('old'), 'app.js': 'x\n' } });
  const write = (text, at) => { session.write('a.png', imageOf(text)); changeTimes.set(realPathOf(path.join(session.folder, 'a.png')), Date.parse(at)); };
  write('new', '2026-12-20T11:00:00Z');
  session.write('app.js', 'y\n');
  const stampOf = async name => fileOf((await session.changes()).notCommitted.files, name).stamp;
  const first = await stampOf('a.png');
  assert.ok(first);
  assert.equal(await stampOf('a.png'), first, 'not written again: the same');
  assert.equal(await stampOf('app.js'), undefined, 'a text file: none');
  write('newer', '2026-12-20T11:00:00Z');
  assert.notEqual(await stampOf('a.png'), first, 'another size');
  const second = await stampOf('a.png');
  write('rewen', '2026-12-20T11:05:00Z');
  assert.notEqual(await stampOf('a.png'), second, 'the same size, written later');
  const { sha } = session.commit();
  assert.equal(fileOf((await session.changes()).commits.find(commit => commit.sha === sha).files, 'a.png').stamp, undefined, 'committed: none');
});

test('a binary file over the limit: its size, on disk and in git, and no content', async () => {
  const session = newSession(), size = MAX_PREVIEW_BYTES + 1;
  session.write('big.png', Buffer.concat([imageOf(''), Buffer.alloc(size - imageOf('').length)]));
  const big = { note: 'binary', before: null, after: { size, tooLarge: true } };
  assert.deepEqual(await session.diff(null, 'big.png'), big);
  assert.deepEqual(await session.diff(session.commit().sha, 'big.png'), big);
});

test('an image is known by how its content starts; SVG and HTML are none', () => {
  const type = text => imageTypeOf(Buffer.from(text, 'latin1'));
  assert.deepEqual([PNG, '\xff\xd8\xff\xe0', 'GIF89a', 'RIFF\x01\x02\x03\x04WEBP', '\0\0\0\x20ftypavif'].map(type), ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif']);
  for (const text of ['', 'BM', '<svg xmlns="http://www.w3.org/2000/svg">', '<!doctype html>\0', 'RIFF\x01\x02\x03\x04WAVE', '\0\0\0\x20ftypisom']) assert.equal(type(text), null, text);
});

test('a file that became a folder: its diff has nothing of the files in the folder', async () => {
  const session = newSession('claude', { files: { config: 'old\n', 'a b.js': 'x\n' } });
  fs.rmSync(path.join(session.folder, 'config'));
  session.write('config/.env', 'TOKEN=secret\n');
  session.write('config/a.js', 'inside\n');
  session.write('a b.js', 'y\n');
  session.git('add', '-A');
  const read = async sha => { for (const [name, texts] of [['config', ['old']], ['a b.js', ['x', 'y']], ['config/a.js', ['inside']]]) assert.deepEqual((await session.diff(sha, name)).hunks.flatMap(hunk => hunk.lines.map(line => line.text)), texts, name); };
  await read(null);
  const { sha } = session.commit();
  await read(sha);
  const patch = ['--- "a/q\\"\\t\\001.js"', '+++ "b/q\\"\\t\\001.js"', '@@ -1 +1 @@', '-a', '+b', 'diff --git a/z b/z', '--- a/z', '+++ /dev/null', '@@ -1 +0,0 @@', '-z'].join('\n');
  const texts = name => hunksOfPatch(patch, false, name).hunks.flatMap(hunk => hunk.lines.map(line => line.text));
  assert.deepEqual([texts('q"\t\x01.js'), texts('z'), texts('y')], [['a', 'b'], ['z'], []]);
});

test('a submodule: its own config runs no program, and none of its files show', async () => {
  const inner = newSession('claude', { files: { 's.js': 'x\n' } }), session = newSession();
  session.git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', inner.folder.replace(/\\/g, '/'), 'sub');
  session.git('commit', '-q', '-m', 'sub');
  const sub = path.join(session.folder, 'sub'), ran = path.join(inner.folder, 'ran'), git = (...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], { cwd: sub, stdio: 'ignore' });
  session.git('config', 'diff.submodule', 'diff');
  git('config', 'diff.external', `sh -c 'echo ran > "${ran.replace(/\\/g, '/')}"'`);
  fs.writeFileSync(path.join(sub, '.env'), 'TOKEN=secret\n');
  git('add', '-A'); git('commit', '-q', '-m', 'in');
  session.call('Bash', { command: 'node build sub' });
  const texts = diff => diff.hunks.flatMap(hunk => hunk.lines.map(line => line.text)).join(' ');
  assert.match(texts(await session.diff(null, 'sub')), /^Subproject commit \w+ Subproject commit \w+$/);
  const { sha } = session.commit();
  await session.changes();
  assert.match(texts(await session.diff(sha, 'sub')), /^Subproject commit \w+ Subproject commit \w+$/);
  assert.ok(!fs.existsSync(ran));
});

test('only a commit of the session, only its files, and no path outside the repository', async () => {
  const session = newSession(), other = newSession('claude', { repo: session.folder });
  session.write('app.js', 'x\n');
  const { sha } = session.commit();
  assert.equal(await other.diff(sha, 'app.js'), null);
  assert.equal(await session.diff(session.git('rev-parse', 'HEAD~1'), 'app.js'), null);
  for (const commit of ['HEAD', '--output=x', '', sha.slice(0, 7)]) assert.equal(await session.diff(commit, 'app.js'), null);
  for (const name of ['../x', path.join(session.folder, 'app.js'), '.git/config', null, 'app.js\0', 'other.js']) {
    assert.equal(await session.diff(sha, name), null);
    assert.equal(await session.diff(null, name), null);
  }
});

test('a link to a file outside the repository: listed, its target never read', async t => {
  const session = newSession(), outside = fs.mkdtempSync(path.join(os.tmpdir(), 'so-outside-'));
  folders.push(outside);
  fs.writeFileSync(path.join(outside, 'private.txt'), 'private line\n');
  // a link to a folder: what is in it is not the repository's, whether git lists it or not
  fs.symlinkSync(outside, path.join(session.folder, 'linked'), 'junction');
  for (const name of ['linked', 'linked/private.txt']) assert.ok(!JSON.stringify(await session.diff(null, name)).includes('private line'), name);
  assert.ok((await session.changes()).notCommitted.files.every(file => !file.added), 'nothing in it is counted');
  fs.unlinkSync(path.join(session.folder, 'linked'));
  try { fs.symlinkSync(path.join(outside, 'private.txt'), path.join(session.folder, 'link.txt')); } catch { return t.diagnostic('no right to make a link to a file here'); }
  assert.deepEqual((await session.changes()).notCommitted.files.map(file => file.path), ['link.txt']);
  assert.deepEqual((await session.diff(null, 'link.txt')).hunks, []);
});

test('no program from the repository\'s config or attributes runs, and no lock or index is written', async () => {
  const session = newSession('claude', { files: { 'app.js': 'one\n', '.gitattributes': '*.js diff=evil filter=evil\n*.txt filter=evil\n' } });
  const mark = path.join(session.folder, '.git', 'ran');
  const program = `sh -c 'echo $0 >> "${mark.replace(/\\/g, '/')}"; cat'`;
  session.write('app.js', 'two\n');
  const { sha } = session.commit();
  for (const name of ['core.fsmonitor', 'diff.external', 'diff.evil.command', 'diff.evil.textconv', 'filter.evil.clean', 'filter.evil.process', 'gpg.program']) session.git('config', name, program);
  session.git('config', 'filter.evil.required', 'true');
  session.git('config', 'log.showSignature', 'true');
  session.write('app.js', 'three\n');
  session.write('new.txt', 'n\n');
  const index = path.join(session.folder, '.git', 'index'), writtenAt = fs.statSync(index).mtimeMs;
  const { commits, notCommitted } = await session.changes();
  assert.deepEqual([commits[0].files.length, notCommitted.files.length], [1, 2]);
  assert.equal((await session.diff(sha, 'app.js')).hunks[0].lines.length, 2);
  assert.equal((await session.diff(null, 'app.js')).hunks[0].lines.length, 2);
  assert.equal(fs.existsSync(mark), false, fs.existsSync(mark) ? fs.readFileSync(mark, 'utf8') : '');
  assert.equal(fs.statSync(index).mtimeMs, writtenAt);
  // the same config does run when git is not told otherwise: the test would see it
  try { session.git('diff', 'HEAD'); } catch { /* the program is no real filter */ }
  assert.equal(fs.existsSync(mark), true);
});

test('a long diff is cut, and says so; a line that looks like a header is content', () => {
  const body = Array.from({ length: MAX_DIFF_LINES + 5 }, (_, index) => `+line ${index}`).join('\n');
  const long = hunksOfPatch(`diff --git a/x b/x\n@@ -0,0 +1,${MAX_DIFF_LINES + 5} @@\n${body}\n`);
  assert.deepEqual([long.cut, long.hunks[0].lines.length], [true, MAX_DIFF_LINES]);
  const { hunks } = hunksOfPatch('--- a/x\n+++ b/x\n@@ -1,2 +1 @@ f()\n--- a\n-@@ -1 +1 @@\n+++ b\n\\ No newline at end of file\n@@ -9 +8 @@\n-a\n+b\n');
  assert.deepEqual(hunks.map(hunk => hunk.lines.map(line => line.kind + ':' + line.text)), [['removed:-- a', 'removed:@@ -1 +1 @@', 'added:++ b'], ['removed:a', 'added:b']]);
});
