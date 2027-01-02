# Session Observer guide



The details the [README](../README.md) leaves out.



## Views

The views come in two groups. **Home**, **Usage**, **Limits**, **Compare** and **Left behind** work across sessions, and sit in the sidebar above the sessions list: the session picked there changes nothing in them. The session views are in the toolbar at the top (and copied into it while the sidebar is hidden). **⚙ Settings → Views** hides a view you do not use. Home shows how many agents need you, work, wait for your next prompt or are idle (click a number to see only those; **Show all** or **Esc** shows all again), what needs you, then a card for each other running agent: what it does now and for how long. **Picture** and **Text** show its window instead (on Windows and macOS; click one to bring that window to the front). After that come the reports that agents sent back from Analyze, then when each session ran, by project. Its header counts the running agents. Until you pick a span, the timeline shows the last hour, 6 hours or the whole range: the shortest that holds every session whole. A bar is pale where nothing happened for 15 minutes or more. It folds the older finished sessions: **+n ended sessions** shows them. An agent that is open and runs no turn, and had no event for 30 minutes, is **idle**. One whose turn runs stays **working**, and its card says when nothing happened for a while ("no activity for 12m", in amber from 10 minutes). While Freeze is on, only what needs you is live. Running says "2 of 3" when a filter, the search or a window that cannot be shown leaves some out. Running and the sessions group by project, A–Z. Click a project to collapse it. It then still shows how many of its agents need you, and Running asks for no pictures of its windows. **Overview**, **Route**, **Chat**, **Changes**, **Context** and **Analyze** show one session, and their group is headed by its name; with **All activity** picked, Overview, Route and Chat show every session, and Changes, Context and Analyze need one session: until you pick it, they are greyed out, and on Home they are not in the toolbar. Picking a session on the left from Home, Usage or Compare opens the session view used last.

## How it works

Full architecture: [architecture/README.md](architecture/README.md).

~~~mermaid
flowchart LR
  C[Claude Code] -->|plugin hooks| H[scripts/hook.js]
  X[Codex] -->|plugin hooks or CLI config| H
  O[OpenCode] -->|in-process plugin| P[capture/plugin.js]
  P -->|append by day and session| L
  I[pi / omp] -->|in-process extension| E[capture/extension.js]
  E -->|append by day and session| L
  H -->|append by day and session| L[(~/.claude/session-observer/sessions/DAY/*.jsonl)]
  L -->|recent days at start, older on request| S[Local Node server]
  S -->|HTTP and live updates| D[Dashboard in your browser]
  S -. reads transcript when needed .-> T[Claude transcript, Codex rollout, opencode.db or pi / omp session file]
~~~

Each integration appends every event to a JSONL file for its session inside a folder for the current UTC day. The server keeps sessions in memory. At start it reads only the last few days, and the dashboard can load older days on request. The dashboard labels sessions by agent and reads transcripts when a view needs message or context detail.

### Event storage

One file per session, in the folder of the UTC day it was last active.

```
~/.claude/session-observer/
  sessions/<YYYY-MM-DD>/<sha256(session_id)>.jsonl
```

**Hook: append, moving the file forward to today**

~~~mermaid
flowchart TD
  E([hook event]) --> T{today's file exists?}
  T -->|yes| A[append]
  T -->|no| O{file in an earlier day?}
  O -->|no| N[create today's file] --> A
  O -->|yes| M[move it to today, remove the empty folder] --> A
  M -.->|rename refused: file locked on Windows| A2[append where it is, retry on the next event]
~~~

**Server: read recent days, follow moved files**

~~~mermaid
flowchart TD
  S([start]) --> W[read the last OBSERVER_LOAD_DAYS days]
  W --> P[every 400 ms: read new bytes of each file]
  P -->|same file in a newer folder| K[keep the read offset]
  P --> D[push events to the dashboard]
  W -->|Load sessions before …| O[read older days]
~~~

- **Delete (×):** removes the session's file.
- **Midnight race:** a new session can get two files; the server reads them in order.

<details>
<summary>Alternatives considered</summary>

| Approach | Why not |
|---|---|
| One combined `events.jsonl` | Every start reads everything; deleting a session rewrites the file |
| Per-session files, flat | Every start reads every session ever |
| Per-session files + SQLite | Needs Node 22.13; two sources of truth; the hook would wait on a lock |
| Day files shared by all sessions | Deleting a session rewrites every day file it is in |
| Per-session files split at midnight | The server must merge a session's days |

</details>

## Install by hand



The [README](../README.md#install) installs every agent with one command. This installs each agent by hand instead.

### Dev builds

A dev build has `main` and the pull requests with the label `dev`, before their release. Use it to test a feature
before it goes to `main`. Each change to `main` or to those pull requests makes a new dev build, as a GitHub
prerelease.

~~~sh
npx session-observer@latest install --dev      # the dev channel
npx session-observer@latest update             # the newest dev build or release
npx session-observer@latest install --stable   # back to the releases
~~~

The command keeps the channel in `~/.claude/session-observer/channel`, so `update` stays on it. A dev build comes
before its release (`0.31.0-dev.7` < `0.31.0`), so the release replaces it when it is out. Claude Code gets the
plugin `session-observer-dev` in place of `session-observer`: install one of the two, not both. On the dev channel,
the dashboard header shows **dev** next to the version, and a link when a newer dev build is out.

### Claude Code

The plugin installs Claude Code hooks and starts the dashboard when a session begins.

From a local clone:

~~~sh
claude --plugin-dir ./session-observer
~~~

Or install from the marketplace:

~~~text
/plugin marketplace add radekwojpl2/session-observer
/plugin install session-observer@session-observer-marketplace
~~~

Restart Claude Code after installing so the hooks load. To update later, run `/session-observer:update` in Claude Code, or `npx session-observer@latest update` in a terminal.

#### Optional: usage limits and the exact context window

Claude Code sends your 5-hour and weekly limits, and the active model's actual context window, to its [status line command](https://code.claude.com/docs/en/statusline). To share them with Session Observer, run:

```sh
npx session-observer@latest statusline
```

The command shows the change to `statusLine` in your Claude Code `settings.json` and asks before it makes the change. Your own status line stays and shows the same text. The setup continues to work after an update of Session Observer. After a change of the channel (`--dev`, `--stable`), run `statusline --remove` and then `statusline` again. To take the filter out, run `npx session-observer@latest statusline --remove`: this puts your own command back. If you added the filter by hand before, remove it from the command first.

- A `statusLine` in the settings of a project replaces the one in your user settings. The filter does not run there.
- On Windows, the filter needs Git for Windows if you have your own status line.
- The limits come only with a claude.ai subscription, or behind a gateway with a spend limit, and only after the first answer in a session. With an API key, Bedrock or Vertex there are none.
- Without the filter, Session Observer still reads from the transcript that a limit was reached and when it resets, but not the percentage.

The filter saves the model ID and window size in `context-windows/` under the dashboard data directory, keyed by a hash of the session ID, and the percentage and reset time of each limit in `limits/`. Session Observer keeps estimating the window for sessions without a matching report.

#### Read the limits now

A limit is as old as the last answer of its agent. **⚙ Settings → Limits…** turns on a **Read now** button on the card of an agent. It is off by default, and there is no timer: only your click does this.

| Agent | What a click does |
| --- | --- |
| Codex | Starts `codex app-server` and asks it for the limits. Codex uses its own login |
| omp | Starts `omp usage --json --redact`. omp uses its own logins. A second account of the same provider shows as "2" |
| GitHub Copilot CLI | Starts `copilot --headless --stdio` and asks it for the quota. Copilot uses its own login |
| OpenCode Go | Sends a request to `https://opencode.ai/inference/go/v1/usage` with your API key |

- The programs must be on the PATH of the server. A program that gives no answer in 20 seconds is stopped.
- For OpenCode Go, give the name of an environment variable that holds the key, for example `OPENCODE_API_KEY`. The server must have started with that variable. The key is not saved, logged or sent to the page.
- Session Observer does not read the login or the credential file of an agent. Claude Code and pi have no command for this.
- Only the dashboard on this machine can use it.

### Codex

Codex can load the hooks as a desktop plugin or from its CLI hook config.

**Codex desktop app:** add the marketplace, then install Session Observer in the desktop app. Adding a marketplace alone does not activate its hooks:

~~~sh
codex plugin marketplace add radekwojpl2/session-observer
~~~

**Codex CLI:** `npx session-observer@latest install codex` adds the hooks to your Codex config. Or, from this repository:

~~~sh
node scripts/setup-codex.js
~~~

The setup script keeps your existing hooks. Run it again if you move this repository. To remove only these hooks, run:

~~~sh
node scripts/setup-codex.js --remove
~~~

On first use, open /hooks in Codex and trust the Session Observer hooks. The dashboard starts on the first session if it is not already running.

### OpenCode

OpenCode has no hook commands, so Session Observer adds a plugin that runs inside it: `npx session-observer@latest install opencode`. Or, from this repository:

~~~sh
node scripts/setup-opencode.js
~~~

This writes `session-observer.js` into OpenCode's plugin folder (`~/.config/opencode/plugin/`, or under `$XDG_CONFIG_HOME`). Restart OpenCode afterwards. Run it again if you move this repository. To remove it:

~~~sh
node scripts/setup-opencode.js --remove
~~~

The plugin starts the dashboard with the `node` on your PATH. What it records, passes through or leaves out: [server/lib/agents/opencode/FIDELITY.md](../server/lib/agents/opencode/FIDELITY.md).

### pi and omp

[pi](https://github.com/earendil-works/pi) and [omp (oh-my-pi)](https://github.com/can1357/oh-my-pi) have no hook commands. They load extensions instead, so Session Observer ships one: `npx session-observer@latest install pi omp`. Or, from this repository:

~~~sh
node scripts/setup-pi.js
~~~

It installs for each of pi (`~/.pi`) and omp (`~/.omp`) that is set up on this machine, or for the ones you name (`node scripts/setup-pi.js omp`). It writes a one-line `extensions/session-observer.js` that loads `server/lib/agents/pi/capture/extension.js` from this clone. Run it again if you move this repository. Restart pi or omp, or run `/reload`, to load it. To remove it, run:

~~~sh
node scripts/setup-pi.js --remove
~~~

To log somewhere other than `~/.claude/session-observer`, add `--data-dir <folder>` (for example when a sandbox hides `~/.claude`, or for scheduled runs that don't get your shell's variables), and start the dashboard server with the same folder in `OBSERVER_DATA_DIR`. pi's folder follows `PI_CODING_AGENT_DIR`. For an omp profile, the script uses `OMP_PROFILE`; set `OMP_AGENT_DIR` to choose another folder. The dashboard server runs on Node, so omp (which runs on Bun) needs `node` on your PATH to start it. What it records, passes through or leaves out: [server/lib/agents/pi/FIDELITY.md](../server/lib/agents/pi/FIDELITY.md).

### GitHub Copilot CLI

[Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli) runs hook commands: `npx session-observer@latest install copilot` adds them. Or, from this repository:

~~~sh
node scripts/setup-copilot.js
~~~

This writes a file of its own, `session-observer.json`, in `~/.copilot/hooks/` (or `$COPILOT_HOME/hooks/`). Your other hook files and `settings.json` do not change. Restart Copilot CLI afterwards. Run it again if you move this repository. To remove it:

~~~sh
node scripts/setup-copilot.js --remove
~~~

Copilot CLI also runs the hooks of a repository's `.claude/settings.json`. Session Observer leaves those out, so a session shows once, as a Copilot session. Model steps, tokens, cost, refused calls and the Context view come from Copilot's session file (`~/.copilot/session-state/`). That file has the names of the tools and the size of their definitions, but not the definitions. What it records, passes through or leaves out: [server/lib/agents/copilot/FIDELITY.md](../server/lib/agents/copilot/FIDELITY.md).

## Claude Code, Codex, OpenCode, pi and omp: what differs

| | Claude Code | Codex | OpenCode | pi and omp |
|---|---|---|---|---|
| Hook setup | Installed with the Claude Code plugin | Desktop plugin or CLI setup script | Plugin setup script | Extension setup script (`scripts/setup-pi.js`) |
| Event source | Claude Code hook events | Codex hook events, including model request and usage events | Its plugin hooks and bus events, translated; each keeps OpenCode's own event | Its extension events, translated in the agent's own process; each keeps the agent's own event |
| Message and context source | Claude session transcript | Codex rollout file in ~/.codex/sessions | The plugin: steps, tokens, replies and the system prompt as they happen | The extension: each finished reply with its tokens, and the system prompt when it changes |
| Context detail | Transcript, instructions, tools, skills and attachments when recorded | Rollout parser reads prompts, replies, tool activity and context metadata | OpenCode's own database (`opencode.db`, read-only, Node 22.5+): prompts, replies, reasoning, tool calls with full output, steps, subagents. Tool definitions aren't stored there | The agent's own session file (~/.pi/agent/sessions or ~/.omp/agent/sessions), its active branch: prompts, replies, thinking, tool calls and results, compactions, prompt changes. omp keeps only a digest of the main session's system prompt, so the view shows the one the extension recorded |
| Subagents | In the same session | In the same session | A session of their own, linked to the task call that started it | omp: a session of their own (its task tool), nested under the one that ran it; pi has none |
| Reasoning | Shown when the transcript provides it | Codex stores reasoning encrypted; only available summaries are readable | In the Context view, from its database | Shown when the model returns thinking text |
| Dashboard | Same local dashboard and event log | Same local dashboard and event log | Same local dashboard and event log |

## Tricky details

- **Hooks stay out of the way.** The hook writes events quickly, swallows errors and exits successfully so it does not block the coding session.
- **Remove one session's Observer data.** Use its × button on Home or in the session list to delete its JSONL file. If the agent is still running, later events can create a new entry. Its original transcript, rollout, OpenCode session or pi / omp session file is not deleted.
- **The sessions are not merged.** Claude Code, Codex, OpenCode, pi and omp sessions share a dashboard, but each keeps its own transcript and session identity.
- **Agents started by agents are linked.** When Claude Code runs `codex exec`, or Codex runs `claude -p`, the new session nests under the one that started it on Home, Overview says "started by", and the call that started it links to it. The hook reads the parent from the environment: `CLAUDE_CODE_SESSION_ID`, or `CODEX_SESSION_ID` with `CODEX_TOOL_CALL_ID`. OpenCode, pi and omp set `OBSERVER_PARENT_AGENT` and `OBSERVER_PARENT_SESSION` for what they run. Claude Code started by Claude Code is not linked: Claude Code replaces that variable with its own id.
- **Codex hooks need trust.** Trust them once in Codex with /hooks. The CLI script preserves your other hooks, but its paths point to this clone.
- **Context sizes are estimates.** Transcript formats and token counts differ by agent. Codex's rollout format is undocumented and may change; encrypted reasoning text cannot be recovered by the dashboard.

## Privacy and stored data

Session Observer writes hook events to `~/.claude/session-observer/sessions/<day>/<session-hash>.jsonl`. Versions before 0.10 wrote one combined `events.jsonl` instead. This version does not read or import it: to keep that history, run version 0.34.0 once first (`npx session-observer@0.34.0 install`), which moves it into these folders. A `deleted-sessions.jsonl` from an earlier version is no longer used. Session logs can contain prompts, commands and tool output. The server binds to `127.0.0.1` by default and reads Claude transcripts, Codex rollouts, OpenCode's `opencode.db` (read-only) or pi / omp session files locally when needed. Treat them as sensitive. With **⚙ Settings → Model…** on (it is off by default), the first prompt and the last turns of a session, with secrets hidden, go to the model you pick when a turn ends (see [Summaries from a model](#summaries-from-a-model)), and so does an error you click **✦ Explain** on, with its step and prompt (see [Explain with a model](#explain-with-a-model)); a model that is not on this machine gets them over the network. With **Read now** on for an agent (it is off by default), a click asks that agent for its limits (see [Read the limits now](#read-the-limits-now)).

To clear Observer's event history, stop the server and delete the `sessions` directory from the configured data directory, and `events.jsonl` and `deleted-sessions.jsonl` if an earlier version left them there. To drop only old history, use **⚙ Settings → Storage…** to delete the days before a date, or set `OBSERVER_KEEP_DAYS` to keep only the last days. Pinned sessions are kept in both cases. This does not delete the original Claude or Codex transcripts, OpenCode's own sessions, or pi / omp session files.

## Troubleshooting

- **No sessions appear:** start a new Claude Code, Codex, OpenCode, pi or omp session after installing. For Codex, open `/hooks` and trust Session Observer; for Codex CLI, rerun `node scripts/setup-codex.js` if you moved the repository. For OpenCode, restart it after setup, and rerun `node scripts/setup-opencode.js` if you moved the repository. For pi or omp, check that `extensions/session-observer.js` is in its folder (`~/.pi/agent` or `~/.omp/agent`) and that it reported no extension error at start, and rerun `node scripts/setup-pi.js` if you moved the repository.
- **The dashboard does not open:** start it with `node server/server.js`. If port 4777 is already in use, start it on another port:

  ~~~powershell
  $env:OBSERVER_PORT=4778; node server/server.js
  ~~~

  In Command Prompt, use `set OBSERVER_PORT=4778&& node server/server.js`.
- **Events appear, but transcript details are missing:** transcript and context views read the source app's local transcript or rollout. Confirm the file is available to the same user running the dashboard.
- **No Focus button, or no live window on Home:** Focus and live windows work only on Windows and macOS, and only in a page opened on the agent's own machine (`localhost`). A session that started before Session Observer found its window shows none: start or resume the session again. A session whose agent stopped shows none.
- **macOS: Focus does not select the tab, or Home shows no terminal text:** allow Session Observer to control your terminal in **System Settings → Privacy & Security → Automation**. Terminal text works only in Terminal and iTerm2.
- **macOS: Home shows text, not a picture:** turn on the app that started the dashboard (usually your terminal) in **System Settings → Privacy & Security → Screen Recording**. Then restart that app.
- **Home shows text for a minimized window:** a minimized window has no picture. Restore the window.
- **Windows: "Windows did not let the window come to the front":** Windows refused the focus change. Bring the window to the front by hand.

How Focus and live windows work on each system: [architecture/platforms.md](architecture/platforms.md).

## Use

The first session starts the server automatically. Open [http://localhost:4777](http://localhost:4777). To start it manually:

~~~sh
node server/server.js
~~~

Try a synthetic demo without writing to your real event log:

~~~sh
node scripts/demo.js
~~~

The demo opens at http://localhost:4800.

### Filter the sessions

The sessions list starts with the sessions that need you, the longest waiting first, then the other running ones, each with what it does and for how long. The rest stand under their project folder, which shows its newest three: **+n more** shows the others. A session moves only when it starts to wait, runs or ends.

**Filters** above the sessions list holds the time range and the order of the list, and narrows what the views show. **Agent** and **Project** show the sessions of one agent or one project folder, in the sessions list, Home, Usage and All activity. Each shows only when the loaded sessions have more than one to choose from. A project is the session's folder, as in the headings of the sessions list. Two folders with the same name show their path. The session that is open stays in the list. The page keeps both choices when you reload it. **Reset filters** clears them.

### Export a session for an agent to analyse

`GET /api/export?session=<session id>` returns the session as compact JSON: its summary, tokens and cost, and a timeline of its prompts, model steps, tool calls with their results, and compactions. Ask an agent to fetch it and analyse the session. For a long session, `&turns=3-5` takes some of its turns, `&compaction=1` the turns before and after its first compaction, and `&output=none` leaves the tool output out. The dashboard's **Analyze** view has the prompts ready for the selected session, with Copy: the whole session, the turns around a compaction, or one turn. Each asks the agent for checks, pointers, rules, skills, hooks and settings ready to apply, ranked by what they would save, and for what to put where: the always-loaded instruction file stays short. The agent sends its report back as an HTML page: Home lists the newest reports, the Analyze view opens one as it comes, and its links open the turns and tool calls it cites. A preference profile, picked above the prompts and kept in the browser, tells the agent who you are, what matters most to you, and the report's language, length and layout ([docs/export.md#preferences](export.md#preferences)). The same prompts are in [docs/export.md#analyze](export.md#analyze). Any recorded session exports, also one older than the loaded days or longer than `OBSERVER_MAX_EVENTS`: it is read from its log files. The format: [docs/export.md](export.md).

### See what a session changed

Open a session and pick **Changes**. On the left are the files that are not committed, then the session's commits, newest first. Open a commit to see its files. Click a file to see its diff. **‹** and **›** go to the previous and next file.

The commits and diffs come from git, so they work the same for every agent. The turn of a file comes from the log. Click the turn to open it in Route, and go back in the browser to return to the file.

- **likely**: a shell command names the file, or the turn made the commit. The log does not say that it changed the file.
- **turn not known**: no call names the file. A script or you can have changed it.

**Not committed** shows only the session's own files. When more sessions work in one folder, each file goes to the session that changed it last, and the view says how many other files there are ("3 files not from this session"). Another git worktree that the session worked in has a group of its own.

The git graph at the left shows how the session's commits are connected. Each branch has a colour, and a line goes from a commit down to its parent. A dashed line goes to the next commit of the same branch when they are not connected directly. Click **Git graph** above the list to collapse the list to the graph and the start of each commit message, so the diff gets more width. Click it again to expand the list.

How all of this is found, with diagrams: [changes.md](changes.md).

- The view is read only, and the dashboard reads git only while it is open.
- Files that usually hold secrets (`.env`, `*.pem`, `*.key`, `*.p12`, `*.pfx`, SSH keys) show their name, but not their content. Any other file shows as it is.
- A diff stops after 3000 lines, and says so. An image (PNG, JPEG, GIF, WebP, AVIF, BMP, ICO) shows before and after, up to 5 MB each. Any other binary file shows its size before and after.
- Git runs no program that the repository's own config names.

### Compare sessions

Put up to three sessions side by side: the same task run again, or done by another agent. The first one, **A**, is the baseline; every other number shows its change from A. When the first prompts differ, the sessions did different tasks, so no number is marked better, worse or best; a cost that leaves out steps without a price (**≥**, **\***) never is. Click the compare button beside a session (on hover), or open **Compare** and add sessions from its menu. Compare shows each session's setup, numbers (outcome, working time, cost and the times it needed you first, then the rest in groups), tools, files, answers and every step, and hides secrets as •••. It works from the keyboard too: **←** and **→** change the tab, **Space** or **Enter** opens a turn or a step, **Esc** closes the step.

### Usage over time

**Usage** shows what your sessions cost and used, day by day in your time zone: over the last 7, 14, 30 or 90 days, as cost (estimated at API prices, see [Cost estimates](#cost-estimates)) or as tokens. A stacked bar per day splits each day by agent, model or project, and lists below give the same numbers by agent, by model and by project, with the sessions that cost the most (click one to open it). It follows the agent and project filters and the search. Only loaded sessions count: when the period starts before the oldest loaded day, the view says so and offers **Load sessions before …**. The same numbers come from `GET /api/usage?from=<YYYY-MM-DD>&to=<YYYY-MM-DD>&tz=<time zone>`: each session's cost and tokens per day and model, and its prompts.

### Usage limits

**Limits** in the sidebar shows how much of its usage limits each agent used, and when they reset. The values are the last ones that each agent reported, with their age: Claude Code through its status line and its transcript, Codex in its session file, pi and omp in the response headers of a Claude or ChatGPT account. OpenCode says only that a limit was reached. GitHub Copilot CLI gives its limits only when you click **Read now**. Home shows a line when a limit is at 75% or more, and the **Notify** menu also alerts at 90% and when a limit is reached. The page sends no request and starts no program, except when you click [Read now](#read-the-limits-now). A value that is not known is **n/a**, with the reason. API: `GET /api/limits`, `GET /api/limits/agents`.

### What agents left behind

**Left behind** in the sidebar shows what agents left on this machine: the programs that still run, git worktrees with their changed files and commits not pushed, global packages, and scratchpad folders by size. It stops, deletes and removes nothing. Packages come from every session in the log, and the ones you keep are in `kept-packages.json` in the data folder; the rest comes from the loaded sessions. API: `GET /api/processes/left-running`, `GET /api/storage/left-behind`, `GET /api/storage/left-behind/packages`.

### Storage

**⚙ Settings → Storage…** shows what Session Observer keeps on disk and where each agent keeps its own sessions. It lists the size of the session logs by agent and by month, the reports, and the other files in the data folder (such as `events.sqlite` or a backup that an older version left). It also shows the folder of each agent's sessions, as the loaded sessions name them: Claude Code transcripts, Codex rollouts, OpenCode's database, pi and omp session files. Session Observer only reads those files, and never changes or deletes them. What agents left behind has a page of its own, with a link here. Pick a day to delete the session logs before it, with their reports. Pinned sessions are kept. **Clear log** is there too. To delete old days on their own, set `OBSERVER_KEEP_DAYS` (see [Config](../README.md#config)). The same numbers come from `GET /api/storage`. `POST /api/storage/delete-before?day=<YYYY-MM-DD>` deletes the days, as UTC day folders.

### Summaries from a model

With many agents at work, it takes time to read Route or Chat to see what each one does. **⚙ Settings → Model…** can turn on a model that sums up each session as it works. It is off by default: then no request goes to a model, and Home, Overview and Route show no summary.

| When | Home → Running | Overview | Route, Overview turn chart, Details |
|---|---|---|---|
| A turn runs | what the agent does now, made again as it works | that, the turn's task and its steps (✓ done, → under way), then what the session got done before | — |
| A turn ended | **Finished:** or **Stopped:** and what the session got done | that line and a short paragraph on the whole session | the turn's name (✦), made once; the prompt stays in the tooltip and in Details |

With a model on, **Show each window as** in Home → Running has a third choice, **Summary**: a card for each running agent, in place of its window. It shows the permission or question the agent waits on you for, then what it does now, your request and its steps, or the result once the turn ended. A turn with no summary yet shows its prompt and its last tool call. The cards make no new request to the model, and the dashboard reads no window for them. Where no window can ever be pictured (on Linux, and in a dashboard opened from another machine), the cards show at once and there is no choice.

- **Provider**: Off, Ollama (`http://localhost:11434/v1`), LM Studio (`http://localhost:1234/v1`) or a custom URL. Each serves the OpenAI-compatible API (`/v1/models`, `/v1/chat/completions`), so a cloud provider with a free tier works too (GitHub Models, Groq, OpenRouter). A URL that is not on this machine shows a warning: session text leaves the machine, and some free tiers can use it for training.
- **Model**: the list comes from the provider; a custom URL is listed once it is saved (the server calls no address a request names, only Ollama's, LM Studio's and the saved one). An id can also be typed. A model that thinks first (Gemma 4, Qwen 3) is asked not to (`reasoning_effort: "none"`); a provider that refuses that field gets the request again without it.
- **Key**: optional. It stays on the server, in `model.json` in the data folder (file mode `0600`). The page never gets it back. A new URL drops the saved key.
- **Context (tokens)**: the model's context window. The session text is cut to fit it.
- **Test** saves the settings and asks the model one short question.

What the model reads: the session as `/api/export?output=none` gives it (prompts, replies and the main argument of each tool call, no tool output), with secrets hidden as •••. While a turn runs: that turn (at most about 3,000 tokens). When a turn ends: the folder and first prompt, then the newest turns, as many as fit (at most about 6,000 tokens), and how the turn ended (a reply, an error, an interrupt), so the line can say the run stopped; and, for the turn's name, that turn alone. It writes in the dashboard's language: saving the settings, or opening the dashboard on this machine in another language, sets it. Its answer is used as plain text, cut short; the model gets no tools. Requests go one at a time, in a queue, and the dashboard never waits for them. A turn that ends makes two requests (what the session got done, and the turn's name). While a turn runs, what the agent does is made again as soon as it did something and at least 15 seconds after the last time (`OBSERVER_SUMMARY_REFRESH_MS`; 0 makes none while a turn runs); a shorter turn makes none. It is not instant: a small local model takes a few seconds to answer, and busy sessions take turns in the queue. A session that did nothing since its summary gets no new request, so opening its Overview or restarting the server sends none. Turning the model on sums up the sessions that still run. Turns that ended before the model was on keep their prompt as their name. Summaries are kept in `summaries.json` in the data folder. When the model is off, not reachable or at its limit, the dashboard works as before and the summaries keep their last value; one made for an older turn is dimmed. Only the dashboard on this machine can change these settings (`GET` and `PUT /api/model`, `POST /api/model/models`, `POST /api/model/test`).

### Explain with a model

With the model on (see [Summaries from a model](#summaries-from-a-model)), you can ask it to explain an error. It is on demand: nothing goes to the model until you click **✦ Explain**.

| Where | Explain shows when you point at | What the model reads |
|---|---|---|
| Details, an open row | the **Error** of a failed tool call | the step's input and error, the prompt of its turn and the step before it |
| Chat, and its row in Details | the error a turn ended with | the error, the prompt of the turn and the step before it |

The answer is 2 or 3 short bullets: what went wrong, why, and what fixes it. It streams in below the error, in the dashboard's language; **Stop** ends it. It stays in the browser tab and is not stored on disk: **Explain** again on the same error shows it and sends no new request, and **✕** hides it. The answer is shown as text, and the model gets no tools. An explanation goes before the summaries that wait in the queue (`POST /api/sessions/<id>/explain`).

- **Long errors**: what fits the model's context is sent as the log has it. The log keeps the first 8,000 characters of each field. A text that does not fit keeps its start and its end. A note below the answer says when something was left out.
- **Secrets**: tokens, passwords, cookies and `Authorization` headers in known formats are hidden as ••• before anything is sent. Patterns cannot know every secret: one in a format of its own can get through. With a model on this machine, nothing leaves it.
- **Other machines**: like **Tag again**, it works only in a dashboard open on the server's own machine. On another one there is no Explain button.

### Topics from a model

With the model on (see [Summaries from a model](#summaries-from-a-model)), the model also tags each session with the kind of work it is. A tag is a kind of work, not a part of a product, so the same 10 built-in tags fit every person and project, and two radars can be compared:

| Tag | What the model reads |
|---|---|
| feature | Build something new or extend what exists |
| bug fix | Find and fix something that does not work |
| refactor | Change the structure, not the behaviour: rename, move, clean up |
| tests | Write, run or fix tests; try the product by hand |
| review | Read and judge code, a PR or a session |
| planning | Issues, specs, designs, estimates, decide what to do |
| docs | README, guides, comments, posts and other text |
| ci & deploy | Pipelines, releases, branches, environments |
| maintenance | Dependencies, config, set-up, clean-up of the repo or machine |
| research | Questions, explain code, learn a tool, compare options |

- **When**: after the first prompt of a session ends, and again when the session ends (also when a resumed session ends again). Not on each event. If the model does not answer, the session waits until the model answers another request; if the server was down, until it starts. A session with no prompt, or a subagent's session, gets no tags and no request.
- **What the model reads**: the session's name, its first prompt and its newest work, as for the summaries (`/api/export?output=none`, secrets hidden), about 1,000 tokens per session. Several sessions go in one request, in the same queue as the summaries. It answers with JSON: 1 or 2 tag ids per session. An id that is not in the list becomes `other`.
- **Overview**: the session's tags, who set them (the model, at which prompt, or you), a × to remove one and a list to add one. The model never changes tags you set.
- **Usage → Topic**: the cost or tokens per day by tag; **What you work on**, a radar with one spoke per built-in tag (the share of prompts in this period, solid, against the period before, dashed; a notice says when some of those days are not loaded, with a button that loads older ones); and **By topic**, each tag's prompts, share and change. A session with 2 tags gives half of its prompts, cost and tokens to each. A click on a row shows only that tag's sessions in the session list; the × beside the tag in the list's heading shows them all again.
- **⚙ Settings → Model… → Tags**: **Tag sessions** turns tagging on or off; clear a tag to hide it (the model is not offered it, and the radar has no spoke for it); **Tag again** tags the sessions of the last 7 days again, all but those whose tags you set.

With the model off, or Tag sessions off, no tag shows, you cannot set one, and Usage has no Topic group; tags already made stay. Tags are kept in `tags.json` in the data folder. API: `GET /api/tags`; `PUT /api/tags` and `POST /api/tags/again` (this machine only); `PUT /api/sessions/<id>/tags` sets a session's tags; `/api/sessions`, `/api/usage` and `/api/export` give each session's tags.

### Desktop notifications

Choose **Notify** under **⚙ Settings** in the header to get a desktop notification when a session needs you (a permission, a question, an MCP server asking), and optionally when a turn finishes. The browser asks for permission the first time. Notifications appear only while the dashboard window is not focused. Click one to open that session.

### Keyboard shortcuts

Press **?** (or the **?** button in the header) for the list.

- **Turns:** **j** / **k** (or **]** / **[**) step through them, **g** / **Shift+G** go to the first / last, **Esc** closes the turn.
- **Sessions:** **Shift+J** / **Shift+K** step through them, **0** goes to All activity, **u** to the next session that needs you, **Shift+U** brings the window that waits the longest to the front, **`*`** pins or unpins the selected session, **c** adds it to Compare or takes it out.
- **Views and panels:** **1**–**9** switch between Home, Usage, Compare, Overview, Route, Chat, Changes, Context and Analyze, **m** opens Limits and **b** Left behind (also in the sidebar and the toolbar); **s** hides or shows the sessions list, **d** Details, **w** widens Details over the view; **f** puts Compare in full width.
- **Other:** **/** goes to the search, **p** freezes the live updates.

The same dialog has a tab with common Claude Code keys, linked to its docs.

## Cost estimates

Overview and Compare show what a session cost at the model maker's API prices. Each model step is priced from its tokens: input, output, cache reads, and cache writes. Claude's 1-hour cache writes cost more than 5-minute ones and are priced separately. Prompts above a model's long-context threshold use the higher price. OpenCode reports what each step cost, and that figure is used as it is.

It is an estimate. On a subscription such as Claude Max or ChatGPT Plus you don't pay per token, but the estimate still compares runs fairly. A model with no known price shows **–**. A total that leaves out such steps is marked **\***.

The built-in prices come from the [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) and [OpenAI](https://developers.openai.com/api/docs/pricing) pricing pages (November 2026), in `server/lib/features/cost/prices.js`. To add a model or correct a price, create `prices.json` in the data directory (`~/.claude/session-observer/` by default) and restart the server. Prices are USD per million tokens. `input` and `output` are required. A missing cache price falls back to the input price.

~~~json
{
  "deepseek-v4.1-flash": { "input": 0.3, "output": 1.2, "cache_read": 0.03 },
  "claude-opus-5-5": { "input": 4, "output": 20, "cache_read": 0.2, "cache_write": 5, "cache_write_1h": 8 }
}
~~~
