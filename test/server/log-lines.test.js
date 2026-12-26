'use strict';
// The lines of a session's log (server/lib/features/event-log/log-lines.js): a bad one is left out, and never stops the
// server.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { freePort, waitFor, stopProcess } = require('../helpers');
const { parseLogLine } = require('../../server/lib/features/event-log/log-lines');

const logged = (event, data = {}, sessionId = 's1') => ({ ts: new Date().toISOString(), event, session_id: sessionId, agent: 'claude', v: 1, data: { session_id: sessionId, hook_event_name: event, cwd: '/tmp/x', ...data } });
const parse = event => parseLogLine(JSON.stringify(event));

test('a line the hook wrote is read as it is, without the tags of earlier versions', () => {
  const event = logged('PreToolUse', { tool_name: 'Read', tool_input: { file_path: 'a.js' }, not_in_the_contract: [1] });
  assert.deepEqual(parse(event), event);
  assert.deepEqual(parse({ ...event, _observer_migrated: true }), event);
  const { agent: _agent, v: _v, ...earlier } = event;
  assert.deepEqual(parse(earlier), earlier, 'a line of an earlier version, without agent and version');
});

test('a line without a time, a name, a session or data is left out, and so is a required field of a wrong type', () => {
  for (const line of ['', '{"ts":', 'null', '[]', '5']) assert.equal(parseLogLine(line), null, line);
  const event = logged('PreToolUse', { tool_name: 'Read' });
  for (const wrong of [{ ts: 5 }, { ts: 'yesterday' }, { event: null }, { session_id: 7 }, { data: 'text' }, { data: { tool_name: 5 } }]) {
    assert.equal(parse({ ...event, ...wrong }), null, JSON.stringify(wrong));
  }
});

test('an optional field of a wrong type is left out, and the event stays', () => {
  const { data, pid } = parse({ ...logged('PreToolUse', { tool_name: 'Read', cwd: 5, agent_id: {} }), pid: 'x' });
  assert.equal(data.tool_name, 'Read');
  assert.deepEqual([data.cwd, data.agent_id, pid], [undefined, undefined, undefined]);
});

test('the server starts, and shows the other events, with bad lines in the log', async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'so-log-lines-'));
  const folder = path.join(dataDir, 'sessions', new Date().toISOString().slice(0, 10));
  fs.mkdirSync(folder, { recursive: true });
  const write = (sessionId, events) => fs.appendFileSync(path.join(folder, crypto.createHash('sha256').update(sessionId).digest('hex') + '.jsonl'), events.map(event => JSON.stringify(event) + '\n').join(''));
  write('s1', [logged('UserPromptSubmit', { prompt: 'hello' }), logged('PreToolUse', { tool_name: 5 }), logged('PostToolBatch', { tool_name: 5 }), logged('Stop')]);
  const port = await freePort();
  const server = spawn(process.execPath, [path.join(__dirname, '../../server/server.js')], { env: { ...process.env, OBSERVER_DATA_DIR: dataDir, OBSERVER_PORT: String(port) }, stdio: 'ignore' });
  try {
    const eventsOf = async sessionId => (await (await fetch(`http://127.0.0.1:${port}/api/events?session=${sessionId}`)).json()).map(({ event }) => event);
    assert.deepEqual(await waitFor(() => eventsOf('s1'), 8000, server), ['UserPromptSubmit', 'PostToolBatch', 'Stop']);
    write('s2', [logged('PreToolUse', { tool_name: 5 }, 's2'), logged('Stop', {}, 's2')]); // and while it runs
    assert.deepEqual(await waitFor(async () => { const events = await eventsOf('s2'); return events.length && events; }, 8000, server), ['Stop']);
  } finally {
    await stopProcess(server);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
