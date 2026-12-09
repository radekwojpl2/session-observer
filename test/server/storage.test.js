'use strict';
// Storage and retention, through a real server on a data folder of the test's own: what the folder holds, removing the
// day folders before a day (pinned sessions stay, a session's reports and context window go with it), and
// OBSERVER_KEEP_DAYS at start.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort, waitFor, stopProcess } = require('../helpers');
const { sessionLogKey, today, addDays } = require('../../server/lib/building-blocks/session-logs');

const SERVER = path.join(__dirname, '..', '..', 'server', 'server.js');
const servers = [];
after(async () => { for (const server of servers) await stopProcess(server); });

// a data folder with one session per day given: { id, day, agent }
function dataFolder(sessionsToWrite, pinned = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-storage-'));
  for (const { id, day, agent } of sessionsToWrite) {
    const folder = path.join(dir, 'sessions', day);
    fs.mkdirSync(folder, { recursive: true });
    const ts = day + 'T12:00:00.000Z';
    const lines = [
      { ts, event: 'SessionStart', session_id: id, ...(agent && { agent }), v: 1, data: { session_id: id, cwd: '/work' } },
      { ts, event: 'UserPromptSubmit', session_id: id, ...(agent && { agent }), v: 1, data: { prompt: 'hello ' + id } },
    ];
    fs.writeFileSync(path.join(folder, sessionLogKey(id) + '.jsonl'), lines.map(line => JSON.stringify(line)).join('\n') + '\n');
  }
  fs.writeFileSync(path.join(dir, 'pins.json'), JSON.stringify(pinned));
  fs.writeFileSync(path.join(dir, 'events.sqlite'), 'x'.repeat(1000)); // left by an older version
  return dir;
}

async function startServer(dataDir, extraEnv = {}) {
  const port = await freePort();
  const env = { ...process.env, OBSERVER_DATA_DIR: dataDir, OBSERVER_PORT: String(port), OBSERVER_AUTOSTART: '0', OBSERVER_LOAD_DAYS: '0', ...extraEnv };
  const server = spawn(process.execPath, [SERVER], { env, stdio: 'ignore' });
  servers.push(server);
  const base = `http://127.0.0.1:${port}`;
  await waitFor(async () => (await (await fetch(base + '/api/health')).json()).ok, 8000, server);
  return base;
}

const day = back => addDays(today(), -back);
const sessionIds = async base => (await (await fetch(base + '/api/sessions')).json()).map(session => session.id).sort();

test('the storage report lists the days, the agents, the files older versions left, and where the agents keep sessions', async () => {
  const dir = dataFolder([{ id: 'old-a', day: day(40) }, { id: 'new-b', day: day(1), agent: 'codex' }]);
  const base = await startServer(dir);
  const storage = await (await fetch(base + '/api/storage')).json();
  assert.equal(storage.dataDir, dir);
  assert.equal(storage.keepDays, 0);
  assert.equal(storage.keptFrom, null);
  assert.deepEqual(storage.days.map(entry => [entry.day, entry.sessions]), [[day(40), 1], [day(1), 1]]);
  assert.deepEqual(storage.agents.map(entry => entry.agent).sort(), ['claude', 'codex']);
  assert.ok(storage.days.every(entry => entry.bytes > 0));
  assert.deepEqual(storage.other.find(entry => entry.name === 'events.sqlite'), { name: 'events.sqlite', bytes: 1000, files: 1 });
  assert.ok(Array.isArray(storage.locations));
});

test('deleting the days before a day removes those sessions, their reports and context windows, and keeps pinned ones', async () => {
  const dir = dataFolder([
    { id: 'old-a', day: day(40) }, { id: 'old-pinned', day: day(40) }, { id: 'mid-c', day: day(20) }, { id: 'new-d', day: day(2) },
  ], ['old-pinned']);
  for (const id of ['old-a', 'new-d']) {
    fs.mkdirSync(path.join(dir, 'analyses', sessionLogKey(id)), { recursive: true });
    fs.writeFileSync(path.join(dir, 'analyses', sessionLogKey(id), 'session.html'), '<p>report</p>');
    fs.writeFileSync(path.join(dir, 'analyses', sessionLogKey(id), 'session-id'), id);
  }
  fs.mkdirSync(path.join(dir, 'context-windows'));
  fs.writeFileSync(path.join(dir, 'context-windows', sessionLogKey('old-a') + '.json'), '{"model":"m","window":1}');
  const base = await startServer(dir);
  assert.deepEqual(await sessionIds(base), ['mid-c', 'new-d', 'old-a', 'old-pinned']);

  const refused = await fetch(base + '/api/storage/delete-before?day=' + addDays(today(), 1), { method: 'POST', headers: { Origin: base } });
  assert.equal(refused.status, 400, 'a day after today is refused');
  assert.equal((await fetch(base + '/api/storage/delete-before?day=soon', { method: 'POST', headers: { Origin: base } })).status, 400);

  const result = await (await fetch(base + '/api/storage/delete-before?day=' + day(10), { method: 'POST', headers: { Origin: base } })).json();
  assert.equal((await fetch(base + '/api/storage/delete-before?day=' + day(10), { method: 'POST' })).status, 403, 'no Origin: refused');
  assert.equal(result.sessions, 2);
  assert.equal(result.keptPinned, 1);
  assert.equal(result.days, 1, "the 20-day-old folder is emptied; the 40-day-old one keeps the pinned session's file");
  assert.ok(result.bytes > 0);
  assert.deepEqual(await sessionIds(base), ['new-d', 'old-pinned']);
  assert.ok(fs.existsSync(path.join(dir, 'sessions', day(40), sessionLogKey('old-pinned') + '.jsonl')));
  assert.ok(!fs.existsSync(path.join(dir, 'sessions', day(20))));
  assert.ok(!fs.existsSync(path.join(dir, 'analyses', sessionLogKey('old-a'))), "the removed session's reports go");
  assert.ok(fs.existsSync(path.join(dir, 'analyses', sessionLogKey('new-d'))), "a kept session's reports stay");
  assert.ok(!fs.existsSync(path.join(dir, 'context-windows', sessionLogKey('old-a') + '.json')));
});

test('OBSERVER_KEEP_DAYS removes the older days at start, before they are read, and keeps pinned sessions', async () => {
  const dir = dataFolder([{ id: 'old-a', day: day(40) }, { id: 'old-pinned', day: day(40) }, { id: 'new-b', day: day(3) }], ['old-pinned']);
  const base = await startServer(dir, { OBSERVER_KEEP_DAYS: '30' });
  assert.deepEqual(await sessionIds(base), ['new-b', 'old-pinned']);
  const storage = await (await fetch(base + '/api/storage')).json();
  assert.equal(storage.keepDays, 30);
  assert.equal(storage.keptFrom, addDays(today(), -29));
  assert.ok(!fs.existsSync(path.join(dir, 'sessions', day(40), sessionLogKey('old-a') + '.jsonl')));
});
