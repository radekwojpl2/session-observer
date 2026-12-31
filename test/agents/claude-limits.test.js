'use strict';
// The usage limits of Claude Code (agents/claude/limits.js), through the real status line script, hook and server, and
// the setup of the status line filter (scripts/setup-statusline.js) on settings in a temporary folder.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { freePort, waitFor, stopProcess } = require('../helpers');

const ROOT = path.join(__dirname, '..', '..');
const TEMP = fs.mkdtempSync(path.join(os.tmpdir(), 'so-claude-limits-'));
const DATA_DIR = path.join(TEMP, 'data');
const CONFIG_DIR = path.join(TEMP, 'config');
const SETTINGS = path.join(CONFIG_DIR, 'settings.json');
const LOADER = path.join(DATA_DIR, 'claude-statusline.js');
const FILTER = path.join(ROOT, 'scripts', 'claude-statusline.js');
const inSeconds = Math.floor(Date.now() / 1000) + 3600;
const inDays = inSeconds + 3 * 86400;
const iso = seconds => new Date(seconds * 1000).toISOString();

let port, server;
const env = () => ({ ...process.env, OBSERVER_DATA_DIR: DATA_DIR, CLAUDE_CONFIG_DIR: CONFIG_DIR, OBSERVER_PORT: String(port), OBSERVER_AUTOSTART: '0' });
const node = (args, input = '') => spawnSync(process.execPath, args, { input, env: env(), encoding: 'utf8', timeout: 30000 });
const limits = async () => (await fetch(`http://127.0.0.1:${port}/api/limits`)).json();
const limit = async id => (await limits()).find(one => one.id === id);
function runFilter(rateLimits, args = [FILTER]) {
  const input = JSON.stringify({ session_id: 's', model: { id: 'm' }, rate_limits: rateLimits }) + '\n';
  const result = node(args, input);
  assert.equal(result.status, 0, result.stderr);
  return { input, output: result.stdout };
}

before(async () => {
  port = await freePort();
  fs.mkdirSync(CONFIG_DIR);
  server = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env: env(), stdio: 'ignore' });
  await waitFor(async () => (await fetch(`http://127.0.0.1:${port}/api/health`)).ok, 8000, server);
});
beforeEach(() => {
  fs.rmSync(path.join(DATA_DIR, 'limits'), { recursive: true, force: true });
  fs.rmSync(SETTINGS, { force: true });
  fs.rmSync(LOADER, { force: true });
});
after(async () => {
  await stopProcess(server);
  fs.rmSync(TEMP, { recursive: true, force: true });
});

// ---- the status line

test('the status line gives both limits with their reset times, and its input goes on as it was', async () => {
  const { input, output } = runFilter({ five_hour: { used_percentage: 23.5, resets_at: inSeconds }, seven_day: { used_percentage: 41.2, resets_at: inDays } });
  assert.equal(output, input);
  const { readAt, ...fiveHour } = await limit('5h');
  assert.ok(Math.abs(Date.now() - Date.parse(readAt)) < 60000);
  assert.deepEqual(fiveHour, { agent: 'claude', provider: 'anthropic', id: '5h', windowMinutes: 300, usedPercent: 23.5, resetsAt: iso(inSeconds), reached: false, source: 'statusLine' });
  const weekly = await limit('7d');
  assert.deepEqual([weekly.windowMinutes, weekly.usedPercent, weekly.resetsAt], [10080, 41.2, iso(inDays)]);
});

test('an absent window records nothing', async () => {
  runFilter({ seven_day: { used_percentage: 41.2, resets_at: inDays } });
  assert.deepEqual((await limits()).map(({ id }) => id), ['7d']);
});

test('no limits (an API key), or limits of another shape, record nothing and pass on', async () => {
  for (const odd of [undefined, null, 'text', { five_hour: null, seven_day: { used_percentage: '41' } }]) {
    const { input, output } = runFilter(odd);
    assert.equal(output, input);
  }
  assert.equal(node([FILTER], 'not json').stdout, 'not json');
  assert.deepEqual(await limits(), []);
});

test('a spend limit can be over 100%: the agent can go on, so that alone is not reached', async () => {
  runFilter({ spend_limit: { used_percentage: 104, resets_at: inDays, used_usd: 520, limit_usd: 500, period: 'monthly' } });
  const spend = await limit('spend');
  assert.deepEqual([spend.usedPercent, spend.reached, spend.windowMinutes], [104, false, null]);
});

test('the filter passes its input on when the recording fails', () => {
  const file = path.join(TEMP, 'a-file');
  fs.writeFileSync(file, '');
  const input = JSON.stringify({ rate_limits: { five_hour: { used_percentage: 1, resets_at: inSeconds } } });
  const result = spawnSync(process.execPath, [FILTER], { input, env: { ...env(), OBSERVER_DATA_DIR: file }, encoding: 'utf8', timeout: 30000 });
  assert.deepEqual([result.status, result.stdout], [0, input]);
});

test('an idle session gives its old values again: they do not replace newer ones', async () => {
  runFilter({ five_hour: { used_percentage: 55, resets_at: inSeconds } });
  const known = await limit('5h');
  runFilter({ five_hour: { used_percentage: 40, resets_at: inSeconds } });
  assert.deepEqual(await limit('5h'), known, 'a lower value of the same window is older');
  runFilter({ five_hour: { used_percentage: 90, resets_at: inSeconds - 18000 } });
  assert.deepEqual(await limit('5h'), known, 'a window that is over says nothing about now');
  runFilter({ five_hour: { used_percentage: 56, resets_at: inSeconds } });
  assert.equal((await limit('5h')).usedPercent, 56);
});

// ---- the transcript

let sessions = 0;
function sessionWith429(quotaLimits, at = new Date().toISOString()) {
  const id = `limited-${++sessions}`, transcript = path.join(TEMP, `${id}.jsonl`);
  fs.writeFileSync(transcript, JSON.stringify({
    type: 'assistant', uuid: id, timestamp: at, isApiErrorMessage: true, error: 'rate_limit', apiErrorStatus: 429, quotaLimits,
    message: { id, role: 'assistant', model: '<synthetic>', usage: { input_tokens: 0, output_tokens: 0 }, content: [{ type: 'text', text: 'limit reached' }] },
  }) + '\n');
  const hook = node([path.join(ROOT, 'scripts', 'hook.js'), 'SessionStart'], JSON.stringify({ session_id: id, cwd: TEMP, transcript_path: transcript }));
  assert.equal(hook.status, 0);
}

test('with no setup, a 429 error in the transcript shows the limit as reached, with its reset time', async () => {
  const at = new Date().toISOString();
  sessionWith429({ status: 'rejected', rateLimitType: 'five_hour', resetsAt: inSeconds }, at);
  const reached = await waitFor(() => limit('5h'));
  assert.deepEqual(reached, { agent: 'claude', provider: 'anthropic', id: '5h', windowMinutes: 300, usedPercent: null, resetsAt: iso(inSeconds), reached: true, source: 'transcript', readAt: at });
});

test('a reached limit keeps the percentage of its window, and stays reached until the window resets', async () => {
  runFilter({ five_hour: { used_percentage: 98, resets_at: inSeconds } });
  sessionWith429({ status: 'rejected', rateLimitType: 'five_hour', resetsAt: inSeconds });
  assert.equal((await waitFor(async () => { const now = await limit('5h'); return now.reached && now; })).usedPercent, 98);
  runFilter({ five_hour: { used_percentage: 99, resets_at: inSeconds } });
  const same = await limit('5h');
  assert.deepEqual([same.usedPercent, same.reached], [99, true]);
  runFilter({ five_hour: { used_percentage: 2, resets_at: inSeconds + 18000 } });
  const next = await limit('5h');
  assert.deepEqual([next.usedPercent, next.reached], [2, false]);
});

test('a limit reached a moment before the status line ran shows as reached, with its percentage; one of an older window does not', async () => {
  const before = new Date(Date.now() - 500).toISOString();
  runFilter({ five_hour: { used_percentage: 99, resets_at: inSeconds }, seven_day: { used_percentage: 5, resets_at: inDays } });
  sessionWith429({ status: 'rejected', rateLimitType: 'seven_day', resetsAt: inSeconds - 7200 }, before);
  sessionWith429({ status: 'rejected', rateLimitType: 'five_hour', resetsAt: inSeconds }, before);
  const reached = await waitFor(async () => { const now = await limit('5h'); return now.reached && now; });
  assert.equal(reached.usedPercent, 99);
  assert.equal((await limit('7d')).reached, false);
});

// ---- the setup of the filter

const SETUP = path.join(ROOT, 'scripts', 'setup-statusline.js');
const command = () => JSON.parse(fs.readFileSync(SETTINGS, 'utf8')).statusLine?.command;
// as Claude Code runs it: with sh (Git Bash on Windows)
const sh = (line, input) => spawnSync('sh', ['-c', line], { input, env: env(), encoding: 'utf8', timeout: 30000 });
const hasSh = !sh('exit 0', '').error;

test('the setup keeps the user\'s status line and its text, and --remove puts the settings back', { skip: !hasSh && 'no sh' }, async () => {
  const input = JSON.stringify({ rate_limits: { five_hour: { used_percentage: 23.5, resets_at: inSeconds } } });
  for (const own of ['cat', 'read -r line; echo "żółć: ${#line}"', 'cat | tr a-z A-Z # loud']) {
    const text = JSON.stringify({ model: 'opus', statusLine: { type: 'command', command: own, padding: 2 }, hooks: {} }, null, 4) + '\n';
    fs.writeFileSync(SETTINGS, text);
    const result = node([SETUP, '--yes']);
    assert.equal(result.status, 0, result.stderr);
    assert.ok(result.stdout.includes(own));
    assert.notEqual(command(), own);
    const shown = sh(command(), input);
    assert.equal(shown.stdout, sh(own, input).stdout);
    assert.equal(shown.stderr, '');
    assert.equal((await limit('5h')).usedPercent, 23.5);

    const withFilter = fs.readFileSync(SETTINGS, 'utf8');
    assert.equal(node([SETUP, '--yes']).status, 0);
    assert.equal(fs.readFileSync(SETTINGS, 'utf8'), withFilter, 'a second setup changes nothing');

    assert.equal(node([SETUP, '--remove', '--yes']).status, 0);
    assert.equal(fs.readFileSync(SETTINGS, 'utf8'), text);
    assert.ok(!fs.existsSync(LOADER));
  }
});

test('with no status line, the filter records and shows nothing; --remove leaves no status line', { skip: !hasSh && 'no sh' }, async () => {
  assert.equal(node([SETUP, '--yes']).status, 0);
  const shown = sh(command(), JSON.stringify({ rate_limits: { seven_day: { used_percentage: 7, resets_at: inDays } } }));
  assert.deepEqual([shown.status, shown.stdout, shown.stderr], [0, '', '']);
  assert.equal((await limit('7d')).usedPercent, 7);
  assert.equal(node([SETUP, '--remove', '--yes']).status, 0);
  assert.equal(fs.readFileSync(SETTINGS, 'utf8'), '{}\n');
});

test('the setup asks first: without a yes, and with settings it cannot read, nothing changes', () => {
  const text = '{ "model": "opus" }';
  fs.writeFileSync(SETTINGS, text);
  for (const answer of ['n\n', '']) {
    const { status, stdout } = node([SETUP], answer);
    assert.equal(status, 1);
    assert.match(stdout, /Make this change\?/);
    assert.equal(fs.readFileSync(SETTINGS, 'utf8'), text);
  }
  assert.equal(node([SETUP], 'y\n').status, 0);
  assert.ok(command());

  fs.writeFileSync(SETTINGS, '{ broken');
  const broken = node([SETUP, '--yes']);
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /not valid JSON/);
  assert.equal(fs.readFileSync(SETTINGS, 'utf8'), '{ broken');
});

test('the server gives the setup command until the filter is set up, also by hand', async () => {
  const setup = async () => (await (await fetch(`http://127.0.0.1:${port}/api/limits/agents`)).json()).find(({ agent }) => agent === 'claude').setup;
  assert.match(await setup(), /session-observer@latest statusline/);
  assert.equal(node([SETUP, '--yes']).status, 0);
  assert.equal(await setup(), null);
  fs.writeFileSync(SETTINGS, JSON.stringify({ statusLine: { type: 'command', command: 'node /repo/scripts/claude-statusline.js | cat' } }));
  assert.equal(await setup(), null);
});

test('the path in the settings works after an update, and passes the input on when no version is left', () => {
  const { loaderSource } = require('../../server/lib/agents/claude/status-line');
  const versions = path.join(TEMP, 'versions'), loader = path.join(TEMP, 'loader.js');
  const addVersion = name => {
    fs.mkdirSync(path.join(versions, name, 'scripts'), { recursive: true });
    fs.writeFileSync(path.join(versions, name, 'scripts', 'claude-statusline.js'), `console.log('${name}');`);
  };
  addVersion('0.9.0');
  fs.writeFileSync(loader, loaderSource(path.join(versions, '0.9.0')));
  assert.equal(node([loader], 'in').stdout, '0.9.0\n');
  addVersion('0.10.0');
  assert.equal(node([loader], 'in').stdout, '0.10.0\n');
  fs.rmSync(path.join(versions, '0.9.0'), { recursive: true });
  assert.equal(node([loader], 'in').stdout, '0.10.0\n');
  fs.rmSync(versions, { recursive: true });
  assert.equal(node([loader], 'in').stdout, 'in');
  assert.equal(node([loader, '--quiet'], 'in').stdout, '');
});
