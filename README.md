<p align="center"><img src="docs/brand/cover.png" alt="Session Observer" width="860"></p>

# Session Observer

**One local dashboard for Claude Code, Codex, OpenCode, pi and omp.** Follow prompts, tool calls, model steps, subagents, context use and failures as they happen.

[![Tests](https://img.shields.io/github/actions/workflow/status/radekwojpl2/session-observer/ci.yml?branch=main&label=Tests&logo=github)](https://github.com/radekwojpl2/session-observer/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/radekwojpl2/session-observer?label=release)](https://github.com/radekwojpl2/session-observer/releases)
[![npm](https://img.shields.io/npm/v/session-observer?label=npm&logo=npm)](https://www.npmjs.com/package/session-observer)
[![Stars](https://img.shields.io/github/stars/radekwojpl2/session-observer?style=flat&label=stars&color=blue)](https://github.com/radekwojpl2/session-observer/stargazers)
[![License: MIT](https://img.shields.io/github/license/radekwojpl2/session-observer?label=license&color=brightgreen)](LICENSE)
[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-D97757)](#install)
[![Codex plugin](https://img.shields.io/badge/Codex-plugin-412991)](#install)
[![OpenCode plugin](https://img.shields.io/badge/OpenCode-plugin-211E1E)](#opencode)
[![Dependencies: zero](https://img.shields.io/badge/dependencies-zero-brightgreen)](#development)
[![Last commit](https://img.shields.io/github/last-commit/radekwojpl2/session-observer?label=last%20commit&color=brightgreen)](https://github.com/radekwojpl2/session-observer/commits/main)

## Screenshots

The screenshots come from real Claude Code, Codex and OpenCode sessions. The numbered labels were added for this README; the dashboard doesn't show them.

![Mission Control with the sessions grouped by project folder, what each one is doing, and the views in the header](docs/home.jpg)

*Mission Control: pinned sessions above the project tree. Click a session's star on Mission Control or in the left session list to pin or unpin it. Pinned sessions stay above other sessions in their group and remain visible outside the selected date range.*

![Overview of a session: its totals and cost, one bar per turn, context use and activity by group, with the open turn in Details](docs/overview.jpg)

*Overview: totals, one bar per turn, context use and activity. Click a bar to open the turn.*

![Route of one turn with two parallel subagents and an open tool call](docs/route.jpg)

*Route: follow a turn through tool calls and parallel subagents. Click a stop to see its input and output.*

![Chat with a prompt, a tool call chip and the formatted reply](docs/chat.jpg)

*Chat: prompts, thinking, tool chips and replies in order.*

![Context view with a context window grid and estimated tokens by category](docs/context.jpg)

*Context: what fills the context window, down to each record.*

![Compare with Claude Code, OpenCode and Codex reviewing the same branch: the sessions pinned at the top, each one's setup, and its numbers against A](docs/compare.jpg)

*Compare: up to three sessions side by side, each measured against the first.*

### Views

The header shows the views in two groups. **Mission Control**, **Usage** and **Compare** work across sessions: the session picked on the left changes nothing in them. Mission Control shows what needs you, then a live picture or the terminal text of each running agent's window (on Windows and macOS; click one to bring that window to the front), then every session by project. **Overview**, **Route**, **Chat**, **Context** and **Analyze** show one session, and their group is headed by its name; with **All activity** picked, Overview, Route and Chat show every session, and Context and Analyze are greyed out until a session is picked. Picking a session on the left from Mission Control, Usage or Compare opens the session view used last.

## How it works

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
  deleted-sessions.jsonl   ← deleted session ids, so they are not imported again
  events.jsonl             ← written only by older plugin versions; imported at start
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
  S([start]) --> I[import events.jsonl into day folders, skip deleted ids]
  I --> W[read the last OBSERVER_LOAD_DAYS days]
  W --> P[every 400 ms: read new bytes of each file]
  P -->|same file in a newer folder| K[keep the read offset]
  P --> D[push events to the dashboard]
  W -->|Load sessions before …| O[read older days]
~~~

- **Delete (×):** removes the session's file and adds its id to `deleted-sessions.jsonl`.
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

## Install

Needs Node.js 18 or newer. There is no build step, and nothing to clone.

One command installs Session Observer for every agent set up on your machine, or for the ones you name
(`claude`, `codex`, `opencode`, `pi`, `omp`):

~~~sh
npx session-observer@latest install
npx session-observer@latest install codex opencode
~~~

Claude Code gets the plugin from the marketplace. Codex, OpenCode, pi and omp load a copy of the latest release, which
the command downloads into `~/.claude/session-observer/app/<version>` and checks against the release's checksum. The
command then starts the dashboard and says what to restart in each agent.

To update every agent later:

~~~sh
npx session-observer@latest update
~~~

It updates the Claude Code plugin (reinstalling it if the version did not change) and moves each agent installed with
`install` onto the latest release, keeping a `--data-dir` you gave pi or omp. Then it stops the old dashboard server
and starts the newest version on `OBSERVER_PORT` (4777 by default). An agent you set up from a clone with its setup
script is left alone and named in the output: update it there (`git pull`), or run `install` for it to let `update`
keep it current. In Claude Code, `/session-observer:update` runs the same update.

`pnpm dlx`, `yarn dlx` and `bunx` run the same commands. To run them straight from GitHub, without npm:
`npx github:radekwojpl2/session-observer install`.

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

The sections below install each agent by hand instead.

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

#### Optional: report the exact Claude Code context window

Claude Code sends the active model's actual context window to its [status line command](https://code.claude.com/docs/en/statusline#context-window-fields). To share that size with Session Observer, pipe the status line input through the filter from a local checkout. In your Claude Code `settings.json`, prepend the filter to your existing `statusLine.command`. For example:

```json
{
  "statusLine": {
    "type": "command",
    "command": "node \"/absolute/path/to/session-observer/scripts/claude-statusline.js\" | sh \"$HOME/.claude/statusline.sh\""
  }
}
```

The filter passes the original input through to your existing command. It saves only the model ID and window size in `context-windows/` under the dashboard data directory, keyed by a hash of the session ID. Session Observer keeps estimating the window for sessions without a matching report.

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

The plugin starts the dashboard with the `node` on your PATH. What it records, passes through or leaves out: [server/lib/agents/opencode/FIDELITY.md](server/lib/agents/opencode/FIDELITY.md).

### pi and omp

[pi](https://github.com/earendil-works/pi) and [omp (oh-my-pi)](https://github.com/can1357/oh-my-pi) have no hook commands. They load extensions instead, so Session Observer ships one: `npx session-observer@latest install pi omp`. Or, from this repository:

~~~sh
node scripts/setup-pi.js
~~~

It installs for each of pi (`~/.pi`) and omp (`~/.omp`) that is set up on this machine, or for the ones you name (`node scripts/setup-pi.js omp`). It writes a one-line `extensions/session-observer.js` that loads `server/lib/agents/pi/capture/extension.js` from this clone. Run it again if you move this repository. Restart pi or omp, or run `/reload`, to load it. To remove it, run:

~~~sh
node scripts/setup-pi.js --remove
~~~

To log somewhere other than `~/.claude/session-observer`, add `--data-dir <folder>` (for example when a sandbox hides `~/.claude`, or for scheduled runs that don't get your shell's variables), and start the dashboard server with the same folder in `OBSERVER_DATA_DIR`. pi's folder follows `PI_CODING_AGENT_DIR`. For an omp profile, the script uses `OMP_PROFILE`; set `OMP_AGENT_DIR` to choose another folder. The dashboard server runs on Node, so omp (which runs on Bun) needs `node` on your PATH to start it. What it records, passes through or leaves out: [server/lib/agents/pi/FIDELITY.md](server/lib/agents/pi/FIDELITY.md).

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
- **Remove one session's Observer data.** Use its × button on Mission Control or in the session list to delete its JSONL file. If the agent is still running, later events can create a new entry. Its original transcript, rollout, OpenCode session or pi / omp session file is not deleted.
- **The sessions are not merged.** Claude Code, Codex, OpenCode, pi and omp sessions share a dashboard, but each keeps its own transcript and session identity.
- **Agents started by agents are linked.** When Claude Code runs `codex exec`, or Codex runs `claude -p`, the new session nests under the one that started it on Mission Control, Overview says "started by", and the call that started it links to it. The hook reads the parent from the environment: `CLAUDE_CODE_SESSION_ID`, or `CODEX_SESSION_ID` with `CODEX_TOOL_CALL_ID`. OpenCode, pi and omp set `OBSERVER_PARENT_AGENT` and `OBSERVER_PARENT_SESSION` for what they run. Claude Code started by Claude Code is not linked: Claude Code replaces that variable with its own id.
- **Codex hooks need trust.** Trust them once in Codex with /hooks. The CLI script preserves your other hooks, but its paths point to this clone.
- **Context sizes are estimates.** Transcript formats and token counts differ by agent. Codex's rollout format is undocumented and may change; encrypted reasoning text cannot be recovered by the dashboard.

## Privacy and stored data

Session Observer writes hook events to `~/.claude/session-observer/sessions/<day>/<session-hash>.jsonl`. At each start, the server moves the former combined `events.jsonl` into these folders. Older installed hooks keep appending to that file until their plugin is updated; what they write shows up after the next start. `deleted-sessions.jsonl` keeps the ids and times of deleted sessions, so that import skips them. Session logs can contain prompts, commands and tool output. The server binds to `127.0.0.1` by default and reads Claude transcripts, Codex rollouts, OpenCode's `opencode.db` (read-only) or pi / omp session files locally when needed. Treat them as sensitive.

To clear Observer's event history, stop the server and delete the `sessions` directory, `events.jsonl` and `deleted-sessions.jsonl` from the configured data directory. To drop only old history, use **⚙ Settings → Storage…** to delete the days before a date, or set `OBSERVER_KEEP_DAYS` to keep only the last days. Pinned sessions are kept in both cases. This does not delete the original Claude or Codex transcripts, OpenCode's own sessions, or pi / omp session files.

## Troubleshooting

- **No sessions appear:** start a new Claude Code, Codex, OpenCode, pi or omp session after installing. For Codex, open `/hooks` and trust Session Observer; for Codex CLI, rerun `node scripts/setup-codex.js` if you moved the repository. For OpenCode, restart it after setup, and rerun `node scripts/setup-opencode.js` if you moved the repository. For pi or omp, check that `extensions/session-observer.js` is in its folder (`~/.pi/agent` or `~/.omp/agent`) and that it reported no extension error at start, and rerun `node scripts/setup-pi.js` if you moved the repository.
- **The dashboard does not open:** start it with `node server/server.js`. If port 4777 is already in use, start it on another port:

  ~~~powershell
  $env:OBSERVER_PORT=4778; node server/server.js
  ~~~

  In Command Prompt, use `set OBSERVER_PORT=4778&& node server/server.js`.
- **Events appear, but transcript details are missing:** transcript and context views read the source app's local transcript or rollout. Confirm the file is available to the same user running the dashboard.

## Uninstall

- **Claude Code:** open `/plugin` and uninstall Session Observer from the installed plugins.
- **Codex desktop:** remove Session Observer from the app's plugin manager.
- **Codex CLI:** from the repository, run `node scripts/setup-codex.js --remove` before deleting or moving the clone. This removes only Session Observer hooks and keeps your other hooks.
- **pi and omp:** from the repository, run `node scripts/setup-pi.js --remove`. It removes only the file it wrote.

To remove saved Observer events as well, stop the server and delete the event files described above.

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

### Export a session for an agent to analyse

`GET /api/export?session=<session id>` returns the session as compact JSON: its summary, tokens and cost, and a timeline of its prompts, model steps, tool calls with their results, and compactions. Ask an agent to fetch it and analyse the session. For a long session, `&turns=3-5` takes some of its turns, `&compaction=1` the turns before and after its first compaction, and `&output=none` leaves the tool output out. The dashboard's **Analyze** view has the prompts ready for the selected session, with Copy: the whole session, the turns around a compaction, or one turn. Each asks the agent for checks, pointers, rules, skills, hooks and settings ready to apply, ranked by what they would save, and for what to put where: the always-loaded instruction file stays short. The agent sends its report back as an HTML page: Mission Control lists the newest reports, the Analyze view opens one as it comes, and its links open the turns and tool calls it cites. A preference profile, picked above the prompts and kept in the browser, tells the agent who you are, what matters most to you, and the report's language, length and layout ([docs/export.md#preferences](docs/export.md#preferences)). The same prompts are in [docs/export.md#analyze](docs/export.md#analyze). Any recorded session exports, also one older than the loaded days or longer than `OBSERVER_MAX_EVENTS`: it is read from its log files. The format: [docs/export.md](docs/export.md).

### Compare sessions

Put up to three sessions side by side: the same task run again, or done by another agent. The first one, **A**, is the baseline; every other number shows its change from A. Click the compare button beside a session (on hover), or open **Compare** and add sessions from its menu. Compare shows each session's setup, numbers, tools, files, answers and every step, and hides secrets as •••.

### Usage over time

**Usage** shows what your sessions cost and used, day by day in your time zone: over the last 7, 14, 30 or 90 days, as cost (estimated at API prices, see [Cost estimates](#cost-estimates)) or as tokens. A stacked bar per day splits each day by agent, model or project, and lists below give the same numbers by agent, by model and by project, with the sessions that cost the most (click one to open it). It follows the agent filter and the search. Only loaded sessions count: when the period starts before the oldest loaded day, the view says so and offers **Load sessions before …**. The same numbers come from `GET /api/usage?from=<YYYY-MM-DD>&to=<YYYY-MM-DD>&tz=<time zone>`: each session's cost and tokens per day and model, and its prompts.

### Storage

**⚙ Settings → Storage…** shows what Session Observer keeps on disk and where each agent keeps its own sessions. It lists the size of the session logs by agent and by month, the reports, and the other files in the data folder (such as `events.sqlite` or a backup that an older version left). It also shows the folder of each agent's sessions, as the loaded sessions name them: Claude Code transcripts, Codex rollouts, OpenCode's database, pi and omp session files. Session Observer only reads those files, and never changes or deletes them. Pick a day to delete the session logs before it, with their reports. Pinned sessions are kept. **Clear log** is there too. To delete old days on their own, set `OBSERVER_KEEP_DAYS` (see [Config](#config)). The same numbers come from `GET /api/storage`. `POST /api/storage/delete-before?day=<YYYY-MM-DD>` deletes the days, as UTC day folders.

### Desktop notifications

Choose **Notify** under **⚙ Settings** in the header to get a desktop notification when a session needs you (a permission, a question, an MCP server asking), and optionally when a turn finishes. The browser asks for permission the first time. Notifications appear only while the dashboard window is not focused. Click one to open that session.

### Keyboard shortcuts

Press **?** (or the **?** button in the header) for the list.

- **Turns:** **j** / **k** (or **]** / **[**) step through them, **g** / **Shift+G** go to the first / last, **Esc** closes the turn.
- **Sessions:** **Shift+J** / **Shift+K** step through them, **0** goes to All activity, **u** to the next session that needs you, **`*`** pins or unpins the selected session, **c** adds it to Compare or takes it out.
- **Views and panels:** **1**–**8** switch between Mission Control, Usage, Compare, Overview, Route, Chat, Context and Analyze (also in the header, beside the name); **s** hides or shows the sessions list, **d** Details, **w** widens Details over the view; **f** puts Compare in full width.
- **Other:** **/** goes to the search, **p** freezes the live updates.

The same dialog has a tab with common Claude Code keys, linked to its docs.

### Dashboard languages

The dashboard follows your browser language. Choose another under **⚙ Settings** in the header; the selection is saved.

| Code | Language |
|---|---|
| en | English |
| de | Deutsch |
| es | Español |
| fr | Français |
| it | Italiano |
| ja | 日本語 (Japanese) |
| ko | 한국어 (Korean) |
| pl | Polski |
| pt | Português |
| zh | 简体中文 (Chinese, Simplified) |

Want another language? [Open an issue to request one](https://github.com/radekwojpl2/session-observer/issues/new).

## Config

| Variable | Default | Purpose |
|---|---:|---|
| OBSERVER_PORT | 4777 | Dashboard port |
| OBSERVER_DATA_DIR | ~/.claude/session-observer | Event log directory |
| OBSERVER_AUTOSTART | 1 | Set to 0 to disable automatic start |
| OBSERVER_HOST | 127.0.0.1 | Bind address |
| OBSERVER_MAX_EVENTS | 5000 | Events kept in memory per session (the log keeps them all, and `/api/export` reads it) |
| OBSERVER_LOAD_DAYS | 7 | Days of session folders read at start, today included; 0 reads every day |
| OBSERVER_KEEP_DAYS | 0 | Days of session folders kept, today included. Older days, with their reports, are deleted at start and once a day. Pinned sessions are kept. 0 keeps every day |
| OBSERVER_CONTEXT_FIELD | 100000 | Maximum characters shown per context field |
| OBSERVER_CODEX_CONTEXT_WINDOW | 272000 | Fallback Codex context window, in tokens |

### Cost estimates

Overview and Compare show what a session cost at the model maker's API prices. Each model step is priced from its tokens: input, output, cache reads, and cache writes. Claude's 1-hour cache writes cost more than 5-minute ones and are priced separately. Prompts above a model's long-context threshold use the higher price. OpenCode reports what each step cost, and that figure is used as it is.

It is an estimate. On a subscription such as Claude Max or ChatGPT Plus you don't pay per token, but the estimate still compares runs fairly. A model with no known price shows **–**. A total that leaves out such steps is marked **\***.

The built-in prices come from the [Anthropic](https://platform.claude.com/docs/en/about-claude/pricing) and [OpenAI](https://developers.openai.com/api/docs/pricing) pricing pages (November 2026), in `server/lib/features/cost/prices.js`. To add a model or correct a price, create `prices.json` in the data directory (`~/.claude/session-observer/` by default) and restart the server. Prices are USD per million tokens. `input` and `output` are required. A missing cache price falls back to the input price.

~~~json
{
  "deepseek-v4.1-flash": { "input": 0.3, "output": 1.2, "cache_read": 0.03 },
  "claude-opus-5-5": { "input": 4, "output": 20, "cache_read": 0.2, "cache_write": 5, "cache_write_1h": 8 }
}
~~~

## Development

~~~sh
node test/check.js
node --test test/*/*.test.js
~~~

To contribute, read [CONTRIBUTING.md](CONTRIBUTING.md): changes come from forks, and each pull request links an issue and includes annotated proofs.

## License

[MIT](LICENSE)
