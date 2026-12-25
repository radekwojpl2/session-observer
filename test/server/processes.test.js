// The programs a session runs or left running (server/lib/features/processes): which programs are a session's, what
// each system's listing is read as, and real programs on this system, through a real server.
// Run with `node --test test/server/processes.test.js`.
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { freePort, waitFor, stopProcess } = require('../helpers');
const { createRecorder } = require('../../server/lib/building-blocks/event-recorder');
const { canReadProcesses, argumentsOf } = require('../../server/lib/building-blocks/process-table');
const { ingest, sessions, sessionSummary } = require('../../server/lib/features/sessions/sessions');
const { checkAgentProcesses } = require('../../server/lib/features/sessions/sessions-service');
const { checkLeftRunning } = require('../../server/lib/features/processes/processes-service');
const { programTree, programsOfSession, countedPrograms } = require('../../server/lib/features/processes/session-programs');
const macos = require('../../server/lib/building-blocks/process-table-macos');
const linux = require('../../server/lib/building-blocks/process-table-linux');
const windows = require('../../server/lib/building-blocks/process-table-windows');

const ROOT = path.join(__dirname, '..', '..');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'so-processes-'));
const started = [];
after(() => {
  for (const pid of started) try { process.kill(pid); } catch { /* it ended */ }
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

// ---- which programs are a session's
const program = (pid, ppid, name, session, start = pid * 10000) => ({ pid, ppid, name, started: start, args: '', cpuMs: 0, memory: 1, variables: session ? { CLAUDE_CODE_SESSION_ID: session } : {} });
const pidsOf = rows => rows.map(row => [row.program.pid, row.depth]);
const agentSession = { id: 's1', pid: 10, pidStarted: 100000 };

test('an open agent: every program under it, and those that carry its id with no parent left', () => {
  const tree = programTree([program(1, 0, 'explorer.exe'), program(10, 1, 'claude.exe'), program(11, 10, 'bash.exe', 's1'), program(12, 11, 'node.exe', 's1'), program(13, 10, 'mcp.exe'), program(14, 11, 'conhost.exe', 's1'), program(20, 999, 'node.exe', 's1'), program(30, 1, 'node.exe', 's2')]);
  const rows = programsOfSession(agentSession, tree, { isOpen: true });
  assert.deepEqual(pidsOf(rows), [[10, 0], [11, 1], [12, 2], [13, 1], [20, 0]]);
  assert.equal(rows[0].isAgent, true);
});

test('a stopped agent: only what carries its id; a program that got a used process id does not', () => {
  const tree = programTree([program(10, 1, 'chrome.exe', null, 999999999), program(11, 10, 'cmd.exe', 's1'), program(12, 11, 'node.exe', 's1'), program(13, 10, 'other.exe', null, 999999999)]);
  const rows = programsOfSession(agentSession, tree, { isOpen: false });
  assert.deepEqual(pidsOf(rows), [[11, 0], [12, 1]], 'the program that has the id of the agent now is no parent of older ones');
  assert.deepEqual(countedPrograms(rows).map(each => each.pid), [12], 'the shell around it is not counted');
});

test('after /clear, the programs of the agent that goes on are not left behind by the old session', () => {
  const tree = programTree([program(10, 1, 'claude.exe'), program(11, 10, 'mcp.exe', 's1'), program(20, 999, 'node.exe', 's1')]);
  assert.deepEqual(pidsOf(programsOfSession(agentSession, tree, { isOpen: false })), [[20, 0]]);
  assert.deepEqual(pidsOf(programsOfSession({ ...agentSession, id: 's9' }, tree, { isOpen: true })), [[10, 0], [11, 1]], 'they are the new one\'s');
});

test('the main dashboard is meant to stay, so it is not listed; a dev dashboard is', () => {
  const dashboard = (pid, args, port) => ({ ...program(pid, 999, 'node.exe', 's1'), args, variables: { CLAUDE_CODE_SESSION_ID: 's1', ...(port && { OBSERVER_PORT: port }) } });
  const installed = 'C:\\Users\\a b\\.claude\\plugins\\cache\\session-observer-marketplace\\session-observer-dev\\0.34.0-dev.89\\server\\server.js';
  const tree = programTree([dashboard(20, installed, '4777'), program(21, 20, 'powershell.exe', 's1'), dashboard(22, installed), dashboard(23, `"${installed}"`), dashboard(24, 'server/server.js', '4777'),
    dashboard(30, 'server/server.js', '4778'), dashboard(31, installed, '4783'), dashboard(32, 'server/server.js'), dashboard(33, '/work/shop/my-server/server.js')]);
  assert.deepEqual(pidsOf(programsOfSession(agentSession, tree, { isOpen: false })), [[30, 0], [31, 0], [32, 0], [33, 0]], 'with no port, only a path of Session Observer is the main one');
});

test('two sessions open in one process: each has its own programs; and never what this server runs to read them', () => {
  const tree = programTree([program(10, 1, 'codex.exe'), program(11, 10, 'node.exe', 's1'), program(12, 10, 'node.exe', 's2'), program(13, 10, 'node.exe', 's1'), program(14, 13, 'powershell.exe', 's1')]);
  assert.deepEqual(pidsOf(programsOfSession(agentSession, tree, { isOpen: true, others: new Set(['s2']), ownPid: 13 })), [[10, 0], [11, 1], [13, 1]]);
});

// ---- what each system prints
test('command lines without their program', () => {
  assert.equal(argumentsOf('"C:\\Program Files\\nodejs\\node.exe" server.js --port 1'), 'server.js --port 1');
  assert.equal(argumentsOf('node'), '');
  assert.equal(argumentsOf(null), '');
});

test('Windows: the JSON of the query', () => {
  const [each] = windows.parseProcesses(JSON.stringify([{ pid: 5, ppid: 4, started: null, name: 'zażółć.exe', line: null, cpu: 20000000, memory: 4096, variables: {} }]));
  assert.deepEqual(each, { pid: 5, ppid: 4, started: null, name: 'zażółć.exe', args: '', cpuMs: 2000, memory: 4096, variables: {} });
});

test('macOS: ps, a program path with spaces, and an id only from the environment', () => {
  const list = '  501     1    01:02:03   0:01.50   2048 /Applications/My App.app/Contents/MacOS/My App\n  502   501       00:05   0:00.02    100 node\n';
  const lines = '  501 /Applications/My App.app/Contents/MacOS/My App --flag\n  502 node x.js CLAUDE_CODE_SESSION_ID=argument\n';
  const environments = '  501 /Applications/My App.app/Contents/MacOS/My App --flag HOME=/Users/a CLAUDE_CODE_SESSION_ID=abc-1 TOKEN=secret\n  502 node x.js CLAUDE_CODE_SESSION_ID=argument HOME=/Users/a\n';
  const programs = macos.parseProcesses(list, lines, environments, ['CLAUDE_CODE_SESSION_ID'], 1e12);
  assert.deepEqual(programs[0], { pid: 501, ppid: 1, started: 1e12 - 3723000, name: '/Applications/My App.app/Contents/MacOS/My App', args: '--flag', cpuMs: 1500, memory: 2048 * 1024, variables: { CLAUDE_CODE_SESSION_ID: 'abc-1' } });
  assert.deepEqual([programs[1].args, programs[1].variables], ['x.js CLAUDE_CODE_SESSION_ID=argument', {}]);
});

test('Linux: /proc, a name with brackets, and the name of Node\'s main thread', () => {
  const stat = linux.parseStat('42 (a) b (c)) S 7 42 42 0 -1 4194304 1 2 3 4 150 50 0 0 20 0 11 0 1000 5 6');
  assert.deepEqual(stat, { name: 'a) b (c)', ppid: 7, cpuMs: 2000, startedAfterBoot: 10000 });
  assert.equal(linux.bootTimeIn('cpu 1 2\nbtime 1700000000\nprocesses 5\n'), 1700000000000);
  assert.deepEqual(linux.variablesIn('A=1\0CLAUDE_CODE_SESSION_ID=x=y\0TOKEN=s\0', ['CLAUDE_CODE_SESSION_ID']), { CLAUDE_CODE_SESSION_ID: 'x=y' });
  assert.deepEqual([linux.nameOf('MainThread', '/usr/bin/node\0x.js'), linux.nameOf('bash', '/bin/bash')], ['node', 'bash']);
});

// ---- real programs on this system: an agent that starts a dev server through a process that ends at once
// a made-up example key in the dev server's command line: none of it may show
const ANTHROPIC_KEY = 'sk-ant-api03-AbCdEfGhIjKlMnOpQrStUvWx';
const DEV_SERVER = 'setInterval(() => {}, 1000); setTimeout(() => process.exit(0), 60000)';
const LAUNCHER = `const child = require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(DEV_SERVER)}, 'dev-server', '--api-key=${ANTHROPIC_KEY}'], { detached: true, stdio: 'ignore' }); child.unref(); console.log(child.pid);`;
const agentOf = id => `const { execFileSync } = require('child_process');
console.log(execFileSync(process.execPath, ['-e', ${JSON.stringify(LAUNCHER)}], { env: { ...process.env, CLAUDE_CODE_SESSION_ID: '${id}' }, encoding: 'utf8' }).trim());
setTimeout(() => process.exit(0), 60000);`;
const cleanEnv = { ...process.env };
for (const name of ['CLAUDE_CODE_SESSION_ID', 'CODEX_SESSION_ID', 'CODEX_THREAD_ID', 'OBSERVER_PARENT_SESSION']) delete cleanEnv[name];

// → { agent, agentStarted, devServer (its process id) }
async function startAgent(id) {
  const agent = spawn(process.execPath, ['-e', agentOf(id)], { env: cleanEnv, stdio: ['ignore', 'pipe', 'ignore'] });
  const agentStarted = Date.now();
  started.push(agent.pid);
  const devServer = Number(await new Promise(resolve => agent.stdout.once('data', data => resolve(String(data)))));
  started.push(devServer);
  return { agent, agentStarted, devServer };
}

test('the badge: read once after the agent stopped, and gone with the programs', { skip: !canReadProcesses }, async () => {
  const { agent, agentStarted, devServer } = await startAgent('badge-1');
  ingest({ ts: new Date().toISOString(), event: 'SessionStart', session_id: 'badge-1', agent: 'claude', pid: agent.pid, pidStarted: agentStarted, data: { cwd: '/work' } });
  const badge = () => sessionSummary(sessions.get('badge-1')).leftRunning;
  const check = async (later = 0) => { checkAgentProcesses(); await checkLeftRunning(Date.now() + later); return badge(); };
  assert.deepEqual([await check(), await check()], [0, 0], 'the agent runs');
  await stopProcess(agent);
  assert.equal(await check(), 0, 'the first check only sees that it stopped');
  assert.equal(await check(), 1);
  assert.equal(await check(11 * 60000), 1, 'read again: it still runs');
  process.kill(devServer);
  await waitFor(async () => await check() === 0);
  sessions.get('badge-1').leftRunning = [{ pid: process.pid, started: agentStarted }]; // another program has its process id now
  assert.equal(await check(), 1);
  assert.equal(await check(22 * 60000), 0, 'gone at the next reading');
});

test('real programs: seen under the open agent, and left running after it', { skip: !canReadProcesses }, async () => {
  const { agent, agentStarted, devServer } = await startAgent('real-1');
  const recorder = createRecorder({ agent: 'claude', logDir: path.join(DATA_DIR, 'sessions'), env: {} });
  recorder.record('SessionStart', { source: 'startup', cwd: '/work' }, { sessionId: 'real-1', pid: agent.pid, pidStarted: agentStarted });
  recorder.record('SessionStart', { source: 'startup', cwd: '/work' }, { sessionId: 'no-pid' });
  const port = await freePort();
  const server = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env: { ...cleanEnv, OBSERVER_DATA_DIR: DATA_DIR, OBSERVER_PORT: String(port), CLAUDE_CODE_SESSION_ID: 'real-1' }, stdio: 'ignore' });
  try {
    const ask = async (id, options) => fetch(`http://127.0.0.1:${port}/api/sessions/${id}/processes`, options);
    const allLeft = async () => (await (await fetch(`http://127.0.0.1:${port}/api/processes/left-running`)).json()).sessions;
    const running = await waitFor(async () => { const response = await ask('real-1'); return response.ok && response.json(); }, 20000, server);
    assert.equal(running.state, 'running');
    assert.deepEqual(await allLeft(), [], 'its agent runs, and the process of the other session is not known');
    assert.deepEqual(running.programs.map(each => each.pid).sort(), [agent.pid, devServer, server.pid].sort(), 'the server of this test too: it is a dev dashboard with the id');
    const seen = running.programs.find(each => each.pid === devServer);
    assert.equal(running.programs.find(each => each.isAgent).pid, agent.pid);
    assert.match(seen.name, /node/);
    assert.match(seen.args, /dev-server/);
    assert.doesNotMatch(JSON.stringify(running), /sk-ant-api03/, 'no secret of a command line');
    assert.ok(seen.memory > 1e6 && Math.abs(Date.parse(seen.started) - agentStarted) < 10000);
    await new Promise(resolve => setTimeout(resolve, 1000));
    assert.ok((await (await ask('real-1')).json()).programs.every(each => each.cpu >= 0 && each.cpu !== null), 'a second reading tells the CPU use');

    await stopProcess(agent);
    const left = await (await ask('real-1')).json();
    assert.deepEqual((await allLeft()).map(each => [each.session, each.count, each.programs.map(program => program.pid)]), [['real-1', 2, [devServer, server.pid]]], 'of all sessions, for the Left behind page');
    assert.deepEqual([left.state, left.count, left.programs.map(each => each.pid)], ['stopped', 2, [devServer, server.pid]]);
    process.kill(devServer);
    const afterwards = await waitFor(async () => { const answer = await (await ask('real-1')).json(); return answer.programs.length === 1 && answer; }, 15000, server);
    assert.deepEqual(afterwards.programs.map(each => each.pid), [server.pid]);

    assert.deepEqual(await (await ask('no-pid')).json(), { state: 'unknown', count: 0, programs: [] });
    assert.equal((await ask('nobody')).status, 404);
    assert.equal((await ask('real-1', { method: 'POST', headers: { Origin: `http://127.0.0.1:${port}` } })).status, 405);
  } finally { await stopProcess(server); }
});
