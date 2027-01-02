// Read now (features/limits): asks an agent for its limits on a click, through a real server whose PATH has only
// programs made here. Run with `node --test test/server/limits-read-now.test.js`.
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { freePort, waitFor, stopProcess } = require('../helpers');

const ROOT = path.join(__dirname, '..', '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'so-read-now-'));
const BIN = path.join(DIR, 'bin with a space'), DATA_DIR = path.join(DIR, 'data'), STARTED = path.join(DIR, 'started.txt');
const RESET = Math.floor(Date.now() / 1000) + 7200, RESETS_AT = new Date(RESET * 1000).toISOString();
let port, server;

// a program on the PATH that notes its process id and arguments, then runs the code
function program(name, code) {
  const script = path.join(DIR, `${name}.js`);
  fs.writeFileSync(script, `require('fs').appendFileSync(${JSON.stringify(STARTED)}, process.pid + ' ' + process.argv.slice(2).join(' ') + '\\n');\n${code}`);
  if (process.platform === 'win32') fs.writeFileSync(path.join(BIN, `${name}.cmd`), `@"${process.execPath}" "${script}" %*\r\n`);
  else fs.writeFileSync(path.join(BIN, name), `#!/bin/sh\n"${process.execPath}" "${script}" "$@"\n`, { mode: 0o755 });
}
// app-server: it answers each request and stays open
const codexThatAnswers = answer => program('codex', `
require('readline').createInterface({ input: process.stdin }).on('line', line => {
  const { id, method } = JSON.parse(line);
  if (method === 'initialize') console.log(JSON.stringify({ id, result: {} }));
  if (method === 'account/rateLimits/read') console.log(JSON.stringify({ id, ...${JSON.stringify(answer)} }));
});
setInterval(() => {}, 1000);`);
// the headless Copilot: messages after their length, in pieces
const copilotThatAnswers = answer => program('copilot', `
process.stdin.once('data', text => {
  const { id, method } = JSON.parse(String(text).split('\\r\\n\\r\\n')[1]);
  if (method !== 'account.getQuota') return;
  const body = JSON.stringify({ jsonrpc: '2.0', id, ...${JSON.stringify(answer)} });
  process.stdout.write('Content-Length: ' + body.length + '\\r\\n\\r\\n' + body.slice(0, 20));
  setTimeout(() => process.stdout.write(body.slice(20)), 50);
});
setInterval(() => {}, 1000);`);
const started = () => (fs.existsSync(STARTED) ? fs.readFileSync(STARTED, 'utf8').trim().split('\n') : []);
const isRunning = pid => { try { process.kill(pid, 0); return true; } catch { return false; } };

const url = apiPath => `http://127.0.0.1:${port}${apiPath}`;
const send = (method, body) => fetch(url('/api/limits/read-now'), { method, headers: { 'Content-Type': 'application/json', Origin: url('') }, body: JSON.stringify(body) });
const readNow = async agent => (await send('POST', { agent })).json();
const turnOn = async (agent, more = {}) => assert.equal((await send('PUT', { agent, on: true, ...more })).status, 200);
const shown = limits => limits.map(limit => [limit.agent, limit.provider, limit.id, limit.usedPercent, limit.resetsAt, limit.reached, limit.source]);

before(async () => {
  fs.mkdirSync(BIN, { recursive: true });
  port = await freePort();
  const env = { ...process.env, OBSERVER_DATA_DIR: DATA_DIR, OBSERVER_PORT: String(port), OBSERVER_AUTOSTART: '0' };
  for (const name of Object.keys(env)) if (name.toUpperCase() === 'PATH' || name === 'OPENCODE_API_KEY') delete env[name];
  const systemPath = process.platform === 'win32' ? path.join(process.env.SystemRoot, 'System32') : '/bin';
  server = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env: { ...env, PATH: [BIN, systemPath].join(path.delimiter) }, stdio: 'ignore' });
  await waitFor(async () => (await fetch(url('/api/health'))).ok, 8000, server);
});
beforeEach(() => {
  for (const file of fs.readdirSync(BIN)) fs.rmSync(path.join(BIN, file));
  for (const file of [STARTED, path.join(DATA_DIR, 'limits-read-now.json'), path.join(DATA_DIR, 'limits')]) fs.rmSync(file, { recursive: true, force: true });
});
after(async () => {
  await stopProcess(server);
  fs.rmSync(DIR, { recursive: true, force: true, maxRetries: 5 });
});

test('off by default: no program starts', async () => {
  codexThatAnswers({ result: {} });
  assert.deepEqual(await readNow('codex'), { limits: [], failure: { kind: 'off', message: '' } });
  await fetch(url('/api/limits/agents'));
  assert.deepEqual(started(), []);
});

test('Codex answers with its limits, and its program is stopped', async () => {
  codexThatAnswers({ result: { rateLimits: {}, rateLimitsByLimitId: {
    codex: { limitName: null, primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: RESET }, secondary: { usedPercent: 100, windowDurationMins: 10080, resetsAt: RESET }, rateLimitReachedType: 'rate_limit_reached' },
    spark: { limitName: 'Spark', primary: { usedPercent: 7, windowDurationMins: 300, resetsAt: null }, secondary: null },
  } } });
  await turnOn('codex');
  const [first, second] = await Promise.all([readNow('codex'), readNow('codex')]);
  assert.equal(first.failure, null);
  assert.deepEqual(shown(first.limits).sort(), [
    ['codex', 'openai', '5h', 42, RESETS_AT, false, 'command'], ['codex', 'openai', '5h:Spark', 7, null, false, 'command'], ['codex', 'openai', '7d', 100, RESETS_AT, true, 'command'],
  ]);
  assert.deepEqual(second, first);
  assert.equal(started().length, 1, 'two clicks start one program');
  const [pid, ...args] = started()[0].split(' ');
  assert.deepEqual(args, ['app-server']);
  await waitFor(() => !isRunning(Number(pid)), 8000);
});

test('when it does not work it says why, and the last values stay', async () => {
  codexThatAnswers({ result: { rateLimits: { primary: { usedPercent: 42, windowDurationMins: 300, resetsAt: RESET } } } });
  await turnOn('codex');
  const { limits } = await readNow('codex');
  assert.equal(limits.length, 1);
  codexThatAnswers({ error: { code: -32600, message: 'codex account authentication required to read rate limits' } });
  assert.equal((await readNow('codex')).failure.kind, 'notLoggedIn');
  program('codex', 'process.exit(3);');
  assert.deepEqual((await readNow('codex')).failure, { kind: 'failed', message: 'codex ended with code 3' });
  for (const file of fs.readdirSync(BIN)) fs.rmSync(path.join(BIN, file));
  assert.deepEqual(await readNow('codex'), { limits, failure: { kind: 'notInstalled', message: '' } });
});

test('a program that gives no answer in time is stopped', async () => {
  program('codex', 'setInterval(() => {}, 1000);');
  const { runProgram } = require('../../server/lib/agents/kit/read-limits');
  const pathName = Object.keys(process.env).find(name => name.toUpperCase() === 'PATH'), before = process.env[pathName];
  process.env[pathName] = BIN + path.delimiter + before;
  try {
    await assert.rejects(runProgram('codex', ['app-server'], { isDone: () => false, timeoutMs: 2500 }), { kind: 'timeout' });
  } finally { process.env[pathName] = before; }
  const pid = Number(started()[0].split(' ')[0]);
  await waitFor(() => !isRunning(pid), 8000);
});

test('omp gives the limits of all its accounts, and nothing of who they are', async () => {
  const limit = (windowId, durationMs, usedFraction, more = {}) => ({ id: `x:${windowId}`, label: 'x', scope: { provider: 'anthropic', accountId: 'acc*', shared: true }, window: { id: windowId, label: 'x', durationMs, resetsAt: RESET * 1000 }, amount: { usedFraction, unit: 'percent' }, status: 'ok', ...more });
  const answer = { reports: [
    { provider: 'anthropic', limits: [limit('5h', 18000000, 0.57), limit('7d', 604800000, 1, { status: 'exhausted' }), limit('7d', 604800000, 0.1, { scope: { tier: 'opus' } })], metadata: { email: 'someone*' } },
    { provider: 'anthropic', limits: [limit('5h', 18000000, 0.2)] },
    { provider: 'openai-codex', limits: [limit('5h', 18000000, 0.3), { id: 'spent', amount: { used: 3, unit: 'usd' } }] },
  ] };
  program('omp', `console.log(${JSON.stringify(JSON.stringify(answer))});`);
  await turnOn('omp');
  const { limits, failure } = await readNow('omp');
  assert.equal(failure, null);
  assert.deepEqual(shown(limits).map(([, provider, id, used, , reached]) => [provider, id, used, reached]).sort(), [
    ['anthropic', '5h', 57, false], ['anthropic', '5h:2', 20, false], ['anthropic', '7d', 100, true], ['anthropic', '7d:opus', 10, false], ['openai', '5h', 30, false],
  ]);
  assert.deepEqual(started()[0].split(' ').slice(1), ['usage', '--json', '--redact']);
  assert.doesNotMatch(JSON.stringify(limits), /someone|acc\*/);
  program('omp', `console.log('{"reports":[],"accountsWithoutUsage":[]}');`);
  assert.equal((await readNow('omp')).failure.kind, 'notLoggedIn');
  program('omp', `console.log('{"reports":[],"accountsWithoutUsage":[{}]}');`);
  assert.equal((await readNow('omp')).failure.kind, 'noLimits');
});

test('the settings take only the name of a variable, an agent that can be asked, and a request of the dashboard', async () => {
  for (const body of [{ agent: 'claude', on: true }, { agent: '../x', on: true }, { agent: 'codex', on: 'yes' }, { agent: 'opencode', keyVariable: 'sk-not a name' }]) {
    assert.equal((await send('PUT', body)).status, 400, JSON.stringify(body));
  }
  await turnOn('opencode', { keyVariable: 'OPENCODE_API_KEY' });
  assert.equal((await readNow('opencode')).failure.kind, 'noKey', 'the server started without it');
  const foreign = await fetch(url('/api/limits/read-now'), { method: 'POST', headers: { Origin: 'https://example.com' }, body: '{"agent":"codex"}' });
  assert.equal(foreign.status, 403);
});

test('OpenCode Go: the key goes only to the documented address, and is in no answer', async t => {
  const { opencodeLimitsReader } = require('../../server/lib/agents/opencode/read-limits');
  process.env.TEST_GO_KEY = 'go-key-1';
  t.after(() => delete process.env.TEST_GO_KEY);
  const requests = [];
  let answer = () => Response.json({ rolling: { status: 'ok', percent: 30, resetsAt: RESETS_AT }, weekly: { status: 'rate-limited', percent: 100, resetsAt: RESETS_AT }, monthly: { status: 'ok', percent: 50, resetsAt: 'soon' } });
  t.mock.method(globalThis, 'fetch', async (address, options) => { requests.push([address, options.headers.Authorization, options.redirect]); return answer(); });
  const { limits } = await opencodeLimitsReader.read('TEST_GO_KEY');
  assert.deepEqual(shown(limits), [
    ['opencode', 'opencode-go', '5h', 30, RESETS_AT, false, 'command'], ['opencode', 'opencode-go', '7d', 100, RESETS_AT, true, 'command'], ['opencode', 'opencode-go', 'month', 50, null, false, 'command'],
  ]);
  assert.deepEqual(requests, [['https://opencode.ai/inference/go/v1/usage', 'Bearer go-key-1', 'error']]);
  const failures = [];
  for (const next of [() => new Response('', { status: 401 }), () => new Response('go-key-1', { status: 500 }), () => new Response('no json'), () => { throw new TypeError('bad header go-key-1'); }, () => { throw new DOMException('', 'TimeoutError'); }]) {
    answer = next;
    failures.push((await opencodeLimitsReader.read('TEST_GO_KEY')).failure);
  }
  assert.deepEqual(failures.map(failure => failure.kind), ['keyRefused', 'failed', 'noLimits', 'failed', 'timeout']);
  assert.doesNotMatch(JSON.stringify([limits, failures]), /go-key-1/);
});

test('Copilot CLI answers over its headless interface, and is stopped after it', async () => {
  const quota = { hasQuota: true, remainingPercentage: 75, resetDate: RESETS_AT };
  copilotThatAnswers({ result: { quotaSnapshots: { chat: quota } } });
  await turnOn('copilot');
  const { limits, failure } = await readNow('copilot');
  assert.equal(failure, null);
  assert.deepEqual(shown(limits.filter(limit => limit.agent === 'copilot')), [['copilot', 'github', 'month', 25, RESETS_AT, false, 'command']]);
  const [pid, ...args] = started().at(-1).split(' ');
  assert.deepEqual(args, ['--headless', '--no-auto-update', '--stdio']);
  await waitFor(() => !isRunning(Number(pid)), 5000);
  copilotThatAnswers({ error: { code: -32603, message: 'Not authenticated. Please authenticate first.' } });
  assert.equal((await readNow('copilot')).failure.kind, 'notLoggedIn');
});
