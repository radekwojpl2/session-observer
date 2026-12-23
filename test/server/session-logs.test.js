'use strict';
// The day-folder event log: a session's one file, the loaded window of days, the former combined log.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { FileTail } = require('../../server/lib/building-blocks/file-tail');
const {
  sessionLogPath, sessionLogForAppend, addDays, today, filesOfSession,
} = require('../../server/lib/building-blocks/session-logs');

const SERVER = path.join(__dirname, '..', '..', 'server', 'server.js');
const tempDir = prefix => fs.mkdtempSync(path.join(os.tmpdir(), prefix));
const lines = file => fs.readFileSync(file, 'utf8').trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
const writeEvents = (file, events) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, events.map(event => JSON.stringify(event) + '\n').join(''));
};
const at = (day, time = '10:00:00') => `${day}T${time}.000Z`;

test('a session keeps one file: its first event of a new day moves the file into that day', () => {
  const dir = tempDir('so-move-');
  const sessionDirectory = path.join(dir, 'sessions');
  try {
    const earlier = sessionLogPath(sessionDirectory, 'a', at('2026-01-01'));
    writeEvents(earlier, [{ ts: at('2026-01-01'), session_id: 'a', event: 'SessionStart' }]);
    const target = sessionLogForAppend(sessionDirectory, 'a', at('2026-01-03'));
    assert.equal(target, sessionLogPath(sessionDirectory, 'a', at('2026-01-03')));
    assert.deepEqual(filesOfSession(sessionDirectory, 'a'), [target]);
    assert.equal(fs.existsSync(path.dirname(earlier)), false, 'the emptied day folder is removed');
    assert.equal(lines(target).length, 1);
    assert.equal(sessionLogForAppend(sessionDirectory, 'a', at('2026-01-03', '11:00:00')), target);
    assert.equal(sessionLogForAppend(sessionDirectory, 'new', at('2026-01-03')), sessionLogPath(sessionDirectory, 'new', at('2026-01-03')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('file tail reports stable byte offsets for complete lines across partial writes', () => {
  const dir = tempDir('so-tail-');
  const file = path.join(dir, 'events.jsonl');
  const tail = new FileTail(file);
  try {
    fs.writeFileSync(file, '{"text":"café"}');
    assert.deepEqual(tail.readNewRecords(), []);
    fs.appendFileSync(file, '\n{"next":true}\n');
    assert.deepEqual(tail.readNewRecords(), [
      { line: '{"text":"café"}', offset: 0 },
      { line: '{"next":true}', offset: Buffer.byteLength('{"text":"café"}\n') },
    ]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------- the server ----------
function freePort() {
  return new Promise(resolve => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => { const { port } = probe.address(); probe.close(() => resolve(port)); });
  });
}

async function waitFor(check, ms = 8000) {
  const end = Date.now() + ms;
  for (;;) {
    try { const value = await check(); if (value) return value; } catch { /* not yet */ }
    if (Date.now() > end) throw new Error('timed out');
    await new Promise(resolve => setTimeout(resolve, 100));
  }
}

async function startServer(dataDir, env = {}) {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, [SERVER], {
    env: { ...process.env, OBSERVER_DATA_DIR: dataDir, OBSERVER_PORT: String(port), ...env }, stdio: ['ignore', 'ignore', 'pipe'],
  });
  let stderr = '';
  proc.stderr.on('data', chunk => { stderr += chunk; });
  await waitFor(async () => (await fetch(base + '/api/health')).ok);
  const stop = async () => {
    if (proc.exitCode != null || proc.signalCode != null) return;
    const stopped = new Promise(resolve => proc.once('exit', resolve));
    proc.kill();
    await stopped;
  };
  const getJson = async route => (await fetch(base + route)).json();
  const sessionIds = async () => (await getJson('/api/sessions')).map(session => session.id).sort();
  return { proc, base, stop, getJson, sessionIds, stderr: () => stderr };
}

test('the server follows a session file the hook moves into a new day, without reading it twice', async () => {
  const dataDir = tempDir('so-follow-');
  const sessionDirectory = path.join(dataDir, 'sessions');
  const yesterday = addDays(today(), -1);
  writeEvents(sessionLogPath(sessionDirectory, 'mover', at(yesterday)), [{ ts: at(yesterday), event: 'SessionStart', session_id: 'mover', data: {} }]);
  const server = await startServer(dataDir);
  try {
    assert.equal((await server.getJson('/api/events?session=mover')).length, 1);
    const now = new Date().toISOString();
    writeEvents(sessionLogForAppend(sessionDirectory, 'mover', now), [{ ts: now, event: 'UserPromptSubmit', session_id: 'mover', data: { prompt: 'next day' } }]);
    await waitFor(async () => (await server.getJson('/api/events?session=mover')).length >= 2);
    await new Promise(resolve => setTimeout(resolve, 900)); // a few more polls
    assert.deepEqual((await server.getJson('/api/events?session=mover')).map(event => event.event), ['SessionStart', 'UserPromptSubmit']);
  } finally {
    await server.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('the server loads recent days at start, a split session whole, and older days when asked', async () => {
  const dataDir = tempDir('so-window-');
  const sessionDirectory = path.join(dataDir, 'sessions');
  const day = offset => addDays(today(), offset);
  // old: only 10 days ago; long: split over 10 days ago and today, as two hooks of a new session can at midnight; recent: today
  writeEvents(sessionLogPath(sessionDirectory, 'old', at(day(-10))), [{ ts: at(day(-10)), event: 'SessionStart', session_id: 'old', data: {} }]);
  writeEvents(sessionLogPath(sessionDirectory, 'long', at(day(-10))), [{ ts: at(day(-10)), event: 'SessionStart', session_id: 'long', data: {} }]);
  writeEvents(sessionLogPath(sessionDirectory, 'long', at(day(0))), [{ ts: at(day(0), '00:00:01'), event: 'UserPromptSubmit', session_id: 'long', data: { prompt: 'hi' } }]);
  writeEvents(sessionLogPath(sessionDirectory, 'recent', at(day(0))), [{ ts: at(day(0), '00:00:02'), event: 'SessionStart', session_id: 'recent', data: {} }]);
  const server = await startServer(dataDir, { OBSERVER_LOAD_DAYS: '3' });
  try {
    assert.deepEqual(await server.sessionIds(), ['long', 'recent']);
    assert.deepEqual((await server.getJson('/api/events?session=long')).map(event => event.event), ['SessionStart', 'UserPromptSubmit']);
    assert.deepEqual(await server.getJson('/api/history'), { loadedFrom: day(-2), olderDays: 1, loadDays: 3 });

    const response = await fetch(server.base + '/api/history/older', { method: 'POST', headers: { Origin: server.base } });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { loadedFrom: day(-10), olderDays: 0, loadDays: 3 });
    assert.deepEqual(await server.sessionIds(), ['long', 'old', 'recent']);
    assert.equal((await server.getJson('/api/events?session=long')).length, 2, 'the long session is not read twice');
  } finally {
    await server.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('the former combined log is left alone with a warning, and Clear log removes it', async () => {
  const dataDir = tempDir('so-former-log-');
  const formerLog = path.join(dataDir, 'events.jsonl');
  writeEvents(formerLog, [{ ts: new Date().toISOString(), event: 'SessionStart', session_id: 'old-hook', data: {} }]);
  let server = await startServer(dataDir);
  try {
    await waitFor(() => /no longer imports the former .*events[.]jsonl; install version 0[.]34[.]0 first/.test(server.stderr()));
    assert.deepEqual(await server.sessionIds(), [], 'it is not imported');
    assert.equal(lines(formerLog).length, 1, 'its history is kept on disk');

    const response = await fetch(server.base + '/api/clear', { method: 'POST', headers: { Origin: server.base } });
    assert.equal(response.status, 200);
    assert.equal(fs.existsSync(formerLog), false);
    await server.stop();
    server = await startServer(dataDir);
    await server.stop();
    assert.doesNotMatch(server.stderr(), /no longer imports/);
  } finally {
    await server.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('the tag an earlier version left on an imported line is not shown', async () => {
  const dataDir = tempDir('so-tagged-');
  const ts = new Date().toISOString();
  writeEvents(sessionLogPath(path.join(dataDir, 'sessions'), 'imported', ts), [
    { ts, event: 'SessionStart', session_id: 'imported', data: {}, _observer_migrated: 'events.1700000000000.migrating:0' },
  ]);
  const server = await startServer(dataDir);
  try {
    const events = await server.getJson('/api/events?session=imported');
    assert.equal(events.length, 1);
    assert.equal('_observer_migrated' in events[0], false);
  } finally {
    await server.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});

test('the server keeps running when the sessions folder disappears', async () => {
  const dataDir = tempDir('so-missing-');
  const server = await startServer(dataDir);
  try {
    fs.rmSync(path.join(dataDir, 'sessions'), { recursive: true, force: true });
    await new Promise(resolve => setTimeout(resolve, 1000));
    assert.equal(server.proc.exitCode, null);
    assert.ok((await fetch(server.base + '/api/health')).ok);
  } finally {
    await server.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
