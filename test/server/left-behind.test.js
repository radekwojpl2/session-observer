// What sessions left on disk (server/lib/features/left-behind): scratchpad folders, measured, git worktrees and files git
// does not track, in real repositories, through the service and through a real server's HTTP API.
// Run with `node --test test/server/left-behind.test.js`.
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFileSync } = require('node:child_process');
const { freePort, waitFor, stopProcess } = require('../helpers');
const { ingest, sessions, sessionSummary } = require('../../server/lib/features/sessions/sessions');
const { sessionLeftBehind, allLeftBehind } = require('../../server/lib/features/left-behind/left-behind-service');
const { measureFolder } = require('../../server/lib/features/left-behind/left-behind-repository');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'so-left-behind-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
const scratchpadOf = async id => (await sessionLeftBehind(sessions.get(id))).scratchpad;

// a folder with files of the given sizes: { 'a/b.txt': 10 }
function newFolder(name, files) {
  const folder = path.join(ROOT, name);
  fs.mkdirSync(folder, { recursive: true });
  for (const [file, size] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(folder, file)), { recursive: true });
    fs.writeFileSync(path.join(folder, file), 'x'.repeat(size));
  }
  return folder;
}

const startSession = (id, agent, scratchpad) =>
  ingest({ ts: '2026-12-20T10:00:00.000Z', event: 'SessionStart', session_id: id, agent, data: { cwd: ROOT, scratchpad_dir: scratchpad } });

test('a Claude Code session: the files, their size, the last change and the 5 largest entries', async () => {
  const folder = newFolder('full', { 'one.txt': 10, 'two.txt': 20, 'three.txt': 30, 'four.txt': 40, 'five.txt': 50, 'wt/a.js': 100, 'wt/deep/b.js': 200 });
  const old = new Date('2026-12-01T00:00:00.000Z'), newest = new Date('2026-12-10T12:00:00.000Z');
  for (const entry of ['one.txt', 'two.txt', 'three.txt', 'four.txt', 'five.txt', 'wt/a.js', 'wt/deep/b.js', 'wt/deep', 'wt', '.']) fs.utimesSync(path.join(folder, entry), old, old);
  fs.utimesSync(path.join(folder, 'wt/deep/b.js'), newest, newest);
  startSession('L-full', 'claude', folder);
  assert.equal(sessionSummary(sessions.get('L-full')).scratchpad, folder);
  assert.deepEqual(await scratchpadOf('L-full'), {
    path: folder, files: 7, bytes: 450, lastChange: newest.toISOString(),
    largest: [{ name: 'wt/', bytes: 300 }, { name: 'five.txt', bytes: 50 }, { name: 'four.txt', bytes: 40 }, { name: 'three.txt', bytes: 30 }, { name: 'two.txt', bytes: 20 }],
  });
});

test('no folder, a file in its place, or a folder that is not a full path: null', async () => {
  const file = path.join(newFolder('file', { 'x.txt': 1 }), 'x.txt');
  for (const [id, scratchpad] of [['L-gone', path.join(ROOT, 'gone')], ['L-file', file], ['L-relative', 'scratchpad'], ['L-none', undefined]]) {
    startSession(id, 'claude', scratchpad);
    assert.equal(await scratchpadOf(id), null, id);
  }
});

test('another agent reports no folder', async () => {
  startSession('L-codex', 'codex', newFolder('codex', { 'x.txt': 1 }));
  assert.equal(sessions.get('L-codex').scratchpad, null);
  assert.equal(await scratchpadOf('L-codex'), null);
});

test('links and junctions are not followed', async () => {
  const outside = newFolder('outside', { 'big.bin': 5000 });
  const folder = newFolder('linked', { 'x.txt': 1 });
  fs.symlinkSync(outside, path.join(folder, 'link'), 'junction');
  const { files, bytes, largest } = await measureFolder(folder);
  assert.deepEqual({ files, bytes, largest }, { files: 1, bytes: 1, largest: [{ name: 'x.txt', bytes: 1 }] });
  assert.equal(await measureFolder(path.join(folder, 'link')), null, 'nor a folder that is itself a link');
});

test('the count stops at the most files it counts, and only past it', async () => {
  const folder = newFolder('many', { 'a/1': 1, 'a/2': 1, 'b/1': 1, 'b/2': 1 });
  assert.equal((await measureFolder(folder, 4)).moreFiles, undefined);
  const stopped = await measureFolder(folder, 3);
  assert.deepEqual([stopped.files, stopped.moreFiles, stopped.largest], [3, true, []]);
});

// ---- worktrees and untracked files

const gitIn = folder => (...args) => execFileSync('git', args, { cwd: folder, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
function newRepository(name) {
  const folder = newFolder(name, { 'app.js': 3 }), git = gitIn(folder);
  git('init', '-q', '-b', 'main');
  for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git('config', key, value);
  git('add', '-A');
  git('commit', '-q', '-m', 'start');
  return { folder, git };
}
const realPath = folder => fs.realpathSync.native(folder); // as git writes it: the temp folder itself can be a link or a short name
const iso = time => new Date(time).toISOString();
// a session with real times: git's own files have them too
function newSession(id, cwd, { agent = 'claude', scratchpad, started = Date.now() } = {}) {
  let calls = 0;
  const send = (event, data = {}, time = Date.now()) => ingest({ ts: iso(time), event, session_id: id, agent, data: { cwd, ...(scratchpad && { scratchpad_dir: scratchpad }), ...data } });
  send('SessionStart', {}, started);
  return {
    send,
    call(tool, input, { run = () => {}, from = Date.now(), to = null, data = {} } = {}) {
      const call = { tool_name: tool, tool_use_id: `${id}-${++calls}`, tool_input: input, ...data };
      send('PreToolUse', call, from);
      run();
      send('PostToolUse', call, to ?? Date.now());
    },
    left: () => sessionLeftBehind(sessions.get(id)),
  };
}
const HOUR = 3600000;
const namesOf = worktrees => worktrees.map(worktree => path.basename(worktree.folder)).sort();

test('a worktree is of the session whose call made it, also when a variable names its folder', async () => {
  const { folder, git } = newRepository('made');
  const maker = newSession('W-maker', folder, { started: Date.now() - HOUR }), other = newSession('W-other', folder, { started: Date.now() - HOUR });
  other.call('Bash', { command: 'git worktree add ../wt-long-ago' }, { from: Date.now() - HOUR, to: Date.now() - HOUR + 1000 });
  maker.call('Bash', { command: 'git worktree add -q -b fix/x "$W"' }, { run: () => git('worktree', 'add', '-q', '-b', 'fix/x', '../wt-made') });
  const visitor = newSession('W-in-it', path.join(ROOT, 'wt-made'), { started: Date.now() + HOUR });
  assert.deepEqual((await visitor.left()).worktrees[0].sessions, ['W-maker', 'W-in-it'], 'the one that made it is first');
  visitor.send('CwdChanged', { cwd: ROOT }, Date.now() + 2 * HOUR);
  const { worktrees } = await maker.left();
  assert.deepEqual(worktrees.map(({ folder: at, branch, changed, notPushed, sessions: ids }) => [path.basename(at), branch, changed, notPushed, ids]), [['wt-made', 'fix/x', 0, 0, ['W-maker']]]);
  assert.deepEqual((await other.left()).worktrees, [], 'its own call ran at another time');
  git('worktree', 'remove', '../wt-made');
  assert.deepEqual((await maker.left()).worktrees, [], 'removed: not left');
});

test('a call that the hook logged late still made its worktree, but not when another call ran then', async () => {
  const { folder, git } = newRepository('late');
  git('worktree', 'add', '-q', '--detach', '../wt-late');
  const madeAt = Math.floor(Date.now() / 1000) * 1000 - 5 * HOUR; // no other test's call ran then
  fs.utimesSync(path.join(folder, '.git', 'worktrees', 'wt-late', 'commondir'), new Date(madeAt), new Date(madeAt));
  const add = { command: 'git worktree add --detach ../wt-late' }, started = madeAt - HOUR;
  const late = newSession('W-late', folder, { started }), later = newSession('W-later', folder, { started });
  late.call('Bash', add, { from: madeAt + 300, to: madeAt + 400 });
  later.call('Bash', add, { from: madeAt + 600, to: madeAt + 700 });
  const has = async session => namesOf((await session.left()).worktrees).includes('wt-late');
  assert.deepEqual([await has(late), await has(later)], [true, false]);
  const during = newSession('W-during', folder, { started });
  during.call('Bash', add, { from: madeAt - 100, to: madeAt + 100 });
  assert.deepEqual([await has(during), await has(late)], [true, false]);
  const starter = newSession('W-starter', folder, { started });
  starter.call('Bash', { command: 'claude -p "git worktree add ../wt-late"' }, { from: madeAt - 5000, to: madeAt + 5000 });
  const { sessions: ids } = (await starter.left()).worktrees.find(each => path.basename(each.folder) === 'wt-late');
  assert.deepEqual(ids, ['W-during', 'W-starter'], 'the call that started that agent ran longer');
});

test('what a worktree holds that is in no other place: changed files and commits not pushed', async () => {
  const { folder, git } = newRepository('unsaved');
  const session = newSession('W-unsaved', folder);
  session.call('Bash', { command: 'git worktree add --detach ../wt-unsaved' }, { run: () => git('worktree', 'add', '-q', '--detach', '../wt-unsaved') });
  const worktree = path.join(ROOT, 'wt-unsaved'), inside = gitIn(worktree);
  fs.writeFileSync(path.join(worktree, 'b.js'), 'b');
  inside('add', '-A');
  inside('commit', '-q', '-m', 'b');
  fs.writeFileSync(path.join(worktree, 'app.js'), 'changed');
  fs.writeFileSync(path.join(worktree, 'new.txt'), 'new');
  const state = async () => { const [{ branch, head, changed, notPushed }] = (await session.left()).worktrees; return { branch, head, changed, notPushed }; };
  assert.deepEqual(await state(), { branch: null, head: inside('rev-parse', 'HEAD'), changed: 2, notPushed: 1 });
  const remote = newFolder('remote.git', {});
  gitIn(remote)('init', '-q', '--bare');
  git('remote', 'add', 'origin', remote);
  inside('push', '-q', 'origin', 'HEAD:refs/heads/b');
  assert.equal((await state()).notPushed, 0);
});

test('a worktree in the scratchpad, in the session\'s folder, or that an agent\'s own tool made', async () => {
  const { folder, git } = newRepository('ways');
  const scratchpad = newFolder('ways-scratchpad', {});
  git('worktree', 'add', '-q', '--detach', path.join(scratchpad, 'wt-scratch'));
  git('worktree', 'add', '-q', '--detach', path.join(ROOT, 'wt-cwd'));
  git('worktree', 'add', '-q', '--detach', path.join(ROOT, 'wt-tool'));
  const elsewhere = newFolder('no-repository', {});
  assert.deepEqual(namesOf((await newSession('W-scratch', elsewhere, { scratchpad }).left()).worktrees), ['wt-scratch'], 'found from the scratchpad alone');
  git('worktree', 'add', '-q', '--detach', path.join(scratchpad, 'demo', 'wt-deep'));
  newSession('W-of-repository', folder, { started: Date.now() + HOUR });
  assert.deepEqual(namesOf((await sessionLeftBehind(sessions.get('W-scratch'))).worktrees), ['wt-deep', 'wt-scratch'], 'deeper: found from a session in its repository');
  assert.deepEqual(namesOf((await newSession('W-cwd', path.join(ROOT, 'wt-cwd'), { started: Date.now() + HOUR }).left()).worktrees), ['wt-cwd']);
  const visits = (id, started) => { const session = newSession(id, folder, { started }); session.call('Bash', { command: 'ls' }, { data: { cwd: path.join(ROOT, 'wt-tool') } }); session.send('Stop'); return session.left(); };
  assert.deepEqual(namesOf((await visits('W-tool', Date.now() - HOUR)).worktrees), ['wt-tool'], 'made while the session ran, and it worked there');
  const before = new Date(Date.now() - 2 * HOUR);
  fs.utimesSync(path.join(folder, '.git', 'worktrees', 'wt-tool', 'commondir'), before, before);
  assert.deepEqual((await visits('W-visitor', Date.now() - HOUR)).worktrees, [], 'made before the session: only visited');
});

test('files the session wrote that git does not track; not those it ignores, of others, or in a worktree or the scratchpad', async () => {
  const { folder, git } = newRepository('untracked');
  const scratchpad = path.join(folder, 'pad');
  const session = newSession('U-files', folder, { scratchpad });
  const write = (name, text = 'x', tool = 'Write') => session.call(tool, { file_path: path.join(folder, name) }, { run: () => { fs.mkdirSync(path.dirname(path.join(folder, name)), { recursive: true }); fs.writeFileSync(path.join(folder, name), text); } });
  write('.gitignore', '*.log\n');
  git('add', '-A');
  git('commit', '-q', '-m', 'ignore');
  write('notes.tmp', 'four');
  write('deep/é b.txt');
  for (const name of ['debug.log', 'app.js', 'pad/in-scratchpad.txt', 'gone.txt']) write(name);
  fs.rmSync(path.join(folder, 'gone.txt'));
  fs.writeFileSync(path.join(folder, 'by-hand.txt'), 'x');
  const { untracked } = await session.left();
  assert.deepEqual(untracked, { count: 2, files: [{ folder: realPath(folder), path: 'deep/é b.txt', bytes: 1 }, { folder: realPath(folder), path: 'notes.tmp', bytes: 4 }] });

  session.call('Bash', { command: 'git worktree add ../wt-files' }, { run: () => git('worktree', 'add', '-q', '--detach', '../wt-files') });
  session.call('Write', { file_path: path.join(ROOT, 'wt-files', 'inside.txt') }, { run: () => fs.writeFileSync(path.join(ROOT, 'wt-files', 'inside.txt'), 'x') });
  const left = await session.left();
  const worktree = left.worktrees.find(each => path.basename(each.folder) === 'wt-files');
  assert.deepEqual([left.untracked.count, worktree.changed], [2, 1], 'a file in a worktree counts there');
});

test('a repository git cannot read: an error, not nothing left, and only for the sessions that worked in it', async () => {
  const { folder } = newRepository('broken'), other = newSession('B-other', newRepository('not-broken').folder);
  const session = newSession('B-broken', folder), config = path.join(folder, '.git', 'config'), text = fs.readFileSync(config);
  session.call('Write', { file_path: path.join(folder, 'new.txt') }, { run: () => fs.writeFileSync(path.join(folder, 'new.txt'), 'x') });
  fs.writeFileSync(config, '[broken\n');
  const { worktrees, worktreesError, untracked } = await session.left();
  assert.deepEqual([worktrees, untracked.count], [[], 0]);
  assert.match(worktreesError, /config/);
  assert.match(untracked.error, /config/);
  const others = await other.left();
  assert.deepEqual([others.worktreesError, others.untracked.error], [undefined, undefined]);
  fs.writeFileSync(config, text);
  const again = await session.left();
  assert.deepEqual([again.worktreesError, again.untracked.error, again.untracked.count], [undefined, undefined, 1]);
});

test('a repository that the log names through a link: each worktree once, and its files', async () => {
  const { folder, git } = newRepository('linked-repository');
  const link = path.join(ROOT, 'link-to-repository');
  fs.symlinkSync(folder, link, 'junction');
  const direct = newSession('K-direct', folder), session = newSession('K-link', link);
  session.call('Bash', { command: 'git worktree add wt-linked' }, { run: () => git('worktree', 'add', '-q', '--detach', 'wt-linked') });
  session.call('Write', { file_path: path.join(link, 'through-link.txt') }, { run: () => fs.writeFileSync(path.join(link, 'through-link.txt'), 'x') });
  session.call('Write', { file_path: path.join(link, 'wt-linked', 'inside.txt') }, { run: () => fs.writeFileSync(path.join(link, 'wt-linked', 'inside.txt'), 'x') });
  direct.send('CwdChanged', { cwd: path.join(link, 'wt-linked') });
  const { worktrees, untracked } = await session.left();
  assert.deepEqual(namesOf(worktrees).filter(name => name === 'wt-linked'), ['wt-linked']);
  assert.deepEqual(untracked.files.map(file => file.path), ['through-link.txt']);
  assert.ok(namesOf((await direct.left()).worktrees).includes('wt-linked'), 'its folder, through the link, is in it');
});

test('all sessions: the scratchpads, the largest first, without the empty ones, and each worktree once', async () => {
  newSession('A-small', ROOT, { scratchpad: newFolder('a-small', { 'x.txt': 10 }) });
  newSession('A-large', ROOT, { scratchpad: newFolder('a-large', { 'x.txt': 90000 }) });
  newSession('A-empty', ROOT, { scratchpad: newFolder('a-empty', {}) });
  const { scratchpads, worktrees } = await allLeftBehind();
  const own = scratchpads.filter(each => each.session.startsWith('A-'));
  assert.deepEqual(own.map(({ session, open, files, bytes }) => [session, open, files, bytes]), [['A-large', false, 1, 90000], ['A-small', false, 1, 10]]);
  const names = namesOf(worktrees);
  assert.ok(names.includes('wt-unsaved') && names.includes('wt-scratch'));
  assert.equal(new Set(names).size, names.length);
});

test('GET /api/sessions/<id>/left-behind', async () => {
  const dataDir = newFolder('data', {}), folder = newFolder('served', { 'x.txt': 7 });
  const day = new Date().toISOString().slice(0, 10);
  fs.mkdirSync(path.join(dataDir, 'sessions', day), { recursive: true });
  for (const [id, scratchpad] of [['has', folder], ['none', path.join(ROOT, 'gone')]]) {
    const event = { ts: new Date().toISOString(), event: 'SessionStart', session_id: id, agent: 'claude', v: 1, data: { session_id: id, cwd: ROOT, scratchpad_dir: scratchpad, hook_event_name: 'SessionStart', source: 'startup' } };
    fs.writeFileSync(path.join(dataDir, 'sessions', day, crypto.createHash('sha256').update(id).digest('hex') + '.jsonl'), JSON.stringify(event) + '\n');
  }
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(__dirname, '..', '..', 'server', 'server.js')], { env: { ...process.env, OBSERVER_DATA_DIR: dataDir, OBSERVER_PORT: String(port) }, stdio: 'ignore', windowsHide: true });
  try {
    const ask = (id, options) => fetch(`http://127.0.0.1:${port}/api/sessions/${id}/left-behind`, options);
    const answer = await waitFor(async () => { const response = await ask('has'); return response.ok && response.json(); }, 8000, child);
    const { path: at, files, bytes, largest } = answer.scratchpad;
    assert.deepEqual([at, files, bytes, largest], [folder, 1, 7, [{ name: 'x.txt', bytes: 7 }]]);
    const nothing = { scratchpad: null, worktrees: [], untracked: { count: 0, files: [] } };
    assert.deepEqual(await (await ask('none')).json(), nothing);
    const all = await (await fetch(`http://127.0.0.1:${port}/api/storage/left-behind`)).json();
    assert.deepEqual([all.scratchpads.map(each => [each.session, each.path, each.bytes]), all.worktrees], [[['has', folder, 7]], []]);
    assert.equal((await fetch(`http://127.0.0.1:${port}/api/storage/left-behind`, { method: 'POST', headers: { Origin: `http://127.0.0.1:${port}` } })).status, 405);
    assert.equal((await ask('unknown')).status, 404);
    assert.equal((await ask('has', { method: 'DELETE', headers: { Origin: `http://127.0.0.1:${port}` } })).status, 405);
    assert.ok(fs.existsSync(path.join(folder, 'x.txt')));
  } finally { await stopProcess(child); }
});
