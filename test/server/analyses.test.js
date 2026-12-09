'use strict';
// The reports agents send back after analysing a session (features/analyses): sent with PUT from the agent's curl,
// listed and shown by the dashboard in a sandbox, removed with the session.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { freePort, waitFor, stopProcess } = require('../helpers');
const { sessionLogPath, sessionLogKey } = require('../../server/lib/building-blocks/session-logs');

const SERVER = path.join(__dirname, '..', '..', 'server', 'server.js');
const SESSION = 'analysed-session';
const REPORT = '<!DOCTYPE html><html><head><title>Report</title></head><body><a href="http://127.0.0.1:4779/?layout=route#session=x&turn=1">T1</a>'
  + '<a href="http://localhost:4777/#session=x">x</a><a href="https://example.com/">elsewhere</a></body></html>';
// as the dashboard shows it: links to a dashboard on this machine, whatever its port, open this one, in its window
const SHOWN = '<!DOCTYPE html><html><head><base target="_top"><title>Report</title></head><body><a href="/?layout=route#session=x&turn=1">T1</a>'
  + '<a href="/#session=x">x</a><a href="https://example.com/">elsewhere</a></body></html>';

async function startServer() {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-analyses-'));
  const ts = new Date().toISOString();
  const file = sessionLogPath(path.join(dataDir, 'sessions'), SESSION, ts);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ ts, event: 'SessionStart', session_id: SESSION, data: { cwd: dataDir } }) + '\n');
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, [SERVER], {
    env: { ...process.env, OBSERVER_DATA_DIR: dataDir, OBSERVER_PORT: String(port) }, stdio: ['ignore', 'ignore', 'pipe'],
  });
  await waitFor(async () => (await fetch(base + '/api/sessions')).ok && (await (await fetch(base + '/api/sessions')).json()).length === 1, 8000, proc);
  const reports = (kind = '') => `${base}/api/sessions/${SESSION}/analyses${kind ? '/' + kind : ''}`;
  const send = (kind, body, headers = { Origin: base }) => fetch(reports(kind), { method: 'PUT', headers: { 'Content-Type': 'text/html', ...headers }, body });
  return { dataDir, base, proc, reports, send, stop: () => stopProcess(proc) };
}

test('an agent sends a report, and the dashboard lists it and shows it in a sandbox', async () => {
  const server = await startServer();
  try {
    const sent = await server.send('turn-8', REPORT);
    assert.equal(sent.status, 201);
    const answer = await sent.json();
    assert.equal(answer.view, `${server.base}/?layout=analyze#session=${SESSION}&report=turn-8`);

    const list = await (await fetch(server.reports())).json();
    assert.deepEqual(list.map(report => report.kind), ['turn-8']);
    // Home lists every session's reports, each with its session
    const everyReport = await (await fetch(server.base + '/api/analyses')).json();
    assert.deepEqual(everyReport.map(({ sessionId, kind }) => ({ sessionId, kind })), [{ sessionId: SESSION, kind: 'turn-8' }]);

    const shown = await fetch(server.reports('turn-8'));
    assert.equal(shown.status, 200);
    const policy = shown.headers.get('content-security-policy');
    assert.match(policy, /^sandbox allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation;/);
    assert.match(policy, /default-src 'none'/);
    assert.doesNotMatch(policy, /allow-scripts|allow-same-origin/);
    assert.equal(shown.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.equal(await shown.text(), SHOWN);

    // a second report of the same kind replaces the first
    await server.send('turn-8', REPORT.replace('T1', 'T2'));
    assert.match(await (await fetch(server.reports('turn-8'))).text(), /T2/);
    assert.equal((await (await fetch(server.reports())).json()).length, 1);
    // when to compact: a report of its own, beside the others
    assert.equal((await server.send('context', REPORT)).status, 201);
    assert.deepEqual((await (await fetch(server.reports())).json()).map(report => report.kind).sort(), ['context', 'turn-8']);
    await fetch(server.reports('context'), { method: 'DELETE', headers: { Origin: server.base } });

    // the dashboard page may frame it
    assert.match((await fetch(server.base + '/')).headers.get('content-security-policy'), /frame-src 'self'/);
  } finally {
    await server.stop();
  }
});

test('a report is refused without this server\'s Origin, for an unknown session, an unknown kind, or past its size', async () => {
  const server = await startServer();
  try {
    assert.equal((await server.send('session', REPORT, {})).status, 403, 'no Origin');
    assert.equal((await server.send('session', REPORT, { Origin: 'http://evil.example' })).status, 403, 'a foreign Origin');
    assert.equal((await server.send('notes', REPORT)).status, 400, 'an unknown kind');
    assert.equal((await server.send('session', '  ')).status, 400, 'an empty body');
    assert.equal((await server.send('session', 'x'.repeat(2 * 1024 * 1024 + 1))).status, 413, 'too large');
    const unknown = await fetch(`${server.base}/api/sessions/nobody/analyses/session`, { method: 'PUT', headers: { Origin: server.base }, body: REPORT });
    assert.equal(unknown.status, 404);
    assert.deepEqual(await (await fetch(server.reports())).json(), []);
  } finally {
    await server.stop();
  }
});

test('a report is removed on its own, and with its session', async () => {
  const server = await startServer();
  try {
    await server.send('session', REPORT);
    await server.send('compaction-1', REPORT);
    const removed = await fetch(server.reports('compaction-1'), { method: 'DELETE', headers: { Origin: server.base } });
    assert.equal(removed.status, 200);
    assert.equal((await fetch(server.reports('compaction-1'))).status, 404);
    assert.deepEqual((await (await fetch(server.reports())).json()).map(report => report.kind), ['session']);
    // the session's folder goes with its last report
    await fetch(server.reports('session'), { method: 'DELETE', headers: { Origin: server.base } });
    assert.equal(fs.existsSync(path.join(server.dataDir, 'analyses', sessionLogKey(SESSION))), false);
    await server.send('session', REPORT);

    const deleted = await fetch(`${server.base}/api/sessions/${SESSION}`, { method: 'DELETE', headers: { Origin: server.base } });
    assert.equal(deleted.status, 200);
    assert.equal(fs.existsSync(path.join(server.dataDir, 'analyses', sessionLogKey(SESSION))), false);
    assert.deepEqual(await (await fetch(server.base + '/api/analyses')).json(), []);
  } finally {
    await server.stop();
  }
});
