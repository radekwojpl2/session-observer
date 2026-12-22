// Focus: the hook notes the agent's process at SessionStart, the session says whether its window can be brought to
// the front, and POST /api/sessions/<id>/focus does it (this machine only). No test moves a real window: the
// sessions the server is asked to focus name a process that has ended, a process that started at another time (its id
// was reused), or the session has ended.
// Zero dependencies — run with `node --test test/server/focus-window.test.js`.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { freePort, waitFor, stopProcess } = require('../helpers');
const { createRecorder } = require('../../server/lib/building-blocks/event-recorder');
const { eventProblems } = require('../../server/lib/building-blocks/event-contract');
const { canFocusWindows, canPictureWindows, focusAgentWindow, pictureOfAgentWindow, textOfAgentWindow, stopPictures, agentProcess, ownAgentProcess, sameStart: sameStartOf } = require('../../server/lib/building-blocks/agent-window');

const ROOT = path.join(__dirname, '..', '..');
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'so-focus-'));
const SESSION_LOGS = path.join(DATA_DIR, 'sessions');
const ENDED_PID = 2147483000; // no process has this id
const STARTED = Date.parse('2026-12-01T10:00:00Z'); // when the recorded agents started
let PORT, base, server;

const env = () => ({ ...process.env, OBSERVER_DATA_DIR: DATA_DIR, OBSERVER_PORT: String(PORT), OBSERVER_AUTOSTART: '0' });
const recorder = createRecorder({ agent: 'claude', logDir: SESSION_LOGS, env: {} });
const sessionById = async id => (await (await fetch(base + '/api/sessions')).json()).find(session => session.id === id);
const picture = id => fetch(`${base}/api/sessions/${encodeURIComponent(id)}/picture?width=320`);
const text = id => fetch(`${base}/api/sessions/${encodeURIComponent(id)}/text`);
// fetch never sends a Host of its own: the status of a picture asked for under another name, as a rebound DNS name sends it
const pictureStatusUnderHost = (id, host, kind = 'picture') => new Promise((resolve, reject) => {
  http.get({ host: '127.0.0.1', port: PORT, path: `/api/sessions/${encodeURIComponent(id)}/${kind}`, headers: { Host: host } }, response => {
    response.resume();
    resolve(response.statusCode);
  }).on('error', reject);
});
const focus = (id, headers = { Origin: base }) => fetch(`${base}/api/sessions/${encodeURIComponent(id)}/focus`, { method: 'POST', headers });

before(async () => {
  PORT = await freePort();
  base = `http://127.0.0.1:${PORT}`;
  server = spawn(process.execPath, [path.join(ROOT, 'server', 'server.js')], { env: env(), stdio: 'ignore' });
  await waitFor(async () => (await fetch(base + '/api/health')).ok, 8000, server);
});

after(async () => {
  stopPictures(); // the picture helper would keep this process running until it has been idle a minute
  await stopProcess(server);
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

test('the recorder keeps a process id only when it is one, with when it started', () => {
  const lines = [];
  const memory = createRecorder({ agent: 'claude', logDir: '/nowhere', env: {}, append: (dir, id, ts, line) => lines.push(JSON.parse(line)) });
  memory.record('SessionStart', { source: 'startup' }, { sessionId: 's1', pid: 4242, pidStarted: STARTED });
  memory.record('SessionStart', { source: 'startup' }, { sessionId: 's1', pid: 'x', pidStarted: STARTED });
  memory.record('SessionStart', { source: 'startup' }, { sessionId: 's1', pid: -1, pidStarted: STARTED });
  memory.record('SessionStart', { source: 'startup' }, { sessionId: 's1', pid: 4242 });
  assert.deepEqual(lines.map(event => [event.pid, event.pidStarted]), [[4242, STARTED], [undefined, undefined], [undefined, undefined], [undefined, undefined]]);
  assert.deepEqual(eventProblems(lines[0]), []);
});

test('the recorder keeps why there is no process id, and only when there is none', () => {
  const lines = [];
  const memory = createRecorder({ agent: 'codex', logDir: '/nowhere', env: {}, append: (dir, id, ts, line) => lines.push(JSON.parse(line)) });
  memory.record('SessionStart', { source: 'startup' }, { sessionId: 's1', pidMissing: 'no agent among the parents: none' });
  memory.record('SessionStart', { source: 'startup' }, { sessionId: 's1', pid: 4242, pidStarted: STARTED, pidMissing: 'ignored' });
  memory.record('SessionStart', { source: 'startup' }, { sessionId: 's1', pidMissing: 'x'.repeat(900) });
  assert.equal(lines[0].pidMissing, 'no agent among the parents: none');
  assert.equal(lines[1].pidMissing, undefined);
  assert.equal(lines[2].pidMissing.length, 500, 'cut short');
  assert.deepEqual(eventProblems(lines[0]), []);
});

test('ownAgentProcess is this process, with when it started', () => {
  const own = ownAgentProcess();
  if (canFocusWindows) {
    assert.equal(own.pid, process.pid);
    assert.ok(sameStartOf(own.started, Date.now() - process.uptime() * 1000));
  } else assert.deepEqual(own, { missing: 'unsupported' });
});

test('agentProcess says why it found no agent', () => {
  const answer = agentProcess(2 ** 31 - 2); // no such process
  if (canFocusWindows) assert.match(answer.missing, /^(no agent among the parents: none|failed: )/);
  else assert.deepEqual(answer, { missing: 'unsupported' });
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
  if (canFocusWindows) {
    assert.ok(Number.isInteger(start.pid) && start.pid > 0, 'a process id on Windows');
    assert.ok(start.pidStarted > STARTED && start.pidStarted <= Date.now(), 'and when that process started');
    assert.equal(start.pidMissing, undefined);
  } else assert.deepEqual([start.pid, start.pidMissing], [undefined, 'unsupported']);
  assert.equal(events.find(event => event.event === 'UserPromptSubmit').pid, undefined);
});

test('a session can be focused while it runs with a known process, and the summary hides the process id', async () => {
  // a process that runs (this test's): the server's check of the agents' processes leaves it
  recorder.record('SessionStart', { source: 'startup', cwd: '/work' }, { sessionId: 'with-pid', pid: process.pid, pidStarted: STARTED });
  recorder.record('SessionStart', { source: 'startup', cwd: '/work' }, { sessionId: 'no-pid' });
  await waitFor(async () => !!(await sessionById('with-pid')) && !!(await sessionById('no-pid')));
  const withPid = await sessionById('with-pid');
  assert.equal(withPid.canFocus, canFocusWindows);
  assert.equal('pid' in withPid || 'pidStarted' in withPid, false);
  assert.equal((await sessionById('no-pid')).canFocus, false);
  assert.equal(withPid.canPicture, canPictureWindows);
  assert.equal((await sessionById('no-pid')).canPicture, false);
  // a known open process says so on every system, also where its window cannot be shown
  assert.equal(withPid.agentOpen, true);
  assert.equal((await sessionById('no-pid')).agentOpen, false);

  recorder.record('SessionEnd', { reason: 'exit' }, { sessionId: 'with-pid' });
  await waitFor(async () => (await sessionById('with-pid')).ended);
  assert.equal((await sessionById('with-pid')).canFocus, false);
  assert.equal((await sessionById('with-pid')).canPicture, false);
  assert.equal((await sessionById('with-pid')).agentOpen, false);
});

test('GET /api/sessions/<id>/picture says why it has no picture', async () => {
  recorder.record('SessionStart', { source: 'startup' }, { sessionId: 'picture-gone', pid: ENDED_PID, pidStarted: STARTED });
  recorder.record('SessionStart', { source: 'startup' }, { sessionId: 'picture-unknown' });
  await waitFor(async () => !!(await sessionById('picture-gone')) && !!(await sessionById('picture-unknown')));

  assert.equal((await picture('nope')).status, 404);
  assert.equal(await pictureStatusUnderHost('picture-gone', 'attacker.example:' + PORT), 403, 'a page on another name (DNS rebinding) gets nothing');
  assert.deepEqual(await (await picture('picture-unknown')).json(), { ok: false, reason: 'unknown' });
  assert.deepEqual(await (await picture('picture-gone')).json(), { ok: false, reason: canPictureWindows ? 'gone' : 'unsupported' });
});

// on Windows and macOS, a real picture (the PowerShell helper; screencapture): of the window this test runs in, when it
// has one (a CI runner may have none)
// the platform's own half of agent-window.js
const platformWindows = () => require(`../../server/lib/building-blocks/agent-window-${process.platform === 'win32' ? 'windows' : 'macos'}`);

test('macOS: the answer of a terminal tab, its text as rows, and the width of a PNG', () => {
  const { parseTabAnswer, screenOfText, pngWidth } = require('../../server/lib/building-blocks/agent-window-macos');
  assert.deepEqual(parseTabAnswer('found\t39958\ttrue\tfalse\t80\t3\nfirst\n❯ hi'),
    { window: '39958', inFront: true, minimized: false, cols: 80, rows: 3, text: 'first\n❯ hi' });
  assert.equal(parseTabAnswer('nowindow'), null);
  // the last rows of the text, padded to the window's rows and cut to its columns, in the default colors
  assert.deepEqual(screenOfText('one\ntwo\nthree\nfour\n', 3, 2), { cols: 3, rows: 2, cursor: null, lines: [[['thr', 7]], [['fou', 7]]] });
  assert.deepEqual(screenOfText('only', 10, 3).lines, [[['only', 7]], [], []]);
  const png = Buffer.alloc(24);
  png.write('IHDR', 12, 'latin1');
  png.writeUInt32BE(1140, 16);
  assert.equal(pngWidth(png), 1140);
  assert.equal(pngWidth(Buffer.from('not a png')), 0);
});

test('pictureOfAgentWindow answers with a JPEG or a reason, and refuses what is no process id', { timeout: 30000 }, async () => {
  assert.deepEqual(await pictureOfAgentWindow('1; calc', STARTED, 320), { ok: false, reason: canPictureWindows ? 'gone' : 'unsupported' });
  if (!canPictureWindows) return;
  // a process that runs, but did not start then: its id was given to another program
  assert.deepEqual(await pictureOfAgentWindow(process.pid, STARTED, 320), { ok: false, reason: 'gone' });
  const started = platformWindows().processParents(process.pid)[0].started;
  const result = await pictureOfAgentWindow(process.pid, started, 320);
  if (result.ok) {
    assert.deepEqual([...result.image.subarray(0, 3)], [0xff, 0xd8, 0xff], 'a JPEG');
    assert.match(result.window, /^\d+$/, 'and which window it is');
    assert.ok([true, false, null].includes(result.inFront), 'and whether its tab is the one in front');
  } else assert.ok(['nowindow', 'minimized', 'screenRecording', 'failed'].includes(result.reason), result.reason); // a CI runner may have no desktop
});

test('a session loses Focus when its agent process ends, or a newer session takes the process', () => {
  const { ingest, sessions, sessionSummary } = require('../../server/lib/features/sessions/sessions');
  const { checkAgentProcesses } = require('../../server/lib/features/sessions/sessions-service');
  const start = (id, pid, ts) => ingest({ event: 'SessionStart', session_id: id, ts, agent: 'claude', data: { source: 'startup' }, pid, pidStarted: STARTED });
  start('ended-process', ENDED_PID, '2026-12-01T10:00:01Z');
  start('taken-over', process.pid, '2026-12-01T10:00:02Z'); // then /resume another session in the same process
  start('took-over', process.pid, '2026-12-01T10:00:03Z');
  const canFocus = id => sessionSummary(sessions.get(id)).canFocus;
  assert.deepEqual([canFocus('ended-process'), canFocus('taken-over'), canFocus('took-over')], [canFocusWindows, canFocusWindows, canFocusWindows]);
  checkAgentProcesses();
  assert.deepEqual([canFocus('ended-process'), canFocus('taken-over'), canFocus('took-over')], [false, false, canFocusWindows]);
  // the Codex app runs several sessions in one process: one that goes on after a newer one started gets Focus back
  ingest({ event: 'UserPromptSubmit', session_id: 'taken-over', ts: '2026-12-01T10:00:05Z', agent: 'claude', data: { prompt: 'still here' } });
  checkAgentProcesses();
  assert.equal(canFocus('taken-over'), canFocusWindows);
  // started again in a new process: it can be focused again
  start('ended-process', process.pid, '2026-12-01T10:00:06Z');
  assert.equal(canFocus('ended-process'), canFocusWindows);
});

test('GET /api/sessions/<id>/text says why it has no text', async () => {
  recorder.record('SessionStart', { source: 'startup' }, { sessionId: 'text-gone', pid: ENDED_PID, pidStarted: STARTED });
  recorder.record('SessionStart', { source: 'startup' }, { sessionId: 'text-unknown' });
  await waitFor(async () => !!(await sessionById('text-gone')) && !!(await sessionById('text-unknown')));

  assert.equal((await text('nope')).status, 404);
  assert.equal(await pictureStatusUnderHost('text-gone', 'attacker.example:' + PORT, 'text'), 403, 'a page on another name (DNS rebinding) gets nothing');
  assert.deepEqual(await (await text('text-unknown')).json(), { ok: false, reason: 'unknown' });
  assert.deepEqual(await (await text('text-gone')).json(), { ok: false, reason: canPictureWindows ? 'gone' : 'unsupported' });
});

// on Windows and macOS, the real text of the console or terminal tab this test runs in, when it has one (a CI runner may
// have none)
test('textOfAgentWindow answers with the rows of colored text of the console, or a reason', { timeout: 30000 }, async () => {
  assert.deepEqual(await textOfAgentWindow('1; calc', STARTED), { ok: false, reason: canPictureWindows ? 'gone' : 'unsupported' });
  if (!canPictureWindows) return;
  assert.deepEqual(await textOfAgentWindow(process.pid, STARTED), { ok: false, reason: 'gone' });
  const started = platformWindows().processParents(process.pid)[0].started;
  const result = await textOfAgentWindow(process.pid, started);
  if (result.ok) {
    assert.ok(result.cols > 0 && result.rows > 0, 'its size');
    assert.equal(result.lines.length, result.rows, 'a line for each row');
    for (const line of result.lines) {
      assert.ok(line.reduce((width, [part]) => width + [...part].length, 0) <= result.cols, 'none wider than the console');
      for (const [, colors] of line) assert.ok(Number.isInteger(colors) && colors >= 0 && colors < 256, 'of its 16 × 16 colors');
    }
  } else assert.ok(['noconsole', 'notext', 'automation', 'failed'].includes(result.reason), result.reason); // a CI runner may have no console
});

test('a resumed session whose start names no process forgets the old one', async () => {
  recorder.record('SessionStart', { source: 'startup' }, { sessionId: 'resumed', pid: ENDED_PID, pidStarted: STARTED });
  recorder.record('SessionEnd', { reason: 'exit' }, { sessionId: 'resumed' });
  recorder.record('SessionStart', { source: 'resume' }, { sessionId: 'resumed' });
  await waitFor(async () => (await sessionById('resumed'))?.source === 'resume');
  const resumed = await sessionById('resumed');
  assert.equal(resumed.ended, false);
  assert.equal(resumed.canFocus, false);
});

test('a SessionStart written after the session ended does not start it again', async () => {
  const ts = new Date(Date.now() - 5000).toISOString(); // the hook took its time looking for the process
  recorder.record('SessionStart', { source: 'startup' }, { sessionId: 'late-start', ts: new Date(Date.now() - 6000).toISOString() });
  recorder.record('SessionEnd', { reason: 'exit' }, { sessionId: 'late-start' });
  recorder.record('SessionStart', { source: 'startup' }, { sessionId: 'late-start', ts, pid: ENDED_PID, pidStarted: STARTED });
  await waitFor(async () => (await sessionById('late-start'))?.eventCount === 3);
  const session = await sessionById('late-start');
  assert.equal(session.ended, true);
  assert.equal(session.canFocus, false);
});

test('POST /api/sessions/<id>/focus says why it could not', async () => {
  recorder.record('SessionStart', { source: 'startup' }, { sessionId: 'gone-pid', pid: ENDED_PID, pidStarted: STARTED });
  recorder.record('SessionStart', { source: 'startup' }, { sessionId: 'unknown-pid' });
  // a process that runs, but started after the agent did: its id was given to another program
  recorder.record('SessionStart', { source: 'startup' }, { sessionId: 'reused-pid', pid: process.pid, pidStarted: STARTED });
  await waitFor(async () => !!(await sessionById('gone-pid')) && !!(await sessionById('unknown-pid')) && !!(await sessionById('reused-pid')));

  assert.equal((await focus('nope')).status, 404);
  assert.equal((await focus('gone-pid', {})).status, 403, 'a POST must carry this server\'s Origin');
  assert.deepEqual(await (await focus('unknown-pid')).json(), { ok: false, reason: 'unknown' });
  assert.deepEqual(await (await focus('gone-pid')).json(), { ok: false, reason: canFocusWindows ? 'gone' : 'unsupported' });
  assert.deepEqual(await (await focus('reused-pid')).json(), { ok: false, reason: canFocusWindows ? 'gone' : 'unsupported' });
  assert.equal((await fetch(`${base}/api/sessions/gone-pid/focus`)).status, 404, 'only POST focuses');
});

test('the agent is the nearest parent of the hook that is not a shell', () => {
  const { agentAmong, programName } = require('../../server/lib/building-blocks/agent-window');
  assert.equal(programName('C:\\Windows\\System32\\cmd.exe'), 'cmd');
  assert.equal(programName('-zsh'), 'zsh');
  assert.equal(programName('/bin/bash'), 'bash');
  // Windows: the hook (node) under Git Bash under claude.exe
  assert.equal(agentAmong([{ pid: 9, name: 'node.exe' }, { pid: 8, name: 'bash.exe' }, { pid: 7, name: 'bash.exe' }, { pid: 5, name: 'claude.exe' }, { pid: 2, name: 'cmd.exe' }]), 5);
  // macOS: the hook under sh under Claude Code installed with npm (node)
  assert.equal(agentAmong([{ pid: 9, name: '/usr/local/bin/node' }, { pid: 8, name: '/bin/sh' }, { pid: 5, name: '/usr/local/bin/node' }]), 5);
  assert.equal(agentAmong([{ pid: 9, name: 'node' }, { pid: 8, name: '/bin/sh' }]), null);
  // Volta: its node.exe starts the real one, so the hook's own program right above it under the shell is not the agent
  assert.equal(agentAmong([{ pid: 9, name: 'node.exe' }, { pid: 8, name: 'node.exe' }, { pid: 7, name: 'bash.exe' }, { pid: 5, name: 'claude.exe' }]), 5);
  // an agent that runs the hook with no shell between them is still the agent
  assert.equal(agentAmong([{ pid: 9, name: 'node.exe' }, { pid: 5, name: 'codex.exe' }, { pid: 4, name: 'pwsh.exe' }]), 5);
});

// ps -axo pid=,ppid=,etime=,tty=,comm= on a Mac: Claude Code in a Terminal tab, Codex in VS Code's terminal, and one in
// iTerm2, whose shells hang from its own server process
const MAC_PROCESSES = [
  '    1     0 3-04:05:06 ??       /sbin/launchd',
  '  400     1    01:00:00 ??       /System/Applications/Utilities/Terminal.app/Contents/MacOS/Terminal',
  '  401   400    59:00 ttys001  login',
  '  402   401    59:00 ttys001  -zsh',
  '  403   402    58:30 ttys001  /usr/local/bin/claude',
  '  500     1    02:00:00 ??       /Applications/Visual Studio Code.app/Contents/MacOS/Electron',
  '  501   500    02:00:00 ??       /Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper.app/Contents/MacOS/Code Helper',
  '  502   501    10:00 ttys004  /bin/zsh',
  '  503   502    09:59 ttys004  /opt/homebrew/bin/codex',
  '  600     1    03:00:00 ??       /Applications/iTerm.app/Contents/MacOS/iTerm2',
  '  610     1    03:00:00 ??       /Users/me/Library/Application Support/iTerm2/iTermServer-3.5.0',
  '  611   610    00:05 ttys007  -zsh',
  '  612   611    00:04 ttys007  /usr/local/bin/claude',
].join('\n');
const PS_AT = Date.parse('2026-12-09T12:00:00Z');

test('macOS: the process table, a chain of parents, the app and the terminal device', () => {
  const mac = require('../../server/lib/building-blocks/agent-window-macos');
  const table = mac.parseProcessTable(MAC_PROCESSES, PS_AT);
  assert.equal(table.size, 13);
  assert.deepEqual(table.get(501), { pid: 501, ppid: 500, started: PS_AT - 2 * 3600e3, tty: '??', command: '/Applications/Visual Studio Code.app/Contents/Frameworks/Code Helper.app/Contents/MacOS/Code Helper' });
  assert.equal(table.get(1).started, PS_AT - ((3 * 24 + 4) * 3600 + 5 * 60 + 6) * 1000);
  assert.equal(table.get(612).started, PS_AT - 4000);
  assert.equal(mac.elapsedSeconds('nonsense'), null);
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

test('macOS: only the terminal the agent runs in is asked for its tab', () => {
  const mac = require('../../server/lib/building-blocks/agent-window-macos');
  const table = mac.parseProcessTable(MAC_PROCESSES, PS_AT);
  const asked = pid => mac.terminalsToAsk(table, pid).map(each => each.terminal.name);
  assert.deepEqual(asked(403), ['Terminal']);
  assert.deepEqual(asked(503), [], 'VS Code comes to the front, and no terminal asks for permission');
  assert.deepEqual(asked(612), ['iTerm2'], "iTerm2's server is no app, but its own: only iTerm2 is asked");
  // tmux: its server hangs from launchd, so every terminal that runs is asked
  const tmux = mac.parseProcessTable([MAC_PROCESSES, '  700     1    01:00:00 ??       /opt/homebrew/bin/tmux',
    '  701   700    00:10 ttys009  /usr/local/bin/claude'].join('\n'), PS_AT);
  assert.deepEqual(mac.terminalsToAsk(tmux, 701).map(each => each.terminal.name), ['Terminal', 'iTerm2']);
});

test('macOS: an agent in Herdr is shown by the Herdr app, not by its core or another terminal', async () => {
  const mac = require('../../server/lib/building-blocks/agent-window-macos');
  const core = '/Users/me/.local/share/herdr-core/active/Herdr Core.app/Contents/MacOS/herdr-core';
  const app = '/Applications/Herdr.app/Contents/MacOS/herdr-app';
  // omp's launcher starts omp, so the terminal's first process is two up
  const terminals = [`  800     1    01:00:00 ??       ${core}`, '  801   800    00:30 ttys010  -zsh', '  802   801    00:20 ttys010  /Users/me/.bun/bin/omp', '  803   802    00:20 ttys010  /Users/me/.bun/bin/bun'];
  const open = mac.parseProcessTable([MAC_PROCESSES, ...terminals, `  810     1    00:40 ??       ${app}`].join('\n'), PS_AT);
  const herdr = mac.herdrOf(open, 803);
  assert.deepEqual(herdr, { core, first: 801, app, bundle: '/Applications/Herdr.app' });
  assert.equal(mac.appOfAgent(open, 803), '/Applications/Herdr.app');
  assert.deepEqual(mac.terminalsToAsk(open, 803), [], 'no other terminal asks for permission');
  assert.equal(mac.herdrOf(open, 403), null, 'an agent in Terminal leaves an open Herdr alone');
  assert.equal(mac.herdrOf(mac.parseProcessTable([MAC_PROCESSES, ...terminals].join('\n'), PS_AT), 803), null, 'its app is closed');

  const asked = [];
  const ask = async (program, args) => {
    asked.push([program, ...args]);
    return args[0] === 'ls' ? '{"terminals":[{"address":"t1"},{"address":"t3"}]}' : args[0] === 'get' ? JSON.stringify({ pid: { t1: 700, t3: 801 }[args[1]] }) : '{}';
  };
  assert.equal(await mac.showHerdrTerminal(herdr, ask), true);
  assert.deepEqual(asked.at(-1), [app, 'do', 'agent.focus', '--terminal', 't3']);
  assert.equal(await mac.showHerdrTerminal({ ...herdr, first: 999 }, ask), false);
  assert.equal(await mac.showHerdrTerminal(herdr, async () => { throw new Error('no answer'); }), false);
});

// agent-window-macos.js with stand-ins for the programs it runs: answer(program, args) → what it prints; it throws when
// the program fails. ran: each run, as [program, ...args]
function macWith(answer) {
  const childProcess = require('node:child_process');
  const file = require.resolve('../../server/lib/building-blocks/agent-window-macos');
  const { execFile } = childProcess, loaded = require.cache[file], ran = [];
  childProcess.execFile = (program, args, options, done) => {
    ran.push([program, ...args]);
    let output, error = null;
    try { output = answer(program, args) || ''; } catch (failure) { error = failure; }
    setImmediate(() => done(error, output || '', error ? error.message : ''));
  };
  delete require.cache[file];
  try { return { mac: require(file), ran }; } finally {
    childProcess.execFile = execFile;
    if (loaded) require.cache[file] = loaded; else delete require.cache[file];
  }
}
const HERDR_CORE = '/Users/me/.local/share/herdr-core/active/Herdr Core.app/Contents/MacOS/herdr-core';
const HERDR_APP = '/Applications/Herdr.app/Contents/MacOS/Herdr';
const HERDR_PROCESSES = [MAC_PROCESSES, '  800     1    01:00:00 ??       ' + HERDR_CORE, '  801   800    00:30 ttys010  -zsh',
  '  802   801    00:20 ttys010  /usr/local/bin/claude', '  810     1    00:40 ??       ' + HERDR_APP].join('\n');
const startedAgo = seconds => Date.now() - seconds * 1000;

test('macOS: Focus opens Herdr and then shows the terminal of the agent', async () => {
  let refuses = false;
  const { mac, ran } = macWith((program, args) => {
    if (program === 'ps') return HERDR_PROCESSES;
    if (program === HERDR_CORE) return args[0] === 'ls' ? '{"terminals":[{"address":"t1"},{"address":"t2"}]}' : JSON.stringify({ pid: args[1] === 't2' ? 801 : 700 });
    if (program === HERDR_APP && refuses) throw new Error('refused');
  });
  assert.deepEqual(await mac.focusWindow(802, startedAgo(20)), { ok: true });
  assert.deepEqual(ran.slice(1), [['open', '-a', '/Applications/Herdr.app'], [HERDR_CORE, 'ls', '--json'], [HERDR_CORE, 'get', 't1', '--json'],
    [HERDR_CORE, 'get', 't2', '--json'], [HERDR_APP, 'do', 'agent.focus', '--terminal', 't2']]);
  refuses = true;
  assert.deepEqual(await mac.focusWindow(802, startedAgo(20)), { ok: true }, 'its window is in front all the same');
  assert.deepEqual(await mac.focusWindow(802, startedAgo(9000)), { ok: false, reason: 'gone' }, 'another process has its id');
});

test('macOS: Focus selects the tab in Terminal, and says when it may not', async () => {
  let failure = null;
  const { mac, ran } = macWith(program => {
    if (program === 'ps') return HERDR_PROCESSES;
    if (failure && (program === 'open' || program === 'osascript')) throw new Error(failure);
    return program === 'osascript' ? 'focused\n' : '';
  });
  assert.deepEqual(await mac.focusWindow(403, startedAgo(58 * 60 + 30)), { ok: true });
  assert.deepEqual(ran.map(each => each[0]), ['ps', 'osascript'], 'an open Herdr is left alone');
  failure = 'Not authorized to send Apple events (-1743)';
  assert.deepEqual(await mac.focusWindow(403, startedAgo(58 * 60 + 30)), { ok: false, reason: 'notAllowed' });
});

test('macOS: the picture of an agent in Herdr is of the window of the Herdr app', async () => {
  const png = Buffer.alloc(24);
  png.write('IHDR', 12, 'latin1');
  png.writeUInt32BE(1140, 16);
  let windows = '[{"id":"77","onscreen":true}]';
  const { mac, ran } = macWith((program, args) => {
    if (program === 'ps') return HERDR_PROCESSES;
    if (program === 'osascript') return /CGWindowListCopyWindowInfo/.test(args[3]) ? windows : 'true';
    if (program === 'screencapture') fs.writeFileSync(args.at(-1), png);
    if (program === 'sips') fs.writeFileSync(args.at(-1), 'jpeg');
  });
  const picture = await mac.pictureOfWindow(802, startedAgo(20), 320);
  assert.deepEqual({ ...picture, image: String(picture.image) }, { ok: true, image: 'jpeg', window: '77', inFront: null });
  assert.equal(ran.find(each => each[0] === 'osascript').at(-1), '810', 'the windows of the Herdr app, not of its core');
  assert.ok(ran.find(each => each[0] === 'sips').includes('320'), 'made smaller');
  windows = '[]';
  assert.deepEqual(await mac.pictureOfWindow(802, startedAgo(20), 320), { ok: false, reason: 'nowindow' });
});

test('two readings of one start count as the same within a few seconds', () => {
  const { sameStart } = require('../../server/lib/building-blocks/agent-window');
  assert.equal(sameStart(STARTED, STARTED + 1500), true);
  assert.equal(sameStart(STARTED, STARTED + 60000), false);
  assert.equal(sameStart(STARTED, null), false);
});

test('focusAgentWindow refuses what is no process id', async () => {
  assert.deepEqual(await focusAgentWindow('1; calc', STARTED), { ok: false, reason: canFocusWindows ? 'gone' : 'unsupported' });
  assert.deepEqual(await focusAgentWindow(0, STARTED), { ok: false, reason: canFocusWindows ? 'gone' : 'unsupported' });
  assert.deepEqual(await focusAgentWindow(process.pid, null), { ok: false, reason: canFocusWindows ? 'gone' : 'unsupported' });
});
