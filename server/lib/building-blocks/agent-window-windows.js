// The agent's window on Windows (building-blocks/agent-window.js asks): the agent's parent processes, bringing its
// window to the front, and the text its console shows.
//   The window: the console the agent is attached to. Windows Terminal hosts it in a hidden pseudo-console window that
// its own window owns; a classic console is a window of its own. When neither shows (an editor's built-in terminal, a
// desktop app such as Codex's), the nearest parent process with a window of its own: the editor, or the app.
'use strict';
const { execFile, execFileSync, spawn } = require('child_process');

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

// PowerShell that defines [SessionObserverWindow], Find-AgentWindow, which finds the window of process $TargetPid
// (IntPtr.Zero for none), and Test-AgentProcess, which says whether the process with an id started when the agent did
// (within $StartTolerance ms): otherwise its id was given to another program. Both the focus script and the text
// helper start with it.
//   Focus: Windows lets only the app in front give the front away: it joins the input of the window in front first,
// and if that is not enough, taps Alt, which counts as your input.
const WINDOW_SCRIPT = String.raw`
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
  [DllImport("user32.dll")] static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr window, StringBuilder name, int size);
  [StructLayout(LayoutKind.Sequential)] struct Coord { public short X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct SmallRect { public short Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct BufferInfo { public Coord Size, Cursor; public ushort Attributes; public SmallRect Window; public Coord MaxSize; }
  [StructLayout(LayoutKind.Explicit, CharSet = CharSet.Unicode)] struct Cell { [FieldOffset(0)] public char Char; [FieldOffset(2)] public ushort Attributes; }
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern uint GetConsoleTitle(StringBuilder title, uint size);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateFile(string name, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern bool GetConsoleScreenBufferInfo(IntPtr output, out BufferInfo info);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool ReadConsoleOutput(IntPtr output, [Out] Cell[] cells, Coord size, Coord at, ref SmallRect region);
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
      keybd_event(0x12, 0, 0, UIntPtr.Zero); keybd_event(0x12, 0, 2, UIntPtr.Zero); // Alt down, up
      SetForegroundWindow(window);
    }
    return GetForegroundWindow() == window;
  }
  // the title of the agent's tab in window, without its leading symbols (an agent turns a spinner there): "" when its
  // console is not a tab of that window (a pseudo console it owns) or has no title. Windows Terminal names each tab as
  // its title, so Focus can pick the tab by it.
  public static string TabTitleOf(int pid, IntPtr window) {
    FreeConsole();
    if (!AttachConsole(pid)) return "";
    var title = new StringBuilder(1024);
    GetConsoleTitle(title, 1024);
    IntPtr console = GetConsoleWindow();
    FreeConsole();
    if (console == IntPtr.Zero || ClassOf(console) != "PseudoConsoleWindow" || GetAncestor(console, 3) != window) return "";
    return Plain(title.ToString());
  }
  public static string Plain(string title) {
    int start = 0;
    while (start < title.Length && !char.IsLetterOrDigit(title[start])) start++;
    return title.Substring(start).Trim();
  }
  // the text the console of process pid shows, as UTF-8 JSON in base64: { cols, rows, cursor: [x, y] | null,
  // lines: [[[text, colors], …], …] }, one run of text per change of colors (foreground + 16 × background, of the
  // console's 16); "" when it has no console. Each tab of Windows Terminal has a console of its own.
  public static string ConsoleText(int pid) {
    FreeConsole();
    if (!AttachConsole(pid)) return "";
    try {
      IntPtr output = CreateFile("CONOUT$", 0xC0000000, 3, IntPtr.Zero, 3, 0, new IntPtr(0)); // read and write, shared, existing
      if (output == new IntPtr(-1)) return "";
      try {
        BufferInfo info;
        if (!GetConsoleScreenBufferInfo(output, out info)) return "";
        SmallRect region = info.Window;
        int cols = region.Right - region.Left + 1, rows = region.Bottom - region.Top + 1;
        if (cols <= 0 || rows <= 0 || cols * rows > 200000) return "";
        var cells = new Cell[cols * rows];
        if (!ReadConsoleOutput(output, cells, new Coord { X = (short)cols, Y = (short)rows }, new Coord(), ref region)) return "";
        var json = new StringBuilder();
        json.Append("{\"cols\":").Append(cols).Append(",\"rows\":").Append(rows).Append(",\"cursor\":");
        int cursorX = info.Cursor.X - info.Window.Left, cursorY = info.Cursor.Y - info.Window.Top;
        if (cursorX >= 0 && cursorX < cols && cursorY >= 0 && cursorY < rows) json.Append('[').Append(cursorX).Append(',').Append(cursorY).Append(']');
        else json.Append("null");
        json.Append(",\"lines\":[");
        for (int y = 0; y < rows; y++) {
          if (y > 0) json.Append(',');
          json.Append('[');
          var run = new StringBuilder(); int runColors = -1; bool first = true;
          for (int x = 0; x <= cols; x++) {
            int colors = -2; char c = ' ';
            if (x < cols) {
              Cell cell = cells[y * cols + x];
              if ((cell.Attributes & 0x200) != 0) continue; // the second half of a wide character
              colors = cell.Attributes & 0xFF;
              if ((cell.Attributes & 0x4000) != 0) colors = ((colors & 0x0F) << 4) | (colors >> 4); // reverse video
              c = cell.Char == '\0' ? ' ' : cell.Char;
            }
            if (colors != runColors && run.Length > 0) {
              if (!first) json.Append(',');
              json.Append("[\"").Append(Escaped(run.ToString())).Append("\",").Append(runColors).Append(']');
              first = false; run.Clear();
            }
            runColors = colors;
            if (x < cols) run.Append(c);
          }
          json.Append(']');
        }
        json.Append("]}");
        return Convert.ToBase64String(Encoding.UTF8.GetBytes(json.ToString()));
      } finally { CloseHandle(output); }
    } finally { FreeConsole(); }
  }
  static string Escaped(string text) {
    var escaped = new StringBuilder(text.Length);
    foreach (char c in text) {
      if (c == '"' || c == '\\') escaped.Append('\\').Append(c);
      else if (c < ' ') escaped.Append(' ');
      else escaped.Append(c);
    }
    return escaped.ToString();
  }
}
"@
function Test-AgentProcess([int]$TargetPid, [double]$Started) {
  # .NET is quick; a process of another user or an elevated one hides its start from it, and CIM is asked instead
  $start = $null
  try { $start = [System.Diagnostics.Process]::GetProcessById($TargetPid).StartTime } catch { }
  if (-not $start) {
    $agent = Get-CimInstance Win32_Process -Filter "ProcessId=$TargetPid" -Property CreationDate
    if ($agent) { $start = $agent.CreationDate }
  }
  return [bool]$start -and [Math]::Abs(([DateTimeOffset]$start).ToUnixTimeMilliseconds() - $Started) -le $StartTolerance
}
function Find-AgentWindow([int]$TargetPid) {
  $window = [SessionObserverWindow]::ConsoleWindowOf($TargetPid)
  if ([SessionObserverWindow]::Usable($window)) { return $window }
  $p = $TargetPid
  for ($i = 0; $i -lt 12 -and $p; $i++) {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$p" -Property Name,ParentProcessId
    if (-not $process -or $process.Name -eq 'explorer.exe') { break }
    $handle = (Get-Process -Id $p -ErrorAction SilentlyContinue).MainWindowHandle
    if ($handle -and $handle -ne [IntPtr]::Zero) { return $handle }
    $p = $process.ParentProcessId
  }
  return [IntPtr]::Zero
}
`;

// the values the scripts start with: the agent and when it started (ms since 1970), and how far apart two readings of
// that may be
function scriptValues(pid, started) {
  const { START_TOLERANCE_MS } = require('./agent-window');
  return `$TargetPid = ${Number(pid)}; $TargetStarted = ${Number(started)}; $StartTolerance = ${START_TOLERANCE_MS}`;
}

// brings the window of process $TargetPid to the front and prints focused | refused | nowindow, or gone when that
// process did not start at $TargetStarted. In a window of tabs (Windows Terminal), it first selects the agent's tab:
// UI Automation lists the tabs by title, and the one named as the agent's console is picked (the first, if two are).
const FOCUS_SCRIPT = String.raw`
function Select-AgentTab([int]$TargetPid, [IntPtr]$Window) {
  $tab = [SessionObserverWindow]::TabTitleOf($TargetPid, $Window)
  if (-not $tab) { return }
  try {
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $element = [System.Windows.Automation.AutomationElement]
    $isTab = New-Object System.Windows.Automation.PropertyCondition($element::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
    foreach ($item in $element::FromHandle($Window).FindAll([System.Windows.Automation.TreeScope]::Descendants, $isTab)) {
      if ([SessionObserverWindow]::Plain($item.Current.Name) -eq $tab) {
        $item.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select()
        return
      }
    }
  } catch { }
}
if (-not (Test-AgentProcess $TargetPid $TargetStarted)) { 'gone'; exit }
$window = Find-AgentWindow $TargetPid
if ($window -eq [IntPtr]::Zero) { 'nowindow'; exit }
Select-AgentTab $TargetPid $window
if ([SessionObserverWindow]::Focus($window)) { 'focused' } else { 'refused' }
`;

// brings the window of a running agent process to the front → { ok, reason? }; reason: gone | nowindow | refused | failed
// `started`: when the agent started (ms since 1970)
function focusWindow(pid, started) {
  const script = `${scriptValues(pid, started)}\n${WINDOW_SCRIPT}\n${FOCUS_SCRIPT}`;
  return new Promise(resolve => {
    execFile(POWERSHELL[0], [...POWERSHELL[1], script], { windowsHide: true, timeout: FOCUS_TIMEOUT_MS, encoding: 'utf8' }, (error, output) => {
      const answer = String(output || '').trim().split(/\r?\n/).pop();
      if (answer === 'focused') return resolve({ ok: true });
      resolve({ ok: false, reason: ['gone', 'nowindow', 'refused'].includes(answer) ? answer : 'failed' });
    });
  });
}

// ---- text: one PowerShell kept running while it is asked for, as starting one takes a second or more
// It reads "<pid> <started>" lines and answers each with one line: text <base64 JSON> | gone | noconsole | failed.
// The text is the agent's own console, so a tab behind others or a minimized window is read as well as one in front.
// Its standard input and output are read once before it attaches to an agent's console, so they stay its pipes.
const HELPER_SCRIPT = String.raw`
$in = [Console]::In; $out = [Console]::Out
while ($null -ne ($line = $in.ReadLine())) {
  $answer = 'failed'
  try {
    $ask = $line.Trim().Split(' ')
    if (-not (Test-AgentProcess ([int]$ask[0]) ([double]$ask[1]))) { $answer = 'gone' }
    else {
      $text = [SessionObserverWindow]::ConsoleText([int]$ask[0])
      if ($text) { $answer = "text $text" } else { $answer = 'noconsole' }
    }
  } catch { }
  $out.WriteLine($answer); $out.Flush()
}
`;
const HELPER_TIMEOUT_MS = 10000; // the first answer waits for PowerShell to start and compile its window code
const HELPER_IDLE_MS = 60000; // it stops when nothing was asked of it this long

let windowHelper = null; // { child, waiting: [{ resolve, timer }], buffered, idleTimer }

function stopWindowHelper(helper) {
  if (windowHelper === helper) windowHelper = null;
  clearTimeout(helper.idleTimer);
  for (const each of helper.waiting.splice(0)) { clearTimeout(each.timer); each.resolve('failed'); }
  try { helper.child.kill(); } catch { /* already gone */ }
}

function startWindowHelper() {
  const { START_TOLERANCE_MS } = require('./agent-window');
  const script = `$StartTolerance = ${START_TOLERANCE_MS}
${WINDOW_SCRIPT}
${HELPER_SCRIPT}`;
  const child = spawn(POWERSHELL[0], [...POWERSHELL[1], script], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  const helper = { child, waiting: [], buffered: '', idleTimer: null };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', chunk => {
    helper.buffered += chunk;
    let end;
    while ((end = helper.buffered.indexOf('\n')) >= 0) {
      const line = helper.buffered.slice(0, end).trim();
      helper.buffered = helper.buffered.slice(end + 1);
      if (!line) continue;
      const next = helper.waiting.shift();
      if (!next) continue;
      clearTimeout(next.timer);
      next.resolve(line);
    }
  });
  child.on('error', () => stopWindowHelper(helper));
  child.on('exit', () => stopWindowHelper(helper));
  child.stdin.on('error', () => stopWindowHelper(helper));
  return helper;
}

// asks the helper one line → its answer line ('failed' when it is stuck or ends)
function askWindowHelper(question) {
  const helper = windowHelper || (windowHelper = startWindowHelper());
  clearTimeout(helper.idleTimer);
  helper.idleTimer = setTimeout(() => stopWindowHelper(helper), HELPER_IDLE_MS);
  helper.idleTimer.unref?.();
  return new Promise(resolve => {
    // no answer in time: PowerShell is stuck, so it goes, with everything asked of it
    const timer = setTimeout(() => stopWindowHelper(helper), HELPER_TIMEOUT_MS);
    helper.waiting.push({ resolve, timer });
    helper.child.stdin.write(`${question}\n`);
  });
}

// the text a running agent process's console shows → { ok, cols?, rows?, cursor?, lines?, reason? } (lines: runs of
// [text, colors] for each row; colors: foreground + 16 × background, of the console's 16). `started`: when it started.
// reason: gone | noconsole (a desktop app's agent, as Codex's) | failed
async function textOfWindow(pid, started) {
  const line = await askWindowHelper(`${Number(pid)} ${Number(started)}`);
  const text = /^text (\S+)$/.exec(line);
  if (!text) return { ok: false, reason: ['gone', 'noconsole'].includes(line) ? line : 'failed' };
  try {
    return { ok: true, ...JSON.parse(Buffer.from(text[1], 'base64').toString('utf8')) };
  } catch { return { ok: false, reason: 'failed' }; }
}

// stops the helper now, instead of when it has been idle a while
function stopTextReading() {
  if (windowHelper) stopWindowHelper(windowHelper);
}

module.exports = { processParents, focusWindow, textOfWindow, stopTextReading };
