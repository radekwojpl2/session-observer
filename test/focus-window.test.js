// Focus: the hook notes the agent's process at SessionStart, the session says whether its window can be brought to
// the front, and POST /api/sessions/<id>/focus does it (this machine only). No test moves a real window: the
// sessions the server is asked to focus name a process that has ended, or the session has ended.
// Zero dependencies — run with `node --test test/focus-window.test.js`.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { freePort, waitFor, stopProcess } = require('./helpers');
const { createRecorder } = require('../server/lib/building-blocks/event-recorder');
const { eventProblems } = require('../server/lib/building-blocks/event-contract');
const { canFocusWindows, focusAgentWindow } = require('../server/lib/building-blocks/agent-window');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'so-focus-'));
const SESSION_LOGS = path.join(DATA_DIR, 'sessions');
const ENDED_PID = 2147483000; // no process has this id
let PORT, base, server;

const env = () => ({ ...process.env, OBSERVER_DATA_DIR: DATA_DIR, OBSERVER_PORT: String(PORT), OBSERVER_AUTOSTART: '0' });
const recorder = createRecorder({ agent: 'claude', logDir: SESSION_LOGS, env: {} });
const sessionById = async id => (await (await fetch(base + '/api/sessions')).json()).find(session => session.id === id);
const focus = (id, headers = { Origin: base }) => fetch(`${base}/api/sessions/${encodeURIComponent(id)}/focus`, { method: 'POST', headers });

before(async () => {
  PORT = await freePort();
  base = `http://127.0.0.1:${PORT}`;
  server = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env: env(), stdio: 'ignore' });
  await waitFor(async () => (await fetch(base + '/api/health')).ok, 8000, server);
});

after(async () => {
  await stopProcess(server);
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('the recorder keeps a process id only when it is one', () => {
  const lines = [];
  const memory = createRecorder({ agent: 'claude', logDir: '/nowhere', env: {}, append: (dir, id, ts, line) => lines.push(JSON.parse(line)) });
  memory.record('SessionStart', { source: 'startup' }, { sessionId: 's1', pid: 4242 });
  memory.record('SessionStart', { source: 'startup' }, { sessionId: 's1', pid: 'x' });
  memory.record('SessionStart', { source: 'startup' }, { sessionId: 's1', pid: -1 });
  assert.deepEqual(lines.map(event => event.pid), [4242, undefined, undefined]);
  assert.deepEqual(eventProblems(lines[0]), []);
});

test('the hook notes the agent process at SessionStart (Windows), and not on other events', () => {
  const run = (eventName, sessionId) => spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'hook.js'), eventName], {
    input: JSON.stringify({ hook_event_name: eventName, session_id: sessionId, prompt: 'hi' }), env: env(), timeout: 15000,
  });
  run('SessionStart', 'hook-pid');
  run('UserPromptSubmit', 'hook-pid');
  const day = fs.readdirSync(SESSION_LOGS).find(name => fs.readdirSync(path.join(SESSION_LOGS, name)).length);
  const events = fs.readdirSync(path.join(SESSION_LOGS, day)).flatMap(file => fs.readFileSync(path.join(SESSION_LOGS, day, file), 'utf8').trim().split('\n'))
    .map(line => JSON.parse(line)).filter(event => event.session_id === 'hook-pid');
  const start = events.find(event => event.event === 'SessionStart');
  if (canFocusWindows) assert.ok(Number.isInteger(start.pid) && start.pid > 0, 'a process id on Windows');
  else assert.equal(start.pid, undefined);
  assert.equal(events.find(event => event.event === 'UserPromptSubmit').pid, undefined);
});

test('a session can be focused while it runs with a known process, and the summary hides the process id', async () => {
  recorder.record('SessionStart', { source: 'startup', cwd: '/work' }, { sessionId: 'with-pid', pid: ENDED_PID });
  recorder.record('SessionStart', { source: 'startup', cwd: '/work' }, { sessionId: 'no-pid' });
  await waitFor(async () => !!(await sessionById('with-pid')) && !!(await sessionById('no-pid')));
  const withPid = await sessionById('with-pid');
  assert.equal(withPid.canFocus, canFocusWindows);
  assert.equal('pid' in withPid, false);
  assert.equal((await sessionById('no-pid')).canFocus, false);

  recorder.record('SessionEnd', { reason: 'exit' }, { sessionId: 'with-pid' });
  await waitFor(async () => (await sessionById('with-pid')).ended);
  assert.equal((await sessionById('with-pid')).canFocus, false);
});

test('POST /api/sessions/<id>/focus says why it could not', async () => {
  recorder.record('SessionStart', { source: 'startup' }, { sessionId: 'gone-pid', pid: ENDED_PID });
  recorder.record('SessionStart', { source: 'startup' }, { sessionId: 'unknown-pid' });
  await waitFor(async () => !!(await sessionById('gone-pid')) && !!(await sessionById('unknown-pid')));

  assert.equal((await focus('nope')).status, 404);
  assert.equal((await focus('gone-pid', {})).status, 403, 'a POST must carry this server\'s Origin');
  assert.deepEqual(await (await focus('unknown-pid')).json(), { ok: false, reason: 'unknown' });
  assert.deepEqual(await (await focus('gone-pid')).json(), { ok: false, reason: canFocusWindows ? 'gone' : 'unsupported' });
  assert.equal((await fetch(`${base}/api/sessions/gone-pid/focus`)).status, 404, 'only POST focuses');
});

test('the agent is the nearest parent of the hook that is not a shell', () => {
  const { agentAmong, programName } = require('../server/lib/building-blocks/agent-window');
  assert.equal(programName('C:\\Windows\\System32\\cmd.exe'), 'cmd');
  assert.equal(programName('-zsh'), 'zsh');
  assert.equal(programName('/bin/bash'), 'bash');
  // Windows: the hook (node) under Git Bash under claude.exe
  assert.equal(agentAmong([{ pid: 9, name: 'node.exe' }, { pid: 8, name: 'bash.exe' }, { pid: 7, name: 'bash.exe' }, { pid: 5, name: 'claude.exe' }, { pid: 2, name: 'cmd.exe' }]), 5);
  // macOS: the hook under sh under Claude Code installed with npm (node)
  assert.equal(agentAmong([{ pid: 9, name: '/usr/local/bin/node' }, { pid: 8, name: '/bin/sh' }, { pid: 5, name: '/usr/local/bin/node' }]), 5);
  assert.equal(agentAmong([{ pid: 9, name: 'node' }, { pid: 8, name: '/bin/sh' }]), null);
});

// ps -axo pid=,ppid=,tty=,comm= on a Mac: Claude Code in a Terminal tab, Codex in VS Code's terminal, and one in iTerm2,
// whose shells hang from its own server process
const MAC_PROCESSES = [
  '    1     0 ??       /sbin/launchd',
  '  400     1 ??       /System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal',
  '  401   400 ttys001  login',
  '  402   401 ttys001  -zsh',
  '  403   402 ttys001  /usr/local/bin/claude',
  '  500     1 ??       /Applications/Visual Studio Code.app/Contents/MacOS/Electron',
  '  501   500 ??       /Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper.app/Contents/MacOS/Code Helper',
  '  502   501 ttys004  /bin/zsh',
  '  503   502 ttys004  /opt/homebrew/bin/codex',
  '  600     1 ??       /Applications/iTerm.app/Contents/MacOS/iTerm2',
  '  610     1 ??       /Users/me/Library/Application Support/iTerm2/iTermServer-3.5.0',
  '  611   610 ttys007  -zsh',
  '  612   611 ttys007  /usr/local/bin/claude',
].join('\n');

test('macOS: the process table, a chain of parents, the app and the terminal device', () => {
  const mac = require('../server/lib/building-blocks/agent-window-macos');
  const table = mac.parseProcessTable(MAC_PROCESSES);
  assert.equal(table.size, 13);
  assert.deepEqual(table.get(501), { pid: 501, ppid: 500, tty: '??', command: '/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper.app/Contents/MacOS/Code Helper' });
  assert.deepEqual(mac.chainOf(table, 403).map(each => each.pid), [403, 402, 401, 400]);
  // the app each agent runs in: Terminal; VS Code, not its helper; none for iTerm2's (its tab search finds it)
  const appOf = pid => mac.chainOf(table, pid).map(each => mac.appBundleOf(each.command)).find(Boolean) || null;
  assert.equal(appOf(403), '/System/Applications/Utilities/Terminal.app');
  assert.equal(appOf(503), '/Applications/Visual Studio Code.app');
  assert.equal(appOf(612), null);
  assert.equal(mac.ttyPath('ttys007'), '/dev/ttys007');
  assert.equal(mac.ttyPath('??'), null);
  assert.equal(mac.ttyPath('ttys0"; do shell script "x'), null, 'nothing but a device name reaches AppleScript');
  const [terminal, iterm] = mac.TERMINALS;
  assert.ok(terminal.bundle.test('/System/Applications/Utilities/Terminal.app') && iterm.bundle.test('/Applications/iTerm.app'));
  assert.match(terminal.script('/dev/ttys001'), /tty of t is "\/dev\/ttys001"/);
  assert.match(iterm.script('/dev/ttys007'), /tty of s is "\/dev\/ttys007"/);
});

test('focusAgentWindow refuses what is no process id', async () => {
  assert.deepEqual(await focusAgentWindow('1; calc'), { ok: false, reason: canFocusWindows ? 'gone' : 'unsupported' });
  assert.deepEqual(await focusAgentWindow(0), { ok: false, reason: canFocusWindows ? 'gone' : 'unsupported' });
});
