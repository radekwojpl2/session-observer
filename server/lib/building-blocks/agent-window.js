// The window an agent runs in: which process is the agent (scripts/hook.js asks once, at SessionStart, and the event
// keeps it as `pid`, with when it started as `pidStarted`), bringing that process's window to the front (the dashboard's
// Focus button), and a picture of that window and the text its console shows (Home's Running section). Focus, pictures and text on
// Windows (agent-window-windows.js) and macOS (agent-window-macos.js); elsewhere they say they can't. The agent's process is
// found on Linux too (process-table-linux.js). None of them throws.
//   Process ids are reused: a process with the agent's id that did not start when the agent did is another program,
// and counts as the agent gone.
'use strict';
/** @import { AgentProcess, FocusResult, ParentProcess, WindowPicture, WindowText } from './process-types' */

const canFocusWindows = process.platform === 'win32' || process.platform === 'darwin';
const canPictureWindows = process.platform === 'win32' || process.platform === 'darwin';
const canFindAgents = canFocusWindows || process.platform === 'linux';
// loaded when asked, so the hook loads only its own platform's
const platform = () => (process.platform === 'win32' ? require('./agent-window-windows') : require('./agent-window-macos'));
/** @type {(pid: number) => ParentProcess[]} */
const processParents = pid => (process.platform === 'linux' ? require('./process-table-linux') : platform()).processParents(pid);

// the programs between an agent and the hook command it runs: they are skipped on the way up to the agent
const SHELLS = new Set(['cmd', 'conhost', 'powershell', 'pwsh', 'wsl', 'sh', 'bash', 'dash', 'zsh', 'fish', 'ksh', 'csh', 'tcsh', 'login', 'env']);

/**
 * @param {unknown} pid
 * @returns {pid is number}
 */
const isProcessId = pid => typeof pid === 'number' && Number.isInteger(pid) && pid > 0;
/**
 * @param {unknown} started
 * @returns {started is number}
 */
const isStartTime = started => typeof started === 'number' && Number.isFinite(started) && started > 0;
// how far apart two readings of one process's start may be: macOS gives it to the second
const START_TOLERANCE_MS = 3000;
/** @type {(a: unknown, b: unknown) => boolean} */
const sameStart = (a, b) => isStartTime(a) && isStartTime(b) && Math.abs(a - b) <= START_TOLERANCE_MS;

// a program's name from its path: C:\Windows\System32\cmd.exe → cmd, -zsh (a login shell) → zsh
/** @type {(command: unknown) => string} */
const programName = command => /** @type {string} */ (String(command).split(/[\\/]/).pop()).toLowerCase().replace(/\.exe$/, '').replace(/^-/, '');

// the agent among a hook command and its parents (nearest first: [{ pid, name }]): the nearest parent that is not a
// shell, or null. A launcher of the hook's own program right above it, under the shell that ran the command, is not the
// agent: Volta's node.exe starts the real node.exe and exits with it.
/** @type {(parents: { pid: number, name: string }[]) => number | null} */
function agentAmong(parents) {
  const own = programName(parents[0]?.name || '');
  let above = parents.slice(1);
  const launchers = above.findIndex(each => programName(each.name) !== own);
  if (launchers > 0 && SHELLS.has(programName(above[launchers].name))) above = above.slice(launchers);
  const agent = above.find(each => !SHELLS.has(programName(each.name)));
  return agent && isProcessId(agent.pid) ? agent.pid : null;
}

// the agent a hook command runs under → { pid, started } (started: ms since 1970), or { missing } when it can't tell:
// why, with the parents it saw (the event keeps it as `pidMissing`, so a session without Focus says why)
/** @type {(hookPid?: number) => AgentProcess} */
function agentProcess(hookPid = process.pid) {
  if (!canFindAgents) return { missing: 'unsupported' };
  let parents;
  try { parents = processParents(hookPid); } catch (error) {
    const message = String(error && /** @type {Error} */ (error).message || error);
    return { missing: `failed: ${message.slice(0, message.search(/[\r\n]|$/)).slice(0, 200)}` };
  }
  const agent = parents.find(each => each.pid === agentAmong(parents));
  if (agent && isStartTime(agent.started)) return { pid: agent.pid, started: agent.started };
  const seen = parents.map(each => `${programName(each.name) || '?'} ${each.pid}`).join(' < ') || 'none';
  return { missing: `${agent ? 'no start time' : 'no agent'} among the parents: ${seen}` };
}

// the process this code runs in, as the agent's → { pid, started }, or { missing } on a system with no agent lookup. For the
// agents whose events are recorded inside the agent's own process (pi's and omp's extension, OpenCode's plugin): they
// need no walk up the parents. `started`: Node and Bun give it as performance.timeOrigin, within milliseconds of what
// the system says (sameStart allows START_TOLERANCE_MS).
/** @type {() => AgentProcess} */
function ownAgentProcess() {
  if (!canFindAgents) return { missing: 'unsupported' };
  return { pid: process.pid, started: Math.round(performance.timeOrigin || Date.now() - process.uptime() * 1000) };
}

// brings the window of an agent process to the front → { ok, reason? }; `started`: when the agent started
// reason: unsupported | gone | nowindow | refused (Windows) | notAllowed (macOS: you did not let it control the terminal) | failed
/** @type {(pid: unknown, started: unknown) => Promise<FocusResult>} */
async function focusAgentWindow(pid, started) {
  if (!canFocusWindows) return { ok: false, reason: 'unsupported' };
  if (!isProcessId(pid) || !isStartTime(started)) return { ok: false, reason: 'gone' };
  try { process.kill(pid, 0); } catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ESRCH') return { ok: false, reason: 'gone' }; }
  try { return await platform().focusWindow(pid, started); } catch { return { ok: false, reason: 'failed' }; }
}

// a picture of an agent process's window, at most maxWidth pixels wide → { ok, image?: Buffer (JPEG), window?, inFront?,
// reason? } (window: which window it is, the same for agents in the tabs of one window; inFront: false when another tab
// of it shows, null when it can't tell)
// reason: unsupported | gone | nowindow | minimized | screenRecording (macOS) | failed; `started`: when the agent started
/** @type {(pid: unknown, started: unknown, maxWidth: number) => Promise<WindowPicture>} */
async function pictureOfAgentWindow(pid, started, maxWidth) {
  if (!canPictureWindows) return { ok: false, reason: 'unsupported' };
  if (!isProcessId(pid) || !isStartTime(started)) return { ok: false, reason: 'gone' };
  try { process.kill(pid, 0); } catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ESRCH') return { ok: false, reason: 'gone' }; }
  try { return await platform().pictureOfWindow(pid, started, maxWidth); } catch { return { ok: false, reason: 'failed' }; }
}

// the text an agent process's console shows → { ok, window?, cols?, rows?, cursor?, lines?, reason? }
// (agent-window-windows.js and agent-window-macos.js textOfWindow); reason: unsupported | gone | noconsole | notext |
// automation (macOS) | failed; `started`: when it started
/** @type {(pid: unknown, started: unknown) => Promise<WindowText>} */
async function textOfAgentWindow(pid, started) {
  if (!canPictureWindows) return { ok: false, reason: 'unsupported' };
  if (!isProcessId(pid) || !isStartTime(started)) return { ok: false, reason: 'gone' };
  try { process.kill(pid, 0); } catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ESRCH') return { ok: false, reason: 'gone' }; }
  try { return await platform().textOfWindow(pid, started); } catch { return { ok: false, reason: 'failed' }; }
}

// stops what taking pictures keeps running (the Windows helper; nothing on macOS), so a process that took some can end
function stopPictures() {
  if (canPictureWindows) platform().stopPictures();
}

// a shell, or the console window's own program: started to run something else
/** @type {(name: unknown) => boolean} */
const isShell = name => SHELLS.has(programName(name));

module.exports = { canFocusWindows, canPictureWindows, canFindAgents, isShell, agentProcess, ownAgentProcess, focusAgentWindow, pictureOfAgentWindow, textOfAgentWindow, stopPictures, agentAmong, programName, sameStart, START_TOLERANCE_MS };
