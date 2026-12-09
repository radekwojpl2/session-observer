// The agent's window on Windows (building-blocks/agent-window.js asks): the agent's parent processes, bringing its
// window to the front, and a picture of that window.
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
// (within $StartTolerance ms): otherwise its id was given to another program. Both the focus script and the picture
// helper start with it.
//   Focus: Windows lets only the app in front give the front away: it joins the input of the window in front first,
// and if that is not enough, sends a mouse move of no distance, which counts as your input and does nothing in the app
// in front (a tap of Alt would open its menu).
//   Picture: PrintWindow asks the window to draw itself, so a window behind others is drawn whole; a minimized one
// has nothing to draw. Windows 10 and 11 count an invisible resize border in a window's rectangle: the picture is cut
// to the frame you see.
const WINDOW_SCRIPT = String.raw`
Add-Type -ReferencedAssemblies System.Drawing @"
using System; using System.IO; using System.Runtime.InteropServices; using System.Text;
using System.Drawing; using System.Drawing.Drawing2D; using System.Drawing.Imaging;
public static class SessionObserverWindow {
  [StructLayout(LayoutKind.Sequential)] struct Rect { public int Left, Top, Right, Bottom; }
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
  [DllImport("user32.dll")] static extern bool GetWindowRect(IntPtr window, out Rect rect);
  [DllImport("user32.dll")] static extern bool PrintWindow(IntPtr window, IntPtr dc, uint flags);
  [DllImport("user32.dll")] static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] static extern bool SetProcessDpiAwarenessContext(IntPtr context);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out Rect rect, int size);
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
// process did not start at $TargetStarted
const FOCUS_SCRIPT = String.raw`
if (-not (Test-AgentProcess $TargetPid $TargetStarted)) { 'gone'; exit }
$window = Find-AgentWindow $TargetPid
if ($window -eq [IntPtr]::Zero) { 'nowindow' } elseif ([SessionObserverWindow]::Focus($window)) { 'focused' } else { 'refused' }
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

// ---- pictures: one PowerShell kept running while they are asked for, as starting one takes a second or more
// It reads "<pid> <started> <max width>" lines and answers each with one line:
// image <window handle> <base64 JPEG> | gone | nowindow | minimized | failed.
// Its standard input and output are read once before it attaches to an agent's console, so they stay its pipes.
const PICTURE_SCRIPT = String.raw`
[SessionObserverWindow]::UseRealPixels()
$in = [Console]::In; $out = [Console]::Out
while ($null -ne ($line = $in.ReadLine())) {
  $answer = 'failed'
  try {
    $ask = $line.Trim().Split(' ')
    if (-not (Test-AgentProcess ([int]$ask[0]) ([double]$ask[1]))) { $answer = 'gone' }
    elseif (($window = Find-AgentWindow ([int]$ask[0])) -eq [IntPtr]::Zero) { $answer = 'nowindow' }
    elseif ([SessionObserverWindow]::IsMinimized($window)) { $answer = 'minimized' }
    else { $picture = [SessionObserverWindow]::Picture($window, [int]$ask[2]); if ($picture) { $answer = "image $([long]$window) $picture" } }
  } catch { }
  $out.WriteLine($answer); $out.Flush()
}
`;
const PICTURE_TIMEOUT_MS = 10000; // the first one waits for PowerShell to start and compile its window code
const PICTURE_HELPER_IDLE_MS = 60000; // it stops when no picture was asked for this long

let pictureHelper = null; // { child, waiting: [{ resolve, timer }], buffered, idleTimer }

function stopPictureHelper(helper) {
  if (pictureHelper === helper) pictureHelper = null;
  clearTimeout(helper.idleTimer);
  for (const each of helper.waiting.splice(0)) { clearTimeout(each.timer); each.resolve({ ok: false, reason: 'failed' }); }
  try { helper.child.kill(); } catch { /* already gone */ }
}

function startPictureHelper() {
  const { START_TOLERANCE_MS } = require('./agent-window');
  const script = `$StartTolerance = ${START_TOLERANCE_MS}
${WINDOW_SCRIPT}
${PICTURE_SCRIPT}`;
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
      const image = /^image (\d+) (\S+)$/.exec(line);
      if (image) next.resolve({ ok: true, window: image[1], image: Buffer.from(image[2], 'base64') });
      else next.resolve({ ok: false, reason: ['gone', 'nowindow', 'minimized'].includes(line) ? line : 'failed' });
    }
  });
  child.on('error', () => stopPictureHelper(helper));
  child.on('exit', () => stopPictureHelper(helper));
  child.stdin.on('error', () => stopPictureHelper(helper));
  return helper;
}

// a picture of a running agent process's window → { ok, image?: Buffer (JPEG), window?, reason? }; `started`: when
// it started. window: the window's handle, the same for agents in the tabs of one window. reason: gone | nowindow |
// minimized | failed
function pictureOfWindow(pid, started, maxWidth) {
  const helper = pictureHelper || (pictureHelper = startPictureHelper());
  clearTimeout(helper.idleTimer);
  helper.idleTimer = setTimeout(() => stopPictureHelper(helper), PICTURE_HELPER_IDLE_MS);
  helper.idleTimer.unref?.();
  return new Promise(resolve => {
    // no answer in time: PowerShell is stuck, so it goes, with everything asked of it
    const timer = setTimeout(() => stopPictureHelper(helper), PICTURE_TIMEOUT_MS);
    helper.waiting.push({ resolve, timer });
    helper.child.stdin.write(`${Number(pid)} ${Number(started)} ${Number(maxWidth)}\n`);
  });
}

// stops the picture helper now, instead of when it has been idle a while
function stopPictures() {
  if (pictureHelper) stopPictureHelper(pictureHelper);
}

module.exports = { processParents, focusWindow, pictureOfWindow, stopPictures };
