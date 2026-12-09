// The agent's window on Windows (building-blocks/agent-window.js asks): the agent's parent processes, and bringing its
// window to the front.
//   The window: the console the agent is attached to. Windows Terminal hosts it in a hidden pseudo-console window that
// its own window owns; a classic console is a window of its own. When neither shows (an editor's built-in terminal),
// the nearest parent process with a window of its own: the editor.
'use strict';
const { execFile, execFileSync } = require('child_process');

const POWERSHELL = ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command']];
// the hook's walk up the parents: it runs async, so nothing waits for it, but PowerShell can take seconds to start on
// a busy machine (a CI runner), and a walk cut short records no agent
const TIMEOUT_MS = 10000;
// a Focus: PowerShell starts, compiles the window code, and may walk up to 12 parents; a cold start can take seconds
const FOCUS_TIMEOUT_MS = 15000;
const PARENTS_WALKED = 8;

// this process and its parents, nearest first: [{ pid, started, name }] (started: ms since 1970). One query for every
// process is quicker than one for each parent (about 0.1 s against 0.8 s).
function processParents(startPid) {
  const script = `$all=@{}; foreach($w in Get-CimInstance Win32_Process -Property ProcessId,Name,ParentProcessId,CreationDate){$all[[int]$w.ProcessId]=$w};`
    + `$p=${Number(startPid)}; $o=@(); for($i=0;$i -lt ${PARENTS_WALKED} -and $all.ContainsKey($p);$i++){$w=$all[$p];`
    + `$o+="$p $(([DateTimeOffset]$w.CreationDate).ToUnixTimeMilliseconds()) $($w.Name)"; $p=[int]$w.ParentProcessId }; $o -join ';'`;
  const output = execFileSync(POWERSHELL[0], [...POWERSHELL[1], script], { windowsHide: true, timeout: TIMEOUT_MS, encoding: 'utf8' });
  return output.trim().split(';').filter(Boolean).map(entry => {
    const [, pid, started, name] = /^(\d+) (\d+) (.*)$/.exec(entry) || [];
    return { pid: Number(pid), started: Number(started), name: name || '' };
  });
}

// PowerShell that brings the window of process $TargetPid to the front and prints focused | refused | nowindow, or
// gone when no process with that id started at $TargetStarted (ms since 1970): its id was given to another program.
// Windows lets only the app in front give the front away: this one joins the input of the window in front first, and
// if that is not enough, sends a mouse move of no distance, which counts as your input and does nothing in the app in
// front (a tap of Alt would open its menu).
const FOCUS_SCRIPT = String.raw`
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class SessionObserverWindow {
  [DllImport("kernel32.dll")] static extern bool FreeConsole();
  [DllImport("kernel32.dll")] static extern bool AttachConsole(int pid);
  [DllImport("kernel32.dll")] static extern IntPtr GetConsoleWindow();
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint flags);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr window);
  [DllImport("user32.dll")] static extern bool ShowWindow(IntPtr window, int command);
  [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
  [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, IntPtr pid);
  [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool attach);
  [DllImport("user32.dll")] static extern void mouse_event(uint flags, int dx, int dy, uint data, UIntPtr extra);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int size);
  static string ClassOf(IntPtr window) { var name = new StringBuilder(256); GetClassName(window, name, 256); return name.ToString(); }
  public static IntPtr ConsoleWindowOf(int pid) {
    FreeConsole();
    if (!AttachConsole(pid)) return IntPtr.Zero;
    IntPtr window = GetConsoleWindow();
    FreeConsole();
    if (window == IntPtr.Zero) return window;
    IntPtr owner = GetAncestor(window, 3); // GA_ROOTOWNER: Windows Terminal's window, for its pseudo console
    return owner != IntPtr.Zero ? owner : window;
  }
  public static bool Usable(IntPtr window) { return window != IntPtr.Zero && IsWindowVisible(window) && ClassOf(window) != "PseudoConsoleWindow"; }
  public static bool Focus(IntPtr window) {
    if (IsIconic(window)) ShowWindow(window, 9); // SW_RESTORE
    IntPtr front = GetForegroundWindow();
    uint frontThread = GetWindowThreadProcessId(front, IntPtr.Zero), own = GetCurrentThreadId();
    bool joined = frontThread != 0 && frontThread != own && AttachThreadInput(own, frontThread, true);
    SetForegroundWindow(window);
    BringWindowToTop(window);
    if (joined) AttachThreadInput(own, frontThread, false);
    if (GetForegroundWindow() != window) {
      mouse_event(0x0001, 0, 0, 0, UIntPtr.Zero); // MOUSEEVENTF_MOVE, by nothing
      SetForegroundWindow(window);
    }
    return GetForegroundWindow() == window;
  }
}
"@
$agent = Get-CimInstance Win32_Process -Filter "ProcessId=$TargetPid" -Property CreationDate
if (-not $agent -or [Math]::Abs(([DateTimeOffset]$agent.CreationDate).ToUnixTimeMilliseconds() - $TargetStarted) -gt $StartTolerance) { 'gone'; exit }
$window = [SessionObserverWindow]::ConsoleWindowOf($TargetPid)
if (-not [SessionObserverWindow]::Usable($window)) {
  $window = [IntPtr]::Zero
  $p = $TargetPid
  for ($i = 0; $i -lt 12 -and $p; $i++) {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$p" -Property Name,ParentProcessId
    if (-not $process -or $process.Name -eq 'explorer.exe') { break }
    $handle = (Get-Process -Id $p -ErrorAction SilentlyContinue).MainWindowHandle
    if ($handle -and $handle -ne [IntPtr]::Zero) { $window = $handle; break }
    $p = $process.ParentProcessId
  }
}
if ($window -eq [IntPtr]::Zero) { 'nowindow' } elseif ([SessionObserverWindow]::Focus($window)) { 'focused' } else { 'refused' }
`;

// brings the window of a running agent process to the front → { ok, reason? }; reason: gone | nowindow | refused | failed
// `started`: when the agent started (ms since 1970)
function focusWindow(pid, started) {
  const { START_TOLERANCE_MS } = require('./agent-window');
  const script = `$TargetPid = ${Number(pid)}; $TargetStarted = ${Number(started)}; $StartTolerance = ${START_TOLERANCE_MS}\n${FOCUS_SCRIPT}`;
  return new Promise(resolve => {
    execFile(POWERSHELL[0], [...POWERSHELL[1], script], { windowsHide: true, timeout: FOCUS_TIMEOUT_MS, encoding: 'utf8' }, (error, output) => {
      const answer = String(output || '').trim().split(/\r?\n/).pop();
      if (answer === 'focused') return resolve({ ok: true });
      resolve({ ok: false, reason: ['gone', 'nowindow', 'refused'].includes(answer) ? answer : 'failed' });
    });
  });
}

module.exports = { processParents, focusWindow };
