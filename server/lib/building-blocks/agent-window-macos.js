// The agent's window on macOS (building-blocks/agent-window.js asks): the agent's parent processes, and bringing its
// window to the front.
//   The window: the app the agent runs in, the outermost .app among its parent processes. When that is Terminal or
// iTerm2, it is asked, through AppleScript, for the tab whose terminal device is the agent's, and selects it (macOS asks
// you once to let Session Observer control it). Any other app (VS Code, Ghostty, WezTerm, …) comes to the front with its
// own window, and no terminal is asked. iTerm2 starts shells from a server process of its own, so an agent with no app
// among its parents is looked for in the tabs of the terminals that run.
//   Herdr: its terminals run under herdr-core, an app of its own with no window, so the app is Herdr.app, and Focus asks
// it to show the agent's terminal.
'use strict';
/** @import { AgentTab, ConsoleScreen, FocusResult, Herdr, ParentProcess, ProcessRow, ProcessTable, TabAnswer, Terminal, WindowPicture, WindowText } from './process-types' */
const { execFile, execFileSync } = require('child_process');
const { sameStart } = require('./agent-window');
const { list, record, str } = require('./json-guards');

const TIMEOUT_MS = 4000;
const PARENTS_WALKED = 12;
const NOT_ALLOWED = /-1743|not allowed|Not authorized/i; // you did not let it control the app (Automation)

// ps's elapsed time, [[dd-]hh:]mm:ss → seconds, or null
/** @type {(etime: unknown) => number | null} */
function elapsedSeconds(etime) {
  const parts = /^(?:(?<days>\d+)-)?(?:(?<hours>\d+):)?(?<minutes>\d+):(?<seconds>\d+)$/.exec(String(etime))?.groups;
  return parts ? ((Number(parts.days || 0) * 24 + Number(parts.hours || 0)) * 60 + Number(parts.minutes)) * 60 + Number(parts.seconds) : null;
}

// `ps -axo pid=,ppid=,etime=,tty=,comm=` → pid → { pid, ppid, started, tty, command }; the command is the program's
// path, started when it started (ms since 1970, to the second; `now`: when ps ran)
/** @type {(output: unknown, now?: number) => ProcessTable} */
function parseProcessTable(output, now = Date.now()) {
  /** @type {ProcessTable} */
  const table = new Map();
  for (const line of String(output).split('\n')) {
    const row = /^\s*(?<pid>\d+)\s+(?<ppid>\d+)\s+(?<etime>\S+)\s+(?<tty>\S+)\s+(?<command>.+?)\s*$/.exec(line)?.groups;
    if (!row) continue;
    const elapsed = elapsedSeconds(row.etime);
    table.set(Number(row.pid), { pid: Number(row.pid), ppid: Number(row.ppid), started: elapsed === null ? null : now - elapsed * 1000, tty: row.tty, command: row.command });
  }
  return table;
}

const PS_ARGUMENTS = ['-axo', 'pid=,ppid=,etime=,tty=,comm='];
// the hook's (it waits anyway); the server's own does not hold up its other requests
const processTable = () => parseProcessTable(execFileSync('ps', PS_ARGUMENTS, { timeout: TIMEOUT_MS, encoding: 'utf8' }));
/** @type {() => Promise<ProcessTable>} */
const processTableLater = () => new Promise((resolve, reject) => execFile('ps', PS_ARGUMENTS, { timeout: TIMEOUT_MS, encoding: 'utf8' },
  (error, output) => (error ? reject(error) : resolve(parseProcessTable(output)))));

// a process and its parents, nearest first, up to launchd
/** @type {(table: ProcessTable, pid: number) => ProcessRow[]} */
function chainOf(table, pid) {
  /** @type {ProcessRow[]} */
  const chain = [];
  for (let each = table.get(pid); each && chain.length < PARENTS_WALKED && !chain.includes(each); each = table.get(each.ppid)) {
    chain.push(each);
    if (each.ppid <= 1) break;
  }
  return chain;
}

// this process and its parents, nearest first: [{ pid, started, name }]
/** @type {(startPid: number) => ParentProcess[]} */
const processParents = startPid => chainOf(processTable(), startPid).map(each => ({ pid: each.pid, started: each.started, name: each.command }));

// the app a program runs from: its outermost .app folder (a helper app inside it counts as the app), or null
/** @type {(command: string) => string | null} */
function appBundleOf(command) {
  const at = String(command).indexOf('.app/');
  return at < 0 ? null : command.slice(0, at + 4);
}

// the Herdr an agent runs in → { core, first, app, bundle }, or null when it runs in none, or its app is not open. core:
// the program of herdr-core (or hc, its short name) among the agent's parents; first: the process right under it, the
// first of the agent's terminal (the agent itself may be the child of a launcher, as omp's); app: the program of Herdr.app
/** @type {(table: ProcessTable, pid: number) => Herdr | null} */
function herdrOf(table, pid) {
  const chain = chainOf(table, pid);
  const at = chain.findIndex(each => /(?:^|\/)(?:herdr-core|hc)$/.test(each.command));
  if (at < 1) return null;
  const app = [...table.values()].find(each => /\/Herdr\.app\/Contents\/MacOS\/[^/]+$/.test(each.command));
  return app ? { core: chain[at].command, first: chain[at - 1].pid, app: app.command, bundle: appBundleOf(app.command) } : null;
}

// the app whose window shows the agent: Herdr's, or the nearest one among its parents; null for none
/** @type {(table: ProcessTable, pid: number) => string | null} */
const appOfAgent = (table, pid) => herdrOf(table, pid)?.bundle || chainOf(table, pid).map(each => appBundleOf(each.command)).find(Boolean) || null;

// what a program prints; rejects when it fails
/** @type {(program: string, args: string[]) => Promise<string>} */
const outputOf = (program, args) => new Promise((resolve, reject) => execFile(program, args, { timeout: TIMEOUT_MS, encoding: 'utf8' },
  (error, output) => (error ? reject(error) : resolve(output))));

// asks Herdr to show the terminal whose first process is herdr.first → true when it did
/** @type {(herdr: Pick<Herdr, 'core' | 'first' | 'app'>, ask?: typeof outputOf) => Promise<boolean>} */
async function showHerdrTerminal(herdr, ask = outputOf) {
  try {
    for (const terminal of list(record(JSON.parse(await ask(herdr.core, ['ls', '--json']))).terminals)) {
      const address = str(record(terminal).address);
      if (!address) continue;
      if (record(JSON.parse(await ask(herdr.core, ['get', address, '--json']))).pid !== herdr.first) continue;
      await ask(herdr.app, ['do', 'agent.focus', '--terminal', address]);
      return true;
    }
  } catch { /* its window is in front all the same */ }
  return false;
}

// the terminal device of a ps tty column: /dev/ttys003, or null for none (??)
/** @type {(tty: string | null | undefined) => string | null} */
const ttyPath = tty => (/^ttys?[0-9a-z]+$/i.test(tty || '') ? '/dev/' + tty : null);

// the terminals that can be asked for the tab of a terminal device: AppleScript that selects it, prints focused or nowindow
/** @type {Terminal[]} */
const TERMINALS = [
  {
    name: 'Terminal', bundle: /\/Terminal\.app$/,
    script: tty => `tell application id "com.apple.Terminal"
  repeat with w in windows
    repeat with t in tabs of w
      if tty of t is "${tty}" then
        set miniaturized of w to false
        set selected of t to true
        set index of w to 1
        activate
        return "focused"
      end if
    end repeat
  end repeat
end tell
return "nowindow"`,
  },
  {
    name: 'iTerm2', bundle: /\/iTerm2?\.app$/,
    script: tty => `tell application id "com.googlecode.iterm2"
  repeat with w in windows
    repeat with t in tabs of w
      repeat with s in sessions of t
        if tty of s is "${tty}" then
          select w
          select t
          select s
          activate
          return "focused"
        end if
      end repeat
    end repeat
  end repeat
end tell
return "nowindow"`,
  },
];

// runs AppleScript → focused | nowindow | notAllowed | failed
/** @type {(script: string) => Promise<'focused' | 'nowindow' | 'notAllowed' | 'failed'>} */
function runAppleScript(script) {
  return new Promise(resolve => {
    execFile('osascript', ['-e', script], { timeout: TIMEOUT_MS, encoding: 'utf8' }, (error, output, errors) => {
      if (!error) return resolve(String(output).trim() === 'focused' ? 'focused' : 'nowindow');
      resolve(NOT_ALLOWED.test(String(errors)) ? 'notAllowed' : 'failed');
    });
  });
}

// brings an app to the front, as a click on its Dock icon does → true when it did
/** @type {(bundle: string) => Promise<boolean>} */
const activateApp = bundle => new Promise(resolve => execFile('open', ['-a', bundle], { timeout: TIMEOUT_MS }, error => resolve(!error)));

// the terminals to ask for the agent's tab: the one it runs in; iTerm2 when its server is among the agent's parents;
// every one that runs when it has no app (tmux, ssh); none when it runs in another app → [{ terminal, bundle }]
/** @type {(table: ProcessTable, pid: number) => { terminal: Terminal, bundle: string }[]} */
function terminalsToAsk(table, pid) {
  const chain = chainOf(table, pid);
  const app = appOfAgent(table, pid);
  const runningApps = app ? [app] : [...new Set([...table.values()].map(each => appBundleOf(each.command)).filter(each => each !== null))];
  const terminals = TERMINALS.flatMap(terminal => {
    const bundle = runningApps.find(each => terminal.bundle.test(each));
    return bundle ? [{ terminal, bundle }] : [];
  });
  const underITermServer = chain.some(each => /iTermServer/.test(each.command));
  const iTerm = terminals.filter(each => each.terminal.name === 'iTerm2');
  return underITermServer && iTerm.length ? iTerm : terminals;
}

// brings the window of a running agent process to the front → { ok, reason? }; reason: gone | nowindow | notAllowed | failed
// `started`: when the agent started (ms since 1970): a process with its id that started at another time is not it
/** @type {(pid: number, started: number) => Promise<FocusResult>} */
async function focusWindow(pid, started) {
  const table = await processTableLater();
  const agent = table.get(pid);
  if (!agent || !sameStart(agent.started, started)) return { ok: false, reason: 'gone' };
  const tty = ttyPath(agent.tty);
  /** @type {string[]} */
  const refusedApps = [];
  const asked = tty ? terminalsToAsk(table, pid) : [];
  if (tty) {
    for (const { terminal, bundle } of asked) {
      const answer = await runAppleScript(terminal.script(tty));
      if (answer === 'focused') return { ok: true };
      if (answer === 'notAllowed') refusedApps.push(bundle);
    }
  }
  // its app's front window: the app it runs in, or the only terminal there was to ask, when it would not say which tab is
  // its (with others running, it may not be the agent's)
  const app = appOfAgent(table, pid) || (asked.length === 1 && refusedApps.length === 1 ? refusedApps[0] : null);
  if (app && await activateApp(app)) {
    const herdr = herdrOf(table, pid);
    if (herdr) await showHerdrTerminal(herdr);
    return { ok: true };
  }
  return { ok: false, reason: refusedApps.length ? 'notAllowed' : 'nowindow' };
}

// ---- pictures and text (Home's Running section)
//   The agent's tab, asked of Terminal or iTerm2 through AppleScript, says which window it is, whether it is the tab in
// front, the window's size in characters and the text it shows. Terminal's window id is the system's window number,
// which screencapture takes; iTerm2's is looked for among its windows, as is the front window of any other app the
// agent runs in (VS Code, Ghostty, …: those say no tab and no text). Pictures need macOS's Screen Recording permission
// for the app the server was started from; text needs the Automation permission Focus asks for.

// AppleScript that finds the tab of a terminal device and answers
// "found<TAB><window id><TAB><in front><TAB><minimized><TAB><cols><TAB><rows>", then, with the text, a line feed and the
// text the tab shows; or "nowindow". Tabs and sessions are named by index: `contents of t` of a loop's variable
// would be the variable's own contents, not the tab's text.
/** @type {Record<string, (tty: string, withText: boolean) => string>} */
const TAB_SCRIPTS = {
  Terminal: (tty, withText) => `tell application id "com.apple.Terminal"
  set sep to character id 9
  repeat with w in windows
    repeat with i from 1 to count of tabs of w
      if tty of tab i of w is "${tty}" then
        set answer to "found" & sep & (id of w as text) & sep & (selected of tab i of w as text) & sep & (miniaturized of w as text) & sep & (number of columns of tab i of w as text) & sep & (number of rows of tab i of w as text)
        ${withText ? 'set answer to answer & linefeed & (contents of tab i of w)' : ''}
        return answer
      end if
    end repeat
  end repeat
end tell
return "nowindow"`,
  iTerm2: (tty, withText) => `tell application id "com.googlecode.iterm2"
  set sep to character id 9
  repeat with w in windows
    repeat with j from 1 to count of tabs of w
      repeat with k from 1 to count of sessions of tab j of w
        set s to session k of tab j of w
        if tty of s is "${tty}" then
          set inFront to (unique id of current session of w) is (unique id of s)
          set answer to "found" & sep & (id of w as text) & sep & (inFront as text) & sep & "false" & sep & (columns of s as text) & sep & (rows of s as text)
          ${withText ? 'set answer to answer & linefeed & (contents of session k of tab j of w)' : ''}
          return answer
        end if
      end repeat
    end repeat
  end repeat
end tell
return "nowindow"`,
};

// runs AppleScript → { output } | { reason: 'notAllowed' | 'failed' }
/** @type {(script: string, language?: string, args?: string[]) => Promise<{ output?: string, reason?: string }>} */
function askAppleScript(script, language = 'AppleScript', args = []) {
  return new Promise(resolve => {
    execFile('osascript', ['-l', language, '-e', script, ...args], { timeout: TIMEOUT_MS, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }, (error, output, errors) => {
      if (!error) return resolve({ output: String(output).replace(/\n$/, '') });
      resolve({ reason: NOT_ALLOWED.test(String(errors)) ? 'notAllowed' : 'failed' });
    });
  });
}

// a tab script's answer → { window, inFront, minimized, cols, rows, text? }, or null for nowindow
/** @type {(output: unknown) => TabAnswer | null} */
function parseTabAnswer(output) {
  const [head, ...rest] = String(output).split('\n');
  const fields = head.split('\t');
  if (fields[0] !== 'found' || fields.length < 6) return null;
  return { window: fields[1], inFront: fields[2] === 'true', minimized: fields[3] === 'true', cols: Number(fields[4]) || 0, rows: Number(fields[5]) || 0, text: rest.join('\n') };
}

// the text a tab shows → the screen the dashboard draws: { cols, rows, cursor: null, lines } with a line for each row, in
// the terminal's own colors (7 on 0: AppleScript gives no colors) and no cursor (it gives no cursor either)
/** @type {(text: unknown, cols: number, rows: number) => ConsoleScreen} */
function screenOfText(text, cols, rows) {
  const lines = String(text).replace(/\r/g, '').replace(/\n$/, '').split('\n').slice(-rows);
  while (lines.length < rows) lines.push('');
  return { cols, rows, cursor: null, lines: lines.map(line => {
    const shown = [...line].slice(0, cols).join('');
    return shown ? [[shown, 7]] : [];
  }) };
}

// the agent's tab in the terminal it runs in → { found: tab answer, terminal } | { reason: nowindow | notAllowed | failed }
/** @type {(table: ProcessTable, pid: number, withText: boolean) => Promise<AgentTab>} */
async function agentTab(table, pid, withText) {
  const tty = ttyPath(table.get(pid)?.tty);
  if (!tty) return { reason: 'noconsole' };
  let reason = 'nowindow';
  for (const { terminal, bundle } of terminalsToAsk(table, pid)) {
    const answer = await askAppleScript(TAB_SCRIPTS[terminal.name](tty, withText));
    const found = answer.output && parseTabAnswer(answer.output);
    if (found) return { found, terminal, bundle };
    if (answer.reason === 'notAllowed') reason = 'notAllowed';
    else if (answer.reason && reason !== 'notAllowed') reason = 'failed';
  }
  return { reason };
}

// the process of an app (its main program, which owns its windows): the one among the agent's parents, else any that runs
/** @type {(table: ProcessTable, pid: number, bundle: string) => ProcessRow | null} */
function appProcessOf(table, pid, bundle) {
  /** @type {(each: ProcessRow) => boolean} */
  const isMain = each => String(each.command).startsWith(bundle + '/Contents/MacOS/');
  return chainOf(table, pid).find(isMain) || [...table.values()].find(isMain) || null;
}

// the system's windows of a process, front first, as screencapture can take them: [{ id, onscreen }] (the menu bar's
// strips and hidden helper windows left out)
const WINDOWS_SCRIPT = `ObjC.import('CoreGraphics');
function run(argv) {
  const pid = Number(argv[0]);
  const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll | $.kCGWindowListExcludeDesktopElements, 0))) || [];
  return JSON.stringify(list.filter(w => w.kCGWindowOwnerPID === pid && w.kCGWindowLayer === 0 && w.kCGWindowAlpha > 0
    && w.kCGWindowBounds.Width >= 120 && w.kCGWindowBounds.Height >= 80).map(w => ({ id: String(w.kCGWindowNumber), onscreen: !!w.kCGWindowIsOnscreen })));
}`;
/** @type {(pid: number) => Promise<{ id: string, onscreen: boolean }[]>} */
async function windowsOfProcess(pid) {
  const answer = await askAppleScript(WINDOWS_SCRIPT, 'JavaScript', [String(pid)]);
  try { return answer.output ? /** @type {{ id: string, onscreen: boolean }[]} */ (JSON.parse(answer.output)) : []; } catch { return []; }
}

// whether this server may record the screen; the first time it may not, macOS is asked once to let it (that puts the
// app it runs from in System Settings → Privacy & Security → Screen Recording, to turn on)
const PERMISSION_SCRIPT = `ObjC.import('CoreGraphics');
ObjC.bindFunction('CGPreflightScreenCaptureAccess', ['bool', []]);
ObjC.bindFunction('CGRequestScreenCaptureAccess', ['bool', []]);
function run(argv) { return String($.CGPreflightScreenCaptureAccess() || (argv[0] === 'ask' && $.CGRequestScreenCaptureAccess())); }`;
const PERMISSION_REUSE_MS = 10000;
/** @type {{ at: number, allowed: boolean } | null} */
let screenPermission = null; // { at, allowed }
let permissionAsked = false;
async function mayRecordScreen() {
  if (screenPermission && Date.now() - screenPermission.at < PERMISSION_REUSE_MS) return screenPermission.allowed;
  const ask = !permissionAsked;
  permissionAsked = true;
  const answer = await askAppleScript(PERMISSION_SCRIPT, 'JavaScript', [ask ? 'ask' : 'check']);
  screenPermission = { at: Date.now(), allowed: answer.output === 'true' };
  return screenPermission.allowed;
}

// a PNG's width, from its header, or 0
/** @type {(image: Buffer) => number} */
const pngWidth = image => (image.length >= 24 && image.toString('latin1', 12, 16) === 'IHDR' ? image.readUInt32BE(16) : 0);

/** @type {(program: string, args: string[]) => Promise<boolean>} */
const run = (program, args) => new Promise(resolve => execFile(program, args, { timeout: TIMEOUT_MS }, error => resolve(!error)));

// a picture of a system window, at most maxWidth pixels wide → a JPEG Buffer, or null
/** @type {(windowId: string, maxWidth: number) => Promise<Buffer | null>} */
async function pictureOfSystemWindow(windowId, maxWidth) {
  const fs = require('fs'), os = require('os'), path = require('path');
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'so-window-'));
  const png = path.join(folder, 'window.png'), jpeg = path.join(folder, 'window.jpg');
  try {
    if (!await run('screencapture', ['-x', '-o', '-l', String(windowId), '-t', 'png', png]) || !fs.existsSync(png)) return null;
    const width = pngWidth(fs.readFileSync(png));
    const resize = width > maxWidth ? ['--resampleWidth', String(maxWidth)] : [];
    if (!await run('sips', ['-s', 'format', 'jpeg', '-s', 'formatOptions', '75', ...resize, png, '--out', jpeg])) return null;
    return fs.readFileSync(jpeg);
  } catch { return null; } finally { fs.rmSync(folder, { recursive: true, force: true }); }
}

// a picture of a running agent process's window → { ok, image?: Buffer (JPEG), window?, inFront?, reason? }; `started`:
// when it started. window: the system's window number, the same for agents in the tabs of one window; inFront: false
// when another tab of it shows, so the picture is of that tab, null when it can't tell.
// reason: gone | nowindow | minimized | screenRecording (not allowed to record the screen) | failed
/** @type {(pid: number, started: number, maxWidth: number) => Promise<WindowPicture>} */
async function pictureOfWindow(pid, started, maxWidth) {
  const table = await processTableLater();
  const agent = table.get(pid);
  if (!agent || !sameStart(agent.started, started)) return { ok: false, reason: 'gone' };
  const tab = await agentTab(table, pid, false);
  const { found } = tab;
  if (found?.minimized) return { ok: false, reason: 'minimized', window: found.window };
  // the app whose window it is: the terminal that has the tab, or the app the agent runs in
  const bundle = tab.bundle || appOfAgent(table, pid);
  const app = bundle && appProcessOf(table, pid, bundle);
  if (!app) return { ok: false, reason: 'nowindow' };
  const windows = await windowsOfProcess(app.pid);
  const window = (found && windows.find(each => each.id === found.window)) || windows.find(each => each.onscreen) || windows[0];
  if (!window) return { ok: false, reason: 'nowindow' };
  if (!await mayRecordScreen()) return { ok: false, reason: 'screenRecording' };
  const image = await pictureOfSystemWindow(window.id, maxWidth);
  if (!image) return { ok: false, reason: 'failed' };
  return { ok: true, image, window: window.id, inFront: found && found.window === window.id ? found.inFront : null };
}

// the text a running agent process's terminal tab shows → { ok, window?, cols?, rows?, cursor?, lines?, reason? }
// (lines: runs of [text, colors] for each row, as on Windows). reason: gone | noconsole (it has no terminal: a desktop
// app's) | notext (its terminal is not Terminal or iTerm2, which can't be asked) | automation (not allowed to ask it) |
// failed
/** @type {(pid: number, started: number) => Promise<WindowText>} */
async function textOfWindow(pid, started) {
  const table = await processTableLater();
  const agent = table.get(pid);
  if (!agent || !sameStart(agent.started, started)) return { ok: false, reason: 'gone' };
  const tab = await agentTab(table, pid, true);
  if (tab.found) {
    const { window, cols, rows, text } = tab.found;
    if (!cols || !rows) return { ok: false, reason: 'failed' };
    return { ok: true, window, ...screenOfText(text, cols, rows) };
  }
  const reason = { noconsole: 'noconsole', notAllowed: 'automation', failed: 'failed' }[String(tab.reason)] || 'notext';
  return { ok: false, reason };
}

// nothing keeps running between pictures on macOS
function stopPictures() {}

module.exports = { processParents, focusWindow, pictureOfWindow, textOfWindow, stopPictures, parseProcessTable, elapsedSeconds, chainOf, appBundleOf, ttyPath, terminalsToAsk, TERMINALS, herdrOf, appOfAgent, showHerdrTerminal,
  parseTabAnswer, screenOfText, pngWidth, appProcessOf };
