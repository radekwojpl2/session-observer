// What a session left on disk (server/lib/features/left-behind): its scratchpad folder, measured, through the service
// and through a real server's GET /api/sessions/<id>/left-behind.
// Run with `node --test test/server/left-behind.test.js`.
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { freePort, waitFor, stopProcess } = require('../helpers');
const { ingest, sessions, sessionSummary } = require('../../server/lib/features/sessions/sessions');
const { sessionLeftBehind } = require('../../server/lib/features/left-behind/left-behind-service');
const { measureFolder } = require('../../server/lib/features/left-behind/left-behind-repository');

const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'so-left-behind-'));
after(() => fs.rmSync(ROOT, { recursive: true, force: true }));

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
  assert.deepEqual(await sessionLeftBehind(sessions.get('L-full')), {
    path: folder, files: 7, bytes: 450, lastChange: newest.toISOString(),
    largest: [{ name: 'wt/', bytes: 300 }, { name: 'five.txt', bytes: 50 }, { name: 'four.txt', bytes: 40 }, { name: 'three.txt', bytes: 30 }, { name: 'two.txt', bytes: 20 }],
  });
});

test('no folder, a file in its place, or a folder that is not a full path: {}', async () => {
  const file = path.join(newFolder('file', { 'x.txt': 1 }), 'x.txt');
  for (const [id, scratchpad] of [['L-gone', path.join(ROOT, 'gone')], ['L-file', file], ['L-relative', 'scratchpad'], ['L-none', undefined]]) {
    startSession(id, 'claude', scratchpad);
    assert.deepEqual(await sessionLeftBehind(sessions.get(id)), {}, id);
  }
});

test('another agent reports no folder', async () => {
  startSession('L-codex', 'codex', newFolder('codex', { 'x.txt': 1 }));
  assert.equal(sessions.get('L-codex').scratchpad, null);
  assert.deepEqual(await sessionLeftBehind(sessions.get('L-codex')), {});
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
    assert.deepEqual([answer.path, answer.files, answer.bytes, answer.largest], [folder, 1, 7, [{ name: 'x.txt', bytes: 7 }]]);
    assert.deepEqual(await (await ask('none')).json(), {});
    assert.equal((await ask('unknown')).status, 404);
    assert.equal((await ask('has', { method: 'DELETE', headers: { Origin: `http://127.0.0.1:${port}` } })).status, 405);
    assert.ok(fs.existsSync(path.join(folder, 'x.txt')));
  } finally { await stopProcess(child); }
});
