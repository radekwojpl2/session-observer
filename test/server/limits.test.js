'use strict';
// The usage limits (features/limits): the newest reading of each limit, given through agents/kit/limits.js by this
// process, as a status line script does it, and read from a real server on the same data folder.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'so-limits-'));
process.env.OBSERVER_DATA_DIR = DATA_DIR; // read by building-blocks/config at require

const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { freePort, waitFor, stopProcess } = require('../helpers');
const { noteLimit } = require('../../server/lib/agents/kit/limits');
const { currentLimits } = require('../../server/lib/features/limits/limits-service');

const ROOT = path.join(__dirname, '..', '..');
const LIMITS = path.join(DATA_DIR, 'limits');
const HOUR = 60 * 60 * 1000;
const at = ms => new Date(Date.now() + ms).toISOString();
const reading = (usedPercent, readAt, more = {}) => ({
  agent: 'claude', provider: 'anthropic', id: '5h', windowMinutes: 300, usedPercent, resetsAt: at(HOUR), reached: false,
  source: 'statusLine', readAt, ...more,
});

let port, server;
const env = () => ({ ...process.env, OBSERVER_DATA_DIR: DATA_DIR, OBSERVER_PORT: String(port), OBSERVER_AUTOSTART: '0' });
const getJson = async url => (await fetch(`http://127.0.0.1:${port}${url}`)).json();
async function startServer() {
  server = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env: env(), stdio: 'ignore' });
  await waitFor(async () => (await getJson('/api/health')).ok, 8000, server);
}

before(async () => {
  port = await freePort();
  await startServer();
});
beforeEach(() => fs.rmSync(LIMITS, { recursive: true, force: true }));
after(async () => {
  await stopProcess(server);
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('two sessions report the same limit: the newest reading counts, and an older one read later changes nothing', async () => {
  noteLimit(reading(40, at(-10 * 60000)));
  const newest = reading(55, at(-5 * 60000));
  noteLimit(newest);
  assert.deepEqual(await getJson('/api/limits'), [newest]);
  noteLimit(reading(20, at(-HOUR)));
  assert.deepEqual(await getJson('/api/limits'), [newest]);
});

test('each agent, provider and limit has its own reading', async () => {
  const now = at(0);
  noteLimit(reading(10, now));
  noteLimit(reading(20, now, { id: '7d' }));
  noteLimit(reading(30, now, { agent: 'pi' }));
  noteLimit(reading(140, now, { agent: 'pi', provider: 'openai' }));
  assert.deepEqual((await getJson('/api/limits')).map(limit => limit.usedPercent).sort((a, b) => a - b), [10, 20, 30, 140]);
});

test('a reading of the same window keeps what it does not give; one of the next window starts anew', () => {
  const resetsAt = at(HOUR), oneSecondOff = new Date(Date.parse(resetsAt) + 1000).toISOString();
  const now = () => currentLimits()[0];
  noteLimit(reading(95, at(-5000), { resetsAt, reached: true }));
  noteLimit(reading(null, at(-4000), { resetsAt: oneSecondOff }));
  assert.deepEqual([now().usedPercent, now().reached], [95, true]);
  noteLimit(reading(96, at(-3000), { resetsAt: null }));
  assert.deepEqual([now().usedPercent, now().resetsAt, now().reached], [96, oneSecondOff, true]);
  noteLimit(reading(1, at(-2000), { resetsAt: at(6 * HOUR) }));
  assert.deepEqual([now().usedPercent, now().reached], [1, false]);
});

test('after the reset time the used value is not known, and the limit no longer stops the agent', () => {
  const now = Date.now();
  noteLimit(reading(90, at(-HOUR), { reached: true, resetsAt: new Date(now + 1000).toISOString() }));
  assert.equal(currentLimits(now)[0].usedPercent, 90);
  assert.equal(currentLimits(now)[0].reached, true);
  const [reset] = currentLimits(now + 1000);
  assert.equal(reset.usedPercent, null);
  assert.equal(reset.reached, false);
});

test('with no reset time, a reading counts for a day', () => {
  const now = Date.now();
  noteLimit(reading(null, new Date(now).toISOString(), { reached: true, resetsAt: null }));
  assert.equal(currentLimits(now + 23 * HOUR)[0].reached, true);
  assert.equal(currentLimits(now + 24 * HOUR)[0].reached, false);
});

test('the readings are still there after the server starts again', async () => {
  const weekly = reading(70, at(-HOUR), { id: '7d', windowMinutes: 10080 });
  noteLimit(weekly);
  await stopProcess(server);
  await startServer();
  assert.deepEqual(await getJson('/api/limits'), [weekly]);
});

test('only the known fields are saved; what is no reading, or a broken file, is left out', async () => {
  const good = reading(5, at(0));
  noteLimit({ ...good, email: 'someone@example.com', account_id: 'acc-1' });
  noteLimit(reading(5, 'not a time', { id: 'bad-time' }));
  noteLimit(reading(5, at(0), { id: 'bad-source', source: 'guess' }));
  const [file, ...others] = fs.readdirSync(LIMITS);
  assert.equal(others.length, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(LIMITS, file), 'utf8')), good);
  fs.writeFileSync(path.join(LIMITS, 'broken.json'), '{"agent":');
  assert.deepEqual(await getJson('/api/limits'), [good]);
});

test('a new reading reaches the open pages and does not wake a quiet session', async () => {
  const hook = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'hook.js'), 'SessionStart'],
    { input: JSON.stringify({ session_id: 'quiet', cwd: '/tmp/proj' }), env: env(), timeout: 30000 });
  assert.equal(hook.status, 0);
  const session = async () => (await getJson('/api/sessions')).find(({ id }) => id === 'quiet');
  const quiet = await waitFor(session);

  const stop = new AbortController();
  const stream = await fetch(`http://127.0.0.1:${port}/api/stream`, { signal: stop.signal });
  const limit = reading(33, at(0));
  let text = '';
  const reads = (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of stream.body) text += decoder.decode(chunk, { stream: true });
  })().catch(() => {}); // aborted below
  try {
    noteLimit(limit);
    const sent = await waitFor(() => text.split('\n\n').find(message => message.includes('event: limits\n') && message.includes('"usedPercent":33')));
    assert.deepEqual(JSON.parse(/^data: (.*)$/m.exec(sent)[1]), { limits: [limit] });
  } finally {
    stop.abort();
    await reads;
  }
  const { last, eventCount, busy } = await session();
  assert.deepEqual({ last, eventCount, busy }, { last: quiet.last, eventCount: quiet.eventCount, busy: quiet.busy });
});
