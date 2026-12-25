// The agent's window on Windows (building-blocks/agent-window.js asks): the agent's parent processes, bringing its
// window to the front, and a picture of that window.
//   The window: the console the agent is attached to. Windows Terminal hosts it in a hidden pseudo-console window that
// its own window owns; a classic console is a window of its own. When neither shows (an editor's built-in terminal, a
// desktop app such as Codex's), the nearest parent process with a window of its own: the editor, or the app.
//   Herdr: its terminals run under herdr-core, which outlives the window of herdr-app, so that window is found by the
// app's name, and Focus asks the app to show the agent's terminal.
'use strict';
/** @import { ConsoleScreen, FocusResult, ParentProcess, WindowHelper, WindowPicture, WindowText } from './process-types' */
const { execFile, execFileSync, spawn } = require('child_process');

/** @type {[program: string, args: string[]]} */
const POWERSHELL = ['powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command']];
// the hook's walk up the parents: it runs async, so nothing waits for it, but PowerShell can take seconds to start on
// a busy machine (a CI runner), and a walk cut short records no agent
const TIMEOUT_MS = 10000;
// a Focus: PowerShell starts, compiles the window code, and may walk up to 12 parents; a cold start can take seconds
const FOCUS_TIMEOUT_MS = 15000;
const PARENTS_WALKED = 8;

// this process and its parents, nearest first: [{ pid, started, name }] (started: ms since 1970). One query for every
// process is quicker than one for each parent (about 0.1 s against 0.8 s).
/** @type {(startPid: number) => ParentProcess[]} */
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

// PowerShell that defines [SessionObserverWindow], and three functions: Test-AgentProcess, which says whether the
// process with an id started when the agent did (within $StartTolerance ms): otherwise its id was given to another
// program; Find-AgentWindow, which finds the window of process $TargetPid (IntPtr.Zero for none); and Find-AgentTabs,
// the tabs of a Windows Terminal window named as the agent's console. Both the focus script and the helper start with it.
//   Focus: Windows lets only the app in front give the front away: it joins the input of the window in front first,
// and if that is not enough, sends a mouse move of no distance, which counts as your input and does nothing in the app
// in front (a tap of Alt would open its menu).
const WINDOW_SCRIPT = String.raw`
Add-Type @"
using System; using System.Runtime.InteropServices; using System.Text;
public static class SessionObserverWindow {
  [DllImport("kernel32.dll")] static extern bool FreeConsole();
  [DllImport("kernel32.dll")] static extern bool AttachConsole(int pid);
  [DllImport("kernel32.dll")] static extern IntPtr GetConsoleWindow();
  [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern uint GetConsoleTitle(StringBuilder title, uint size);
  [DllImport("user32.dll")] static extern IntPtr GetAncestor(IntPtr window, uint flags);
  [DllImport("user32.dll")] static extern bool IsWindow(IntPtr window);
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
  // a window found before is still there to show
  public static bool Exists(IntPtr window) { return window != IntPtr.Zero && IsWindow(window) && IsWindowVisible(window); }
  public static bool IsMinimized(IntPtr window) { return IsIconic(window); }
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
  // the title of the agent's tab in window, without its leading symbols: "" when it is not a tab of that window (or
  // has no title). Windows Terminal names each tab as its title, so its tab can be found by it.
  public static string TabTitleOf(int pid, IntPtr window) {
    bool tabbed;
    string tab = TabTitle(pid, window, out tabbed);
    return tabbed ? tab : "";
  }
  // tabbed: the agent's console is a tab of window (a pseudo console it owns). Returns the plain title; null when its
  // console is not in window at all (an editor's terminal), so nothing can be told
  public static string TabTitle(int pid, IntPtr window, out bool tabbed) {
    tabbed = false;
    FreeConsole();
    if (!AttachConsole(pid)) return null;
    var title = new StringBuilder(1024);
    GetConsoleTitle(title, 1024);
    IntPtr console = GetConsoleWindow();
    FreeConsole();
    if (console == IntPtr.Zero || GetAncestor(console, 3) != window) return null;
    tabbed = ClassOf(console) == "PseudoConsoleWindow";
    return Plain(title.ToString());
  }
  // a title without its leading symbols, as an agent turns a spinner in its title
  public static string Plain(string title) {
    int start = 0;
    while (start < title.Length && !char.IsLetterOrDigit(title[start])) start++;
    return title.Substring(start).Trim();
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
# the Herdr app that has a window: its command line runs under the same name, without one
function Get-HerdrApp {
  Get-Process -Name herdr-app -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
}
function Find-AgentWindow([int]$TargetPid) {
  $window = [SessionObserverWindow]::ConsoleWindowOf($TargetPid)
  if ([SessionObserverWindow]::Usable($window)) { return $window }
  $p = $TargetPid
  for ($i = 0; $i -lt 12 -and $p; $i++) {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$p" -Property Name,ParentProcessId
    if (-not $process -or $process.Name -eq 'explorer.exe') { break }
    if ($process.Name -in 'herdr-core.exe', 'hc.exe') { $herdr = Get-HerdrApp; if ($herdr) { return $herdr.MainWindowHandle } }
    $handle = (Get-Process -Id $p -ErrorAction SilentlyContinue).MainWindowHandle
    if ($handle -and $handle -ne [IntPtr]::Zero) { return $handle }
    $p = $process.ParentProcessId
  }
  return [IntPtr]::Zero
}
# the tabs of $Window named $Tab (Windows Terminal names each as its console's title), through UI Automation: none when
# it has no such tab, or no tabs
function Find-AgentTabs([IntPtr]$Window, [string]$Tab) {
  if (-not $Tab) { return }
  try {
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    $element = [System.Windows.Automation.AutomationElement]
    $isTab = New-Object System.Windows.Automation.PropertyCondition($element::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
    $element::FromHandle($Window).FindAll([System.Windows.Automation.TreeScope]::Descendants, $isTab) |
      Where-Object { [SessionObserverWindow]::Plain($_.Current.Name) -eq $Tab }
  } catch { }
}
function Get-TabSelected($Tab) { $Tab.GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Current.IsSelected }
`;

// the values the scripts start with: the agent and when it started (ms since 1970), and how far apart two readings of
// that may be
/** @type {(pid: number, started: number) => string} */
function scriptValues(pid, started) {
  const { START_TOLERANCE_MS } = require('./agent-window');
  return `$TargetPid = ${Number(pid)}; $TargetStarted = ${Number(started)}; $StartTolerance = ${START_TOLERANCE_MS}`;
}

// brings the window of process $TargetPid to the front and prints focused | refused | nowindow, or gone when that
// process did not start at $TargetStarted. In a window of tabs (Windows Terminal), it first selects the agent's tab,
// when one tab only is named as the agent's console (of two with one name, it can't tell which is the agent's).
//   In Herdr, it then shows the agent's terminal: the one whose first process is the agent's parent right under
// herdr-core (or hc, its short name; the agent itself may be the child of a launcher, as omp's). This comes after the answer is printed, so a
// Herdr that is slow or refuses still leaves its window in front.
const FOCUS_SCRIPT = String.raw`
function Show-HerdrTerminal([int]$TargetPid) {
  $p = $TargetPid; $first = 0; $core = $null
  for ($i = 0; $i -lt 12 -and $p; $i++) {
    $process = Get-CimInstance Win32_Process -Filter "ProcessId=$p" -Property Name,ParentProcessId,ExecutablePath
    if (-not $process) { return }
    if ($process.Name -in 'herdr-core.exe', 'hc.exe') { $core = $process.ExecutablePath; break }
    $first = $p; $p = $process.ParentProcessId
  }
  $app = Get-HerdrApp
  if (-not $core -or -not $first -or -not $app) { return }
  foreach ($terminal in (& $core ls --json | ConvertFrom-Json).terminals) {
    if ((& $core get $terminal.address --json | ConvertFrom-Json).pid -ne $first) { continue }
    & $app.Path do agent.focus --terminal $terminal.address | Out-Null
    return
  }
}
if (-not (Test-AgentProcess $TargetPid $TargetStarted)) { 'gone'; exit }
$window = Find-AgentWindow $TargetPid
if ($window -eq [IntPtr]::Zero) { 'nowindow'; exit }
$tabs = @(Find-AgentTabs $window ([SessionObserverWindow]::TabTitleOf($TargetPid, $window)))
if ($tabs.Count -eq 1) { try { $tabs[0].GetCurrentPattern([System.Windows.Automation.SelectionItemPattern]::Pattern).Select() } catch { } }
if ([SessionObserverWindow]::Focus($window)) { 'focused' } else { 'refused' }
try { Show-HerdrTerminal $TargetPid } catch { }
`;

// brings the window of a running agent process to the front → { ok, reason? }; reason: gone | nowindow | refused | failed
// `started`: when the agent started (ms since 1970)
/** @type {(pid: number, started: number) => Promise<FocusResult>} */
function focusWindow(pid, started) {
  const script = `${scriptValues(pid, started)}\n${WINDOW_SCRIPT}\n${FOCUS_SCRIPT}`;
  return new Promise(resolve => {
    execFile(POWERSHELL[0], [...POWERSHELL[1], script], { windowsHide: true, timeout: FOCUS_TIMEOUT_MS, encoding: 'utf8' }, (error, output) => {
      const answer = /** @type {string} */ (String(output || '').trim().split(/\r?\n/).pop());
      if (answer === 'focused') return resolve({ ok: true });
      resolve({ ok: false, reason: ['gone', 'nowindow', 'refused'].includes(answer) ? answer : 'failed' });
    });
  });
}

// PowerShell that defines [SessionObserverScreen]: a picture of a window, and the text of a console. Only the helper
// compiles it (with System.Drawing): a Focus needs none of it.
//   Picture: PrintWindow asks the window to draw itself, so a window behind others is drawn whole; a minimized one
// has nothing to draw. Windows 10 and 11 count an invisible resize border in a window's rectangle: the picture is cut
// to the frame you see.
const SCREEN_SCRIPT = String.raw`
Add-Type -ReferencedAssemblies System.Drawing @"
using System; using System.IO; using System.Runtime.InteropServices; using System.Text;
using System.Drawing; using System.Drawing.Drawing2D; using System.Drawing.Imaging;
public static class SessionObserverScreen {
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct Coord { public short X, Y; }
  [StructLayout(LayoutKind.Sequential)] struct SmallRect { public short Left, Top, Right, Bottom; }
  [StructLayout(LayoutKind.Sequential)] struct BufferInfo { public Coord Size, Cursor; public ushort Attributes; public SmallRect Window; public Coord MaxSize; }
  [StructLayout(LayoutKind.Explicit, CharSet = CharSet.Unicode)] struct Cell { [FieldOffset(0)] public char Char; [FieldOffset(2)] public ushort Attributes; }
  [DllImport("kernel32.dll")] static extern bool FreeConsole();
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool AttachConsole(int pid);
  [DllImport("kernel32.dll")] static extern IntPtr GetConsoleWindow();
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern IntPtr CreateFile(string name, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern bool GetConsoleScreenBufferInfo(IntPtr output, out BufferInfo info);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool ReadConsoleOutput(IntPtr output, [Out] Cell[] cells, Coord size, Coord at, ref SmallRect region);
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out Rect rect, int size);
  // window sizes in real pixels, on every monitor
  public static void UseRealPixels() {
    try { if (SetProcessDpiAwarenessContext(new IntPtr(-4))) return; } catch (EntryPointNotFoundException) { } // PER_MONITOR_AWARE_V2
    SetProcessDPIAware();
  }
  // the window as a JPEG at most maxWidth pixels wide, in base64; "" when it would not draw
  public static string Picture(IntPtr window, int maxWidth) {
    Rect outer, frame;
    if (!GetWindowRect(window, out outer)) return "";
    if (DwmGetWindowAttribute(window, 9, out frame, Marshal.SizeOf(typeof(Rect))) != 0) frame = outer; // DWMWA_EXTENDED_FRAME_BOUNDS
    int width = outer.Right - outer.Left, height = outer.Bottom - outer.Top;
    if (width <= 0 || height <= 0) return "";
    var visible = Rectangle.Intersect(new Rectangle(0, 0, width, height),
      new Rectangle(frame.Left - outer.Left, frame.Top - outer.Top, frame.Right - frame.Left, frame.Bottom - frame.Top));
    if (visible.Width <= 0 || visible.Height <= 0) visible = new Rectangle(0, 0, width, height);
    using (var whole = new Bitmap(width, height)) {
      using (var canvas = Graphics.FromImage(whole)) {
        IntPtr dc = canvas.GetHdc();
        bool drawn = PrintWindow(window, dc, 2); // PW_RENDERFULLCONTENT: windows that draw with the GPU too
        canvas.ReleaseHdc(dc);
        if (!drawn) return "";
      }
      double scale = Math.Min(1.0, (double)maxWidth / visible.Width);
      int smallWidth = Math.Max(1, (int)(visible.Width * scale)), smallHeight = Math.Max(1, (int)(visible.Height * scale));
      using (var small = new Bitmap(smallWidth, smallHeight)) {
        using (var canvas = Graphics.FromImage(small)) {
          canvas.InterpolationMode = InterpolationMode.HighQualityBicubic;
          canvas.DrawImage(whole, new Rectangle(0, 0, smallWidth, smallHeight), visible, GraphicsUnit.Pixel);
        }
        ImageCodecInfo jpeg = null;
        foreach (var codec in ImageCodecInfo.GetImageEncoders()) if (codec.MimeType == "image/jpeg") jpeg = codec;
        var quality = new EncoderParameters(1);
        quality.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, 80L);
        using (var bytes = new MemoryStream()) { small.Save(bytes, jpeg, quality); return Convert.ToBase64String(bytes.ToArray()); }
      }
    }
  }
  // the text the console of process pid shows, as UTF-8 JSON in base64: { cols, rows, cursor: [character, row] | null,
  // lines: [[[text, colors], …], …] }, one run of text per change of colors (foreground + 16 × background, of the
  // console's 16). A wide character takes two cells and is one character, so the cursor counts characters, as the
  // dashboard does. "" when it has no console; "-" when it has one that could not be read (an elevated agent, or a
  // console too big). Each tab of Windows Terminal has a console of its own. A console with no window counts as none: a
  // desktop app starts its helpers in one (the Codex app's codex.exe), and nothing shows it. A terminal's console always
  // has a window, if only Windows Terminal's hidden pseudo console window.
  public static string ConsoleText(int pid) {
    FreeConsole();
    if (!AttachConsole(pid)) return Marshal.GetLastWin32Error() == 6 ? "" : "-"; // ERROR_INVALID_HANDLE: no console
    if (GetConsoleWindow() == IntPtr.Zero) { FreeConsole(); return ""; }
    try {
      IntPtr output = CreateFile("CONOUT$", 0xC0000000, 3, IntPtr.Zero, 3, 0, new IntPtr(0)); // read and write, shared, existing
      if (output == new IntPtr(-1)) return "-";
      try {
        BufferInfo info;
        if (!GetConsoleScreenBufferInfo(output, out info)) return "-";
        SmallRect region = info.Window;
        int cols = region.Right - region.Left + 1, rows = region.Bottom - region.Top + 1;
        if (cols <= 0 || rows <= 0 || cols * rows > 200000) return "-";
        var cells = new Cell[cols * rows];
        if (!ReadConsoleOutput(output, cells, new Coord { X = (short)cols, Y = (short)rows }, new Coord(), ref region)) return "-";
        var json = new StringBuilder();
        json.Append("{\"cols\":").Append(cols).Append(",\"rows\":").Append(rows).Append(",\"cursor\":");
        int cursorX = info.Cursor.X - info.Window.Left, cursorY = info.Cursor.Y - info.Window.Top;
        if (cursorX >= 0 && cursorX < cols && cursorY >= 0 && cursorY < rows) {
          int character = 0;
          for (int x = 0; x < cursorX; x++) if ((cells[cursorY * cols + x].Attributes & 0x200) == 0) character++;
          json.Append('[').Append(character).Append(',').Append(cursorY).Append(']');
        }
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
              // the second half of a wide character: kept only as the second half of a surrogate pair (Windows Terminal answers
              // U+FFFD for a character outside the BMP, as an emoji, so that shows as one)
              if ((cell.Attributes & 0x200) != 0) {
                if (char.IsLowSurrogate(cell.Char) && run.Length > 0 && char.IsHighSurrogate(run[run.Length - 1])) run.Append(cell.Char);
                continue;
              }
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
`;

// ---- pictures and text: one PowerShell kept running while they are asked for, as starting one takes a second or more
// It reads lines and answers each with one line:
//   "picture <pid> <started> <max width>" → image <window handle> <in front: 1 | 0 | ?> <base64 JPEG> | gone | nowindow |
//     minimized | failed (in front: the agent's tab is the one the window shows, so the one pictured; ?: can't tell)
//   "text <pid> <started>" → text <window handle> <base64 JSON> | gone | noconsole | failed (handle 0: no window found)
// The text is the agent's console, which the window shows: readable when the window is minimized or shows another tab.
// The window found up an agent's parents (an editor's, an app's) is kept, as that walk can take seconds.
// Whether a tab is in front: a classic console is a window of its own (1), an editor's terminals can't be told apart
// (?), and in Windows Terminal UI Automation says which tab is selected. Of the tabs named as the agent's console, the
// one there is tells, and so do several when none of them is selected; a renamed tab, or one of two with one name, can't.
// Its standard input and output are read once before it attaches to an agent's console, so they stay its pipes.
const HELPER_SCRIPT = String.raw`
[SessionObserverScreen]::UseRealPixels()
$in = [Console]::In; $out = [Console]::Out
$walked = @{} # "<pid> <started>" → the window found up its parents
function Find-ShownWindow([int]$TargetPid, [string]$Key) {
  $window = [SessionObserverWindow]::ConsoleWindowOf($TargetPid)
  if ([SessionObserverWindow]::Usable($window)) { return $window }
  if ($walked.ContainsKey($Key) -and [SessionObserverWindow]::Exists($walked[$Key])) { return $walked[$Key] }
  $window = Find-AgentWindow $TargetPid
  if ($window -ne [IntPtr]::Zero) { $walked[$Key] = $window }
  return $window
}
function Get-InFront([int]$TargetPid, [IntPtr]$Window) {
  try {
    $tabbed = $false
    $tab = [SessionObserverWindow]::TabTitle($TargetPid, $Window, [ref]$tabbed)
    if (-not $tabbed) { if ($null -eq $tab) { return '?' } else { return '1' } }
    $selected = @(Find-AgentTabs $Window $tab | ForEach-Object { Get-TabSelected $_ })
    if ($selected.Count -eq 1) { if ($selected[0]) { return '1' } else { return '0' } }
    if ($selected.Count -gt 1 -and -not ($selected -contains $true)) { return '0' }
  } catch { }
  return '?'
}
while ($null -ne ($line = $in.ReadLine())) {
  $answer = 'failed'
  try {
    $ask = $line.Trim().Split(' ')
    $key = "$($ask[1]) $($ask[2])"
    if (-not (Test-AgentProcess ([int]$ask[1]) ([double]$ask[2]))) { $answer = 'gone' }
    elseif ($ask[0] -eq 'text') {
      $text = [SessionObserverScreen]::ConsoleText([int]$ask[1])
      if ($text -eq '-') { $answer = 'failed' }
      elseif (-not $text) { $answer = 'noconsole' }
      else { $answer = "text $([long](Find-ShownWindow ([int]$ask[1]) $key)) $text" }
    }
    elseif (($window = Find-ShownWindow ([int]$ask[1]) $key) -eq [IntPtr]::Zero) { $answer = 'nowindow' }
    elseif ([SessionObserverWindow]::IsMinimized($window)) { $answer = 'minimized' }
    else { $picture = [SessionObserverScreen]::Picture($window, [int]$ask[3]); if ($picture) { $answer = "image $([long]$window) $(Get-InFront ([int]$ask[1]) $window) $picture" } }
  } catch { }
  $out.WriteLine($answer); $out.Flush()
}
`;
// how long the answer PowerShell works on may take; the first waits for PowerShell to start and compile its code. Its
// time starts when the answer before it came, not when it was asked: several asked at once wait their turn.
const HELPER_TIMEOUT_MS = 10000;
const HELPER_IDLE_MS = 60000; // it stops when nothing was asked of it this long

/** @type {WindowHelper | null} */
let windowHelper = null; // { child, waiting: [{ resolve, timer }], buffered, idleTimer }

/** @type {(helper: WindowHelper) => void} */
function stopWindowHelper(helper) {
  if (windowHelper === helper) windowHelper = null;
  clearTimeout(helper.idleTimer);
  for (const each of helper.waiting.splice(0)) { clearTimeout(each.timer); each.resolve('failed'); }
  try { helper.child.kill(); } catch { /* already gone */ }
}

// the question PowerShell works on now gets its time: no answer in time, and PowerShell is stuck, so it goes, with
// everything asked of it
/** @type {(helper: WindowHelper) => void} */
function timeFirstQuestion(helper) {
  const first = helper.waiting[0];
  if (first && !first.timer) first.timer = setTimeout(() => stopWindowHelper(helper), HELPER_TIMEOUT_MS);
}

function startWindowHelper() {
  const { START_TOLERANCE_MS } = require('./agent-window');
  const script = `$StartTolerance = ${START_TOLERANCE_MS}
${WINDOW_SCRIPT}
${SCREEN_SCRIPT}
${HELPER_SCRIPT}`;
  const child = spawn(POWERSHELL[0], [...POWERSHELL[1], script], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
  /** @type {WindowHelper} */
  const helper = { child, waiting: [], buffered: '', idleTimer: undefined };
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
      timeFirstQuestion(helper);
      next.resolve(line);
    }
  });
  child.on('error', () => stopWindowHelper(helper));
  child.on('exit', () => stopWindowHelper(helper));
  child.stdin.on('error', () => stopWindowHelper(helper));
  return helper;
}

// asks the helper one line → its answer line ('failed' when it is stuck or ends)
/** @type {(question: string) => Promise<string>} */
function askWindowHelper(question) {
  const helper = windowHelper || (windowHelper = startWindowHelper());
  clearTimeout(helper.idleTimer);
  helper.idleTimer = setTimeout(() => stopWindowHelper(helper), HELPER_IDLE_MS);
  helper.idleTimer.unref?.();
  return new Promise(resolve => {
    helper.waiting.push({ resolve, timer: undefined });
    timeFirstQuestion(helper);
    helper.child.stdin.write(`${question}\n`);
  });
}

// a picture of a running agent process's window → { ok, image?: Buffer (JPEG), window?, inFront?, reason? }; `started`:
// when it started. window: the window's handle, the same for agents in the tabs of one window; inFront: false when
// another tab of that window shows, so the picture is of that tab, null when it can't tell. reason: gone | nowindow | minimized | failed
/** @type {(pid: number, started: number, maxWidth: number) => Promise<WindowPicture>} */
async function pictureOfWindow(pid, started, maxWidth) {
  const line = await askWindowHelper(`picture ${Number(pid)} ${Number(started)} ${Number(maxWidth)}`);
  const image = /^image (\d+) ([01?]) (\S+)$/.exec(line);
  if (image) return { ok: true, window: image[1], inFront: image[2] === '?' ? null : image[2] === '1', image: Buffer.from(image[3], 'base64') };
  return { ok: false, reason: ['gone', 'nowindow', 'minimized'].includes(line) ? line : 'failed' };
}

// the text a running agent process's console shows → { ok, window?, cols?, rows?, cursor?, lines?, reason? } (lines:
// runs of [text, colors] for each row; colors: foreground + 16 × background, of the console's 16). window: as for a
// picture, null when none was found. reason: gone | noconsole (a desktop app's agent, as Codex's) | failed
/** @type {(pid: number, started: number) => Promise<WindowText>} */
async function textOfWindow(pid, started) {
  const line = await askWindowHelper(`text ${Number(pid)} ${Number(started)}`);
  const text = /^text (\d+) (\S+)$/.exec(line);
  if (!text) return { ok: false, reason: ['gone', 'noconsole'].includes(line) ? line : 'failed' };
  try {
    const screen = /** @type {ConsoleScreen} */ (JSON.parse(Buffer.from(text[2], 'base64').toString('utf8')));
    return { ok: true, window: text[1] === '0' ? null : text[1], ...screen };
  } catch { return { ok: false, reason: 'failed' }; }
}

// stops the helper now, instead of when it has been idle a while
function stopPictures() {
  if (windowHelper) stopWindowHelper(windowHelper);
}

module.exports = { processParents, focusWindow, pictureOfWindow, textOfWindow, stopPictures };
