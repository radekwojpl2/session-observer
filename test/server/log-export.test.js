'use strict';
// A session's export from its log files runs in a process of its own (features/export/log-export.js): requests that
// come while one runs share it, and a small answer is kept while the session has not changed.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'so-log-export-'));
process.env.OBSERVER_DATA_DIR = DATA_DIR; // (the export's process reads its log from there)
const { exportFromLogProcess } = require('../../server/lib/features/export/log-export');

after(() => fs.rmSync(DATA_DIR, { recursive: true, force: true }));

function logSession(sessionId) {
  const day = new Date().toISOString().slice(0, 10);
  const folder = path.join(DATA_DIR, 'sessions', day);
  fs.mkdirSync(folder, { recursive: true });
  const line = (event, data = {}) => JSON.stringify({ ts: new Date().toISOString(), event, session_id: sessionId, agent: 'claude', v: 1, data: { session_id: sessionId, cwd: '/tmp/x', hook_event_name: event, ...data } });
  fs.writeFileSync(path.join(folder, crypto.createHash('sha256').update(sessionId).digest('hex') + '.jsonl'),
    [line('SessionStart', { source: 'startup' }), line('UserPromptSubmit', { prompt: 'hello' }), line('Stop')].join('\n') + '\n');
}

test('requests for the same export while it runs share one process, and its answer is kept for the same version', async () => {
  logSession('shared');
  const first = exportFromLogProcess('shared', 'turns=0', 'v1');
  assert.equal(exportFromLogProcess('shared', 'turns=0', 'v1'), first, 'the second request waits for the first one\'s process');
  const answer = await first;
  assert.equal(answer.status, 200);
  assert.equal(answer.document.id, 'shared');
  assert.equal(await exportFromLogProcess('shared', 'turns=0', 'v1'), answer, 'nothing changed: no new process');
  const changed = await exportFromLogProcess('shared', 'turns=0', 'v2');
  assert.notEqual(changed, answer, 'the session changed: read again');
  assert.equal(changed.status, 200);
});

test('a session the server has not loaded (no version) is read again each time', async () => {
  logSession('unloaded');
  const answer = await exportFromLogProcess('unloaded', 'turns=0');
  assert.equal(answer.status, 200);
  assert.notEqual(await exportFromLogProcess('unloaded', 'turns=0'), answer);
});

test('an unknown session answers 404, and that answer is not kept', async () => {
  const answer = await exportFromLogProcess('never-logged', 'turns=0', 'v1');
  assert.equal(answer.status, 404);
  assert.notEqual(await exportFromLogProcess('never-logged', 'turns=0', 'v1'), answer);
});
