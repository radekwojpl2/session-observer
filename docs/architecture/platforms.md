# Windows, macOS and Linux

Overview: [README.md](README.md).

## Support

| Function | Windows | macOS | Linux |
| --- | :---: | :---: | :---: |
| Capture events (hook, plugin, extension) | ✅ | ✅ | ✅ |
| Server and dashboard | ✅ | ✅ | ✅ |
| `install`, `update`, `restart` | ✅ | ✅ | ✅ |
| Focus button (window to the front) | ✅ | ✅ | ❌ |
| Live window picture on Home | ✅ | ✅ (Screen Recording) | ❌ |
| Terminal text on Home | ✅ (console) | ✅ (Terminal, iTerm2) | ❌ |
| Programs a session runs or left running | ✅ | ✅ | ✅ |
| Owner-only file modes (`0o600`, `0o700`) | ❌ (no effect) | ✅ | ✅ |
| CI tests | Node 22 | Node 22 | Node 18, 20, 22, 24 |
| Dev build smoke test | ✅ | ❌ | ✅ |

On Linux, the server sends `canFocus: false` and `canPicture: false`. The dashboard then shows no Focus button and no live windows. With a model on, Home → Running shows summary cards there instead. The agent's process is known there as on the other systems, so a quiet session whose agent is open is "idle".

## How one code base runs on three systems

~~~mermaid
flowchart TB
  code[Same JavaScript, Node built-ins only]
  code --> paths["path.join, os.homedir()<br/>no hard-coded separators"]
  code --> poll["log read by polling<br/>(no fs.watch)"]
  code --> spawn["spawn(process.execPath, …)<br/>detached, windowsHide"]
  code --> win["agent-window.js<br/>process.platform"]
  win -->|win32| w[agent-window-windows.js<br/>PowerShell + C#]
  win -->|darwin| m[agent-window-macos.js<br/>ps, AppleScript, JXA]
  win -->|linux| l[process-table-linux.js<br/>/proc, the agent only]
  win -->|other| u["{ missing: 'unsupported' }"]
~~~

`agent-window.js` loads only the module of its own platform. The hook does not load the other one.

## Common parts

| Part | Windows | macOS and Linux |
| --- | --- | --- |
| Data folder | `%USERPROFILE%\.claude\session-observer` | `~/.claude/session-observer` |
| Codex folder | `CODEX_HOME`, else `%USERPROFILE%\.codex` | `CODEX_HOME`, else `~/.codex` |
| OpenCode plugin and database | `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, else `~\.config`, `~\.local\share` | Same rule |
| Server start | `spawn` with `detached`, `windowsHide: true` (no console window) | `spawn` with `detached` |
| Find `claude` on `PATH` | Tries each `PATHEXT` extension. Runs `.cmd` and `.bat` through the shell. | Needs the execute bit. |
| Log file move at midnight | A locked file can refuse the rename. The hook appends where the file is. | Same code. |
| Path compare (Storage) | Case-insensitive | Case-sensitive |
| Installed packages (`package-managers.js`) | Files on disk. Runs `npm root` (by Node, as npm is a `.cmd`), `pip inspect`, `pipx environment` and `uv tool dir`. winget: only the programs it unpacks itself. | The same, with brew, without winget and scoop. |

### Find the dashboard process (`scripts/restart.js`)

~~~mermaid
flowchart TD
  s([restart]) --> os{platform}
  os -->|win32| ps["PowerShell:<br/>Get-NetTCPConnection -LocalPort<br/>+ Win32_Process command line"]
  os -->|other| lsof{lsof installed?}
  lsof -->|yes| l["lsof -t -iTCP:port -sTCP:LISTEN"]
  lsof -->|no| ss["ss -Hltnp 'sport = :port'"]
  l --> cmd["ps -o args= -p pid"]
  ss --> cmd
  ps --> match{command line runs<br/>server/server.js?}
  cmd --> match
  match -->|yes| kill[stop it, start the newest version]
  match -->|no| keep[do not stop it]
~~~

## Focus, pictures and text

Home uses these functions in its Running section: a live picture (mark 2), or the terminal text (mark 3). A click calls Focus.

![Running agents on Home](../home.jpg)

### Find the agent process

The hook runs this one time, at `SessionStart`. The event keeps `pid` and `pidStarted`.

~~~mermaid
flowchart LR
  hook[hook.js] --> walk["walk up the parent processes"]
  walk --> skip["skip shells:<br/>cmd, conhost, powershell, pwsh,<br/>wsl, sh, bash, zsh, fish, …"]
  skip --> skipl["skip a launcher of the same<br/>program (Volta node.exe)"]
  skipl --> agent["first other process = agent<br/>{ pid, started }"]
~~~

| | Windows | macOS |
| --- | --- | --- |
| Process table | PowerShell `Get-CimInstance Win32_Process` (one query) | `ps -axo pid=,ppid=,etime=,tty=,comm=` |
| Parents walked | 8 | 12 |
| Timeout | 10 s | 4 s |
| Start time | Exact | To the second |

In-process agents (OpenCode, pi, omp) use their own process. They do not walk the parents.

Process ids are used again by the system. The server compares the start time (tolerance 3 s). A different start time means that the agent stopped.

### Windows

~~~mermaid
flowchart TB
  subgraph focus["Focus: one PowerShell run each time"]
    f1[Test-AgentProcess: same start time?] --> f2[Find-AgentWindow]
    f2 --> f3{Windows Terminal?}
    f3 -->|yes| f4[UI Automation: select the agent's tab]
    f3 -->|no| f5[console window, or nearest parent with a window]
    f4 --> f6["AttachThreadInput +<br/>SetForegroundWindow"]
    f5 --> f6
  end
  subgraph pic["Picture and text: one PowerShell helper"]
    h1["helper starts on first request<br/>stops after 60 s idle"]
    h1 --> h2["picture: PrintWindow<br/>(also a window behind others)"]
    h1 --> h3["text: AttachConsole +<br/>ReadConsoleOutput"]
  end
~~~

| Item | How |
| --- | --- |
| Native calls | C# compiled at run time by `Add-Type`. No native module. |
| Window to the front | Windows lets only the front app give the focus. The script joins the input of the front window. If that fails, it sends a mouse move of zero distance. |
| Herdr | The terminals run under `herdr-core`, which can outlive the app. The window is the one of `herdr-app`. After the window is in front, `herdr-app do agent.focus` shows the terminal whose first process is a parent of the agent. |
| Window frame | The picture is cut to the visible frame. Windows 10 and 11 add an invisible resize border. |
| Minimized window | No picture (`minimized`). |
| Focus result | `focused`, `refused`, `nowindow`, `gone` |

### macOS

~~~mermaid
flowchart TB
  subgraph focus[Focus]
    a1["ps: agent tty, outermost .app among parents"] --> a2{Terminal or iTerm2?}
    a2 -->|yes| a3[AppleScript: select the tab with the agent tty]
    a2 -->|no| a4["open -a &lt;app&gt;<br/>(VS Code, Ghostty, WezTerm, …)"]
  end
  subgraph pic[Picture and text]
    b1["JXA: CGWindowListCopyWindowInfo<br/>windows of the app"] --> b2["screencapture -x -o -l &lt;window id&gt;"]
    b3["AppleScript: tab text<br/>(Terminal and iTerm2 only)"]
  end
~~~

| Permission | Asked for | Without it |
| --- | --- | --- |
| Automation (control Terminal or iTerm2) | Focus on a tab, terminal text | `notAllowed`, `automation` |
| Screen Recording | Window picture | `screenRecording` |

Herdr runs its terminals under `herdr-core`, an app with no window. The server opens `Herdr.app`, then `herdr-app do agent.focus` shows the terminal whose first process is a parent of the agent.

iTerm2 starts shells from its own server process. The server then looks for the agent tty in the tabs of each running terminal.

### Linux

| Function | Result |
| --- | --- |
| `agentProcess()` | The agent's process, from `/proc` (`process-table-linux.js`) |
| Focus, picture, text | `{ ok: false, reason: 'unsupported' }` |

To add windows on Linux, add `agent-window-linux.js` with `focusWindow`, `pictureOfWindow`, `textOfWindow` and `stopPictures`. Then change `canFocusWindows`, `canPictureWindows` and `platform()` in `agent-window.js`.

## Programs of a session

`process-table.js` reads the programs that run now, for the Processes card. It reads when a page asks, once after an agent stops, and every 10 minutes while a session shows the badge.

| System | List, CPU, memory | Environment |
| --- | --- | --- |
| Windows | `Win32_Process` | The memory of the program (`ReadProcessMemory`). An elevated program refuses it. |
| macOS | `ps -axo` | `ps -E`. macOS gives it for your own programs, not for Apple's. |
| Linux | `/proc/<pid>/stat`, `status`, `cmdline` | `/proc/<pid>/environ`, for your own programs |

A program belongs to a session when it is under the agent's process, or when its environment has the session's id
(`CLAUDE_CODE_SESSION_ID`, `CODEX_SESSION_ID`, `OBSERVER_PARENT_SESSION`…: `parentEnv` in each `manifest.js`). Each
program inherits that id, so a dev server is found after its shell and its agent are gone. The server keeps only these
variables, and `OBSERVER_PORT`, as an environment can hold secrets, and hides secrets in the command lines.

A hook starts the main dashboard from a session, so its server has that session's id too. It is not shown: its
`OBSERVER_PORT` is 4777. A dev dashboard, on another port, is shown.

A Docker container does not run under the agent and has no such id, so the card does not show it.

## Remote pages

A page that is not on `localhost` (`isRemoteDashboard()`) shows no Focus button. The agent window is on the server machine, not on the remote machine.

## Test on each platform

| Test | Where |
| --- | --- |
| `node --test test/*/*.test.js` | CI on Ubuntu, macOS, Windows (`shell: bash` for the glob) |
| `test/server/focus-window.test.js` | Parent walk, shell skip, start-time match, macOS `ps` and tab parse, focus, picture and text endpoints |
| Dev build install | `.github/workflows/dev-build.yml` on Ubuntu and Windows |
