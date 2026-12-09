// The window an agent runs in: which process is the agent (scripts/hook.js asks once, at SessionStart, and the event
// keeps it as `pid`), and bringing that process's window to the front (the dashboard's Focus button). On Windows
// (agent-window-windows.js) and macOS (agent-window-macos.js); elsewhere both say they can't. Neither throws.
'use strict';

const canFocusWindows = process.platform === 'win32' || process.platform === 'darwin';
// loaded when asked, so the hook loads only its own platform's
const platform = () => (process.platform === 'win32' ? require('./agent-window-windows') : require('./agent-window-macos'));

// the programs between an agent and the hook command it runs: they are skipped on the way up to the agent
const SHELLS = new Set(['cmd', 'conhost', 'powershell', 'pwsh', 'wsl', 'sh', 'bash', 'dash', 'zsh', 'fish', 'ksh', 'csh', 'tcsh', 'login', 'env']);

const isProcessId = pid => Number.isInteger(pid) && pid > 0;

// a program's name from its path: C:\Windows\System32\cmd.exe → cmd, -zsh (a login shell) → zsh
const programName = command => String(command).split(/[\\/]/).pop().toLowerCase().replace(/\.exe$/, '').replace(/^-/, '');

// the agent among a hook command and its parents (nearest first: [{ pid, name }]): the nearest parent that is not a
// shell, or null
function agentAmong(parents) {
  const agent = parents.slice(1).find(each => !SHELLS.has(programName(each.name)));
  return agent && isProcessId(agent.pid) ? agent.pid : null;
}

// the agent a hook command runs under, or null when it can't tell
function agentProcessId(hookPid = process.pid) {
  if (!canFocusWindows) return null;
  try { return agentAmong(platform().processParents(hookPid)); } catch { return null; }
}

// brings the window of an agent process to the front → { ok, reason? }
// reason: unsupported | gone | nowindow | refused (Windows) | notAllowed (macOS: you did not let it control the terminal) | failed
async function focusAgentWindow(pid) {
  if (!canFocusWindows) return { ok: false, reason: 'unsupported' };
  if (!isProcessId(pid)) return { ok: false, reason: 'gone' };
  try { process.kill(pid, 0); } catch (error) { if (error.code === 'ESRCH') return { ok: false, reason: 'gone' }; }
  try { return await platform().focusWindow(pid); } catch { return { ok: false, reason: 'failed' }; }
}

module.exports = { canFocusWindows, agentProcessId, focusAgentWindow, agentAmong, programName };
