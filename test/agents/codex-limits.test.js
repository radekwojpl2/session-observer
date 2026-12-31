'use strict';
// The usage limits of Codex (agents/codex/limits.js), from the token_count rows of a session file, through the real hook
// and server. No recorded session has a ChatGPT plan's values yet: the rows follow codex-rs/protocol/src/protocol.rs.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { freePort, waitFor, stopProcess } = require('../helpers');

const ROOT = path.join(__dirname, '..', '..');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'so-codex-limits-'));
const inSeconds = Math.floor(Date.now() / 1000) + 3600, inDays = inSeconds + 3 * 86400;
const iso = seconds => new Date(seconds * 1000).toISOString();

let port, server, sessions = 0;
const env = () => ({ ...process.env, OBSERVER_DATA_DIR: DATA_DIR, OBSERVER_PORT: String(port), OBSERVER_AUTOSTART: '0' });
const getJson = async url => (await fetch(`http://127.0.0.1:${port}${url}`)).json();
const limits = async () => (await getJson('/api/limits')).sort((a, b) => a.id.localeCompare(b.id));

const NONE = { limit_id: 'codex', limit_name: null, primary: null, secondary: null, credits: { has_credits: false, unlimited: false, balance: null }, individual_limit: null, plan_type: null, rate_limit_reached_type: null };
const window = (used, minutes, resetsAt) => ({ used_percent: used, window_minutes: minutes, resets_at: resetsAt });
// a session whose file has these rate_limits, one row each; resolves once the server has read them all
async function sessionWith(...reports) {
  const id = `codex-${++sessions}`, rollout = path.join(DATA_DIR, `${id}.jsonl`);
  const rows = [
    { type: 'turn_context', payload: { turn_id: 't1', model: 'gpt-5-codex' } },
    ...reports.map(rateLimits => ({ type: 'event_msg', payload: { type: 'token_count', info: null, rate_limits: rateLimits } })),
    { type: 'turn_context', payload: { turn_id: 't2', model: 'gpt-5-codex', effort: 'low' } },
  ];
  fs.writeFileSync(rollout, rows.map((row, index) => JSON.stringify({ timestamp: new Date(Date.now() + index).toISOString(), ...row }) + '\n').join(''));
  const hook = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'hook.js'), 'UserPromptSubmit', '--agent', 'codex'],
    { input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: id, cwd: '/work', transcript_path: rollout, prompt: 'go' }), env: env(), timeout: 30000 });
  assert.equal(hook.status, 0);
  await waitFor(async () => (await getJson('/api/sessions')).find(session => session.id === id)?.effort === 'low');
}

before(async () => {
  port = await freePort();
  server = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env: env(), stdio: 'ignore' });
  await waitFor(async () => (await getJson('/api/health')).ok, 8000, server);
});
beforeEach(() => fs.rmSync(path.join(DATA_DIR, 'limits'), { recursive: true, force: true }));
after(async () => {
  await stopProcess(server);
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('both windows of the last row become the 5-hour and the weekly limit', async () => {
  await sessionWith({ ...NONE, primary: window(5, 300, inSeconds) }, { ...NONE, primary: window(12, 300, inSeconds), secondary: window(30, 10080, inDays), plan_type: 'plus' });
  const [fiveHour, weekly, ...others] = await limits();
  assert.equal(others.length, 0);
  const { readAt, ...rest } = fiveHour;
  assert.ok(Date.parse(readAt));
  assert.deepEqual(rest, { agent: 'codex', provider: 'openai', id: '5h', windowMinutes: 300, usedPercent: 12, resetsAt: iso(inSeconds), reached: false, source: 'rollout' });
  assert.deepEqual([weekly.id, weekly.usedPercent, weekly.resetsAt], ['7d', 30, iso(inDays)]);
});

test('null windows, or no rate_limits (an API key), give no limit and keep the known ones', async () => {
  await sessionWith(NONE, null, undefined);
  assert.deepEqual(await limits(), []);
  await sessionWith({ ...NONE, primary: window(12, 300, inSeconds) }, NONE);
  assert.deepEqual((await limits()).map(limit => [limit.id, limit.usedPercent]), [['5h', 12]]);
});

test('a limit is named by the length of its window, not by its place', async () => {
  await sessionWith({ ...NONE, primary: window(40, 10080, inDays) });
  assert.deepEqual((await limits()).map(limit => limit.id), ['7d']);
  await sessionWith({ ...NONE, primary: window(3, 90, inSeconds), secondary: window(4, 43200, inDays) });
  assert.deepEqual((await limits()).map(limit => [limit.id, limit.windowMinutes]), [['7d', 10080], ['month', 43200], ['primary', 90]]);
});

test('when Codex stopped, the fullest limit shows as reached', async () => {
  await sessionWith({ ...NONE, primary: window(100, 300, inSeconds), secondary: window(61, 10080, inDays), rate_limit_reached_type: 'rate_limit_reached' });
  assert.deepEqual((await limits()).map(limit => [limit.id, limit.reached]), [['5h', true], ['7d', false]]);
});

test('a spend limit, and a named limit beside the main one, have ids of their own', async () => {
  await sessionWith({ ...NONE, primary: window(10, 300, inSeconds), individual_limit: { used: '30', limit: '40', remaining_percent: 25, resets_at: inDays } },
    { ...NONE, limit_id: 'spark', limit_name: 'Spark', primary: window(80, 300, inSeconds) });
  assert.deepEqual((await limits()).map(limit => [limit.id, limit.usedPercent]), [['5h', 10], ['5h:Spark', 80], ['spend', 75]]);
});

test('when Codex works again, the limit is no longer reached: with percentages in the row, or with none', async () => {
  const stopped = { ...NONE, primary: window(100, 300, inSeconds), rate_limit_reached_type: 'rate_limit_reached' };
  for (const next of [{ ...NONE, primary: window(100, 300, inSeconds) }, NONE]) {
    await sessionWith(stopped);
    assert.equal((await limits())[0].reached, true);
    await sessionWith(next);
    assert.deepEqual((await limits()).map(limit => [limit.id, limit.usedPercent, limit.reached]), [['5h', 100, false]]);
  }
});

test('Codex stopped, in a row with no percentages: the fullest limit it gave before shows as reached', async () => {
  await sessionWith({ ...NONE, primary: window(100, 300, inSeconds), secondary: window(61, 10080, inDays) }, { ...NONE, rate_limit_reached_type: 'rate_limit_reached' });
  assert.deepEqual((await limits()).map(limit => [limit.id, limit.usedPercent, limit.reached]), [['5h', 100, true], ['7d', 61, false]]);
});

test('a reset time that is null in a later row stays known', async () => {
  await sessionWith({ ...NONE, primary: window(10, 300, inSeconds) }, { ...NONE, primary: window(12, 300, null) });
  assert.deepEqual((await limits()).map(limit => [limit.usedPercent, limit.resetsAt]), [[12, iso(inSeconds)]]);
});

test('two limits with no name are told apart by their id', async () => {
  await sessionWith({ ...NONE, primary: window(10, 300, inSeconds) }, { ...NONE, limit_id: 'premium', primary: window(80, 300, inSeconds) });
  assert.deepEqual((await limits()).map(limit => [limit.id, limit.usedPercent]), [['5h', 10], ['5h:premium', 80]]);
});

test('a row with no percentages says something only about the limit it names', async () => {
  const premium = { ...NONE, limit_id: 'premium' }, stop = { rate_limit_reached_type: 'rate_limit_reached' };
  const main = used => ({ ...NONE, primary: window(used, 300, inSeconds) });
  const shown = async () => (await limits()).map(limit => [limit.id, limit.usedPercent, limit.reached]);
  await sessionWith({ ...main(100), ...stop }, premium);
  assert.deepEqual(await shown(), [['5h', 100, true]], 'another limit works: the main one is still reached');
  await sessionWith(main(90), { ...premium, primary: window(95, 300, inSeconds) }, { ...NONE, ...stop });
  assert.deepEqual(await shown(), [['5h', 90, true], ['5h:premium', 95, false]], 'the main one stopped, not the fullest of all');
  await sessionWith(main(91), { ...NONE, ...stop }, { ...premium, primary: window(96, 300, inSeconds) });
  assert.deepEqual(await shown(), [['5h', 91, true], ['5h:premium', 96, false]], 'a later row of another limit does not hide the stop');
});
