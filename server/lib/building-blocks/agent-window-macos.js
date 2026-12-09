// The agent's window on macOS (building-blocks/agent-window.js asks): the agent's parent processes, and bringing its
// window to the front.
//   The window: the app the agent runs in, the outermost .app among its parent processes. When that is Terminal or
// iTerm2, it is asked, through AppleScript, for the tab whose terminal device is the agent's, and selects it (macOS asks
// you once to let Session Observer control it). Any other app (VS Code, Ghostty, WezTerm, …) comes to the front with its
// own window, and no terminal is asked. iTerm2 starts shells from a server process of its own, so an agent with no app
// among its parents is looked for in the tabs of the terminals that run.
'use strict';
const { execFile, execFileSync } = require('child_process');
const { sameStart } = require('./agent-window');

const TIMEOUT_MS = 4000;
const PARENTS_WALKED = 12;
const NOT_ALLOWED = /-1743|not allowed|Not authorized/i; // you did not let it control the app (Automation)

// ps's elapsed time, [[dd-]hh:]mm:ss → seconds, or null
function elapsedSeconds(etime) {
  const match = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(String(etime));
  return match ? ((Number(match[1] || 0) * 24 + Number(match[2] || 0)) * 60 + Number(match[3])) * 60 + Number(match[4]) : null;
}

// `ps -axo pid=,ppid=,etime=,tty=,comm=` → pid → { pid, ppid, started, tty, command }; the command is the program's
// path, started when it started (ms since 1970, to the second; `now`: when ps ran)
function parseProcessTable(output, now = Date.now()) {
  const table = new Map();
  for (const line of String(output).split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    if (!match) continue;
    const elapsed = elapsedSeconds(match[3]);
    table.set(Number(match[1]), { pid: Number(match[1]), ppid: Number(match[2]), started: elapsed === null ? null : now - elapsed * 1000, tty: match[4], command: match[5] });
  }
  return table;
}

const PS_ARGUMENTS = ['-axo', 'pid=,ppid=,etime=,tty=,comm='];
// the hook's (it waits anyway); the server's own does not hold up its other requests
const processTable = () => parseProcessTable(execFileSync('ps', PS_ARGUMENTS, { timeout: TIMEOUT_MS, encoding: 'utf8' }));
const processTableLater = () => new Promise((resolve, reject) => execFile('ps', PS_ARGUMENTS, { timeout: TIMEOUT_MS, encoding: 'utf8' },
  (error, output) => (error ? reject(error) : resolve(parseProcessTable(output)))));

// a process and its parents, nearest first, up to launchd
function chainOf(table, pid) {
  const chain = [];
  for (let each = table.get(pid); each && chain.length < PARENTS_WALKED && !chain.includes(each); each = table.get(each.ppid)) {
    chain.push(each);
    if (each.ppid <= 1) break;
  }
  return chain;
}

// this process and its parents, nearest first: [{ pid, started, name }]
const processParents = startPid => chainOf(processTable(), startPid).map(each => ({ pid: each.pid, started: each.started, name: each.command }));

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

// the terminals to ask for the agent's tab: the one it runs in; iTerm2 when its server is among the agent's parents;
// every one that runs when it has no app (tmux, ssh); none when it runs in another app → [{ terminal, bundle }]
function terminalsToAsk(table, pid) {
  const chain = chainOf(table, pid);
  const app = chain.map(each => appBundleOf(each.command)).find(Boolean);
  const runningApps = app ? [app] : [...new Set([...table.values()].map(each => appBundleOf(each.command)).filter(Boolean))];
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
async function focusWindow(pid, started) {
  const table = await processTableLater();
  const agent = table.get(pid);
  if (!agent || !sameStart(agent.started, started)) return { ok: false, reason: 'gone' };
  const tty = ttyPath(agent.tty);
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
  const app = chainOf(table, pid).map(each => appBundleOf(each.command)).find(Boolean) || (asked.length === 1 && refusedApps.length === 1 ? refusedApps[0] : null);
  if (app && await activateApp(app)) return { ok: true };
  return { ok: false, reason: refusedApps.length ? 'notAllowed' : 'nowindow' };
}

module.exports = { processParents, focusWindow, parseProcessTable, elapsedSeconds, chainOf, appBundleOf, ttyPath, terminalsToAsk, TERMINALS };
