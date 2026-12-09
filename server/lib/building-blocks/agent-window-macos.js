// The agent's window on macOS (building-blocks/agent-window.js asks): the agent's parent processes, and bringing its
// window to the front.
//   The window: Terminal and iTerm2 are asked, through AppleScript, for the tab whose terminal device is the agent's,
// and select it (macOS asks you once to let Session Observer control them). Otherwise the app the agent runs in, the
// outermost .app among its parent processes (VS Code, Ghostty, WezTerm, …), comes to the front with its own window.
// iTerm2 starts shells from a server process of its own, so only its tab search finds it.
'use strict';
const { execFile, execFileSync } = require('child_process');

const TIMEOUT_MS = 4000;
const PARENTS_WALKED = 12;
const NOT_ALLOWED = /-1743|not allowed|Not authorized/i; // you did not let it control the app (Automation)

// `ps -axo pid=,ppid=,tty=,comm=` → pid → { pid, ppid, tty, command }; the command is the program's path
function parseProcessTable(output) {
  const table = new Map();
  for (const line of String(output).split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    if (match) table.set(Number(match[1]), { pid: Number(match[1]), ppid: Number(match[2]), tty: match[3], command: match[4] });
  }
  return table;
}

const processTable = () => parseProcessTable(execFileSync('ps', ['-axo', 'pid=,ppid=,tty=,comm='], { timeout: TIMEOUT_MS, encoding: 'utf8' }));

// a process and its parents, nearest first, up to launchd
function chainOf(table, pid) {
  const chain = [];
  for (let each = table.get(pid); each && chain.length < PARENTS_WALKED && !chain.includes(each); each = table.get(each.ppid)) {
    chain.push(each);
    if (each.ppid <= 1) break;
  }
  return chain;
}

// this process and its parents, nearest first: [{ pid, name }]
const processParents = startPid => chainOf(processTable(), startPid).map(each => ({ pid: each.pid, name: each.command }));

// the app a program runs from: its outermost .app folder (a helper app inside it counts as the app), or null
function appBundleOf(command) {
  const at = String(command).indexOf('.app/');
  return at < 0 ? null : command.slice(0, at + 4);
}

// the terminal device of a ps tty column: /dev/ttys003, or null for none (??)
const ttyPath = tty => (/^ttys?[0-9a-z]+$/i.test(tty || '') ? '/dev/' + tty : null);

// the terminals that can be asked for the tab of a terminal device: AppleScript that selects it, prints focused or nowindow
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
function runAppleScript(script) {
  return new Promise(resolve => {
    execFile('osascript', ['-e', script], { timeout: TIMEOUT_MS, encoding: 'utf8' }, (error, output, errors) => {
      if (!error) return resolve(String(output).trim() === 'focused' ? 'focused' : 'nowindow');
      resolve(NOT_ALLOWED.test(String(errors)) ? 'notAllowed' : 'failed');
    });
  });
}

// brings an app to the front, as a click on its Dock icon does → true when it did
const activateApp = bundle => new Promise(resolve => execFile('open', ['-a', bundle], { timeout: TIMEOUT_MS }, error => resolve(!error)));

// brings the window of a running agent process to the front → { ok, reason? }; reason: nowindow | notAllowed | failed
async function focusWindow(pid) {
  const table = processTable();
  const agent = table.get(pid);
  if (!agent) return { ok: false, reason: 'gone' };
  const runningApps = new Set([...table.values()].map(each => appBundleOf(each.command)).filter(Boolean));
  const tty = ttyPath(agent.tty);
  const refusedApps = [];
  if (tty) {
    for (const terminal of TERMINALS) {
      const bundle = [...runningApps].find(app => terminal.bundle.test(app));
      if (!bundle) continue;
      const answer = await runAppleScript(terminal.script(tty));
      if (answer === 'focused') return { ok: true };
      if (answer === 'notAllowed') refusedApps.push(bundle);
    }
  }
  // its app's front window: the app it runs in, or the one terminal that would not say which tab is its
  const app = chainOf(table, pid).map(each => appBundleOf(each.command)).find(Boolean) || (refusedApps.length === 1 ? refusedApps[0] : null);
  if (app && await activateApp(app)) return { ok: true };
  return { ok: false, reason: refusedApps.length ? 'notAllowed' : 'nowindow' };
}

module.exports = { processParents, focusWindow, parseProcessTable, chainOf, appBundleOf, ttyPath, TERMINALS };
