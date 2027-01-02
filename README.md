<p align="center"><img src="docs/brand/cover.png" alt="Session Observer" width="860"></p>

# Session Observer

**One local dashboard for Claude Code, Codex, OpenCode, pi, omp and GitHub Copilot CLI.** Follow prompts, tool calls, model steps, subagents, context use and failures as they happen.

[![Tests](https://img.shields.io/github/actions/workflow/status/radekwojpl2/session-observer/ci.yml?branch=main&label=Tests&logo=github)](https://github.com/radekwojpl2/session-observer/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/radekwojpl2/session-observer?label=release)](https://github.com/radekwojpl2/session-observer/releases)
[![npm](https://img.shields.io/npm/v/session-observer?label=npm&logo=npm)](https://www.npmjs.com/package/session-observer)
[![License: MIT](https://img.shields.io/github/license/radekwojpl2/session-observer?label=license&color=brightgreen)](LICENSE)
[![Dependencies: zero](https://img.shields.io/badge/dependencies-zero-brightgreen)](#contribute)
[![Stars](https://img.shields.io/github/stars/radekwojpl2/session-observer?style=flat&label=stars&color=blue)](https://github.com/radekwojpl2/session-observer/stargazers)
[![Last commit](https://img.shields.io/github/last-commit/radekwojpl2/session-observer?label=last%20commit&color=brightgreen)](https://github.com/radekwojpl2/session-observer/commits/main)

## Contents

1. [Prerequisites](#prerequisites)
2. [Install](#install)
3. [Screenshots and features](#screenshots-and-features)
4. [Uninstall](#uninstall)
5. [Languages](#languages)
6. [Desktop notifications](#desktop-notifications)
7. [Keyboard shortcuts](#keyboard-shortcuts)
8. [Split view](#split-view)
9. [Config](#config)
10. [Cost estimates](#cost-estimates)
11. [Privacy and stored data](#privacy-and-stored-data)
12. [Documentation (wiki)](#documentation-wiki)
13. [Roadmap](#roadmap)
14. [Contribute](#contribute)

## Prerequisites

- [Node.js](https://nodejs.org) 18 or newer
- One or more of: [Claude Code](https://code.claude.com), [Codex](https://developers.openai.com/codex), [OpenCode](https://opencode.ai), [pi](https://github.com/earendil-works/pi), [omp](https://github.com/can1357/oh-my-pi), [GitHub Copilot CLI](https://docs.github.com/en/copilot/how-tos/copilot-cli)
- Windows, macOS or Linux (live windows and Focus: Windows and macOS)

## Install

~~~sh
npx session-observer@latest install                  # every agent on this machine
npx session-observer@latest install codex opencode   # only these
~~~

Dev builds (`main` and pull requests not released yet):

~~~sh
npx session-observer@latest install --dev      # the dev builds
npx session-observer@latest install --stable   # back to the releases
~~~

Then:

1. Restart your agents.
2. Codex only: run `/hooks` and trust Session Observer.
3. Open [http://localhost:4777](http://localhost:4777).

### GitHub Copilot CLI

~~~sh
npx session-observer@latest install copilot
~~~

This writes `~/.copilot/hooks/session-observer.json` (or in `$COPILOT_HOME/hooks`). Your other hooks stay. Restart Copilot CLI afterwards. Copilot in VS Code is not supported. More: [docs/guide.md](docs/guide.md#github-copilot-cli).

### Update

Update (stays on the channel you installed):

~~~sh
npx session-observer@latest update
~~~

## Screenshots and features

Real sessions, with numbered labels. What each number is: [docs/features.md](docs/features.md).

**Home**

![Home](docs/home.jpg)

**Usage**

![Usage](docs/usage.jpg)

**Compare**

![Compare](docs/compare.jpg)

**Overview**

![Overview](docs/overview.jpg)

**Route**

![Route](docs/route.jpg)

**Chat**

![Chat](docs/chat.jpg)

**Changes**

![Changes](docs/changes.jpg)

**Context**

![Context](docs/context.jpg)

**Analyze**

![Analyze](docs/analyze.jpg)

- **Home**: what needs you, live windows of running agents, reports from agents, every session by project
- **Focus**: bring an agent's window to the front
- **Overview**: totals, cost, turns, context use, and the commits and PRs of a session
- **Route**: a turn through its tool calls and parallel subagents
- **Chat**: prompts, thinking, tool calls and replies
- **Changes**: the commits and the uncommitted files of a session, as diffs, each file with its turn
- **Context**: what fills the context window
- **Compare**: up to three sessions side by side
- **Usage**: cost and tokens per day, by agent, model, project or topic
- **Analyze**: an agent reviews a session and sends back a report
- **Model** (optional, off by default): a local or cloud model sums up each session, tags the kind of work, and explains an error you click
- Pinned sessions, [desktop notifications](#desktop-notifications), [keyboard shortcuts](#keyboard-shortcuts), [linked tabs in a split view](#split-view)
- Local: data stays in `~/.claude/session-observer`, with the exceptions in [Privacy](#privacy-and-stored-data)

## Uninstall

| Agent | Command |
|---|---|
| Claude Code | `/plugin`, then uninstall Session Observer |
| Codex desktop | Remove Session Observer in the app's plugin manager |
| Codex CLI | `node $HOME/.claude/session-observer/app/<version>/scripts/setup-codex.js --remove` |
| OpenCode | `node $HOME/.claude/session-observer/app/<version>/scripts/setup-opencode.js --remove` |
| pi and omp | `node $HOME/.claude/session-observer/app/<version>/scripts/setup-pi.js --remove` |
| GitHub Copilot CLI | `node $HOME/.claude/session-observer/app/<version>/scripts/setup-copilot.js --remove` |

`<version>` is the folder in `~/.claude/session-observer/app/`.

To delete the recorded sessions too, stop the dashboard and delete `~/.claude/session-observer`.

## Languages

English, Deutsch, Español, Français, Italiano, 日本語, 한국어, Polski, Português, 简体中文.

The dashboard follows your browser language. To choose another, open **⚙ Settings**.

Want another language? [Request it in an issue](https://github.com/radekwojpl2/session-observer/issues/new?template=feature.yml&title=Language%3A+).

## Desktop notifications

Open **⚙ Settings → Notify** to get a notification when a session needs you (a permission, a question, an MCP server asking) and, if you want, when a turn finishes. They show only while the dashboard window is not focused. Click one to open its session.

## Keyboard shortcuts

Press **?** for the full list.

| Keys | Action |
|---|---|
| **j** / **k** | Next / previous turn |
| **Shift+J** / **Shift+K** | Next / previous session |
| **u** | Next session that needs you |
| **Shift+U** | Bring the longest-waiting window to the front |
| **1**–**9** | Home, Usage, Compare, Overview, Route, Chat, Changes, Context, Analyze |
| **m** | Limits |
| **\*** | Pin or unpin the session |
| **c** | Add the session to Compare, or take it out |
| **/** | Search |
| **p** | Freeze live updates |
| **Esc** | Close the turn |

## Split view

Put two dashboard tabs side by side in the browser's split view, then click **Linked** in the header of both. The button
says **Linked · 2 tabs** when the tabs find each other.

- A turn picked in one tab is picked in the other, when both show the same session.
- A session picked in one tab opens in the other, in the view that tab shows. A tab on Home or Usage stays where it is,
  and outlines the session that the tab beside it shows.
- Linked connects only the two tabs of one split view: not a tab in another window, and not a tab behind another tab.
- A narrow tab uses a compact layout: Details at the right, and Freeze, the shortcuts and the GitHub link in **⚙ Settings**.

To open a split view:

- **Chrome** (145 or later): right-click a tab and add it to a split view, or use the split view button in the toolbar.
- **Microsoft Edge**: split screen is not on by default. Turn on the **Split screen** button in **Settings → Appearance**
  (the toolbar buttons), then click it in the toolbar.

Both tabs need the same address (`localhost` and `127.0.0.1` are two different sites to the browser).

## Config

Environment variables of the dashboard server:

| Variable | Default | Purpose |
|---|---:|---|
| OBSERVER_PORT | 4777 | Dashboard port |
| OBSERVER_DATA_DIR | ~/.claude/session-observer | Event log directory |
| OBSERVER_AUTOSTART | 1 | Set to 0 to disable automatic start |
| OBSERVER_HOST | 127.0.0.1 | Bind address |
| OBSERVER_MAX_EVENTS | 5000 | Events kept in memory per session (the log keeps them all) |
| OBSERVER_LOAD_DAYS | 7 | Days read at start, today included; 0 reads every day |
| OBSERVER_KEEP_DAYS | 0 | Days kept; older days are deleted, pinned sessions are kept; 0 keeps every day |
| OBSERVER_SUMMARY_REFRESH_MS | 15000 | With Settings → Model on: least time between two summaries of what a session does while its turn runs; 0 makes them only when a turn ends |
| OBSERVER_CONTEXT_FIELD | 100000 | Maximum characters shown per context field |
| OBSERVER_CODEX_CONTEXT_WINDOW | 272000 | Fallback Codex context window, in tokens |

## Cost estimates

Overview, Compare and Usage price each model step from its tokens at the model maker's API prices. On a subscription you don't pay per token, but the estimate still compares runs fairly. A model with no known price shows **–**.

To add a model or change a price, create `~/.claude/session-observer/prices.json` (USD per million tokens) and restart the dashboard:

~~~json
{ "deepseek-v4.1-flash": { "input": 0.3, "output": 1.2, "cache_read": 0.03 } }
~~~

More: [Cost estimates](docs/guide.md#cost-estimates).

## Privacy and stored data

- Sessions are stored in `~/.claude/session-observer/sessions/`. They can hold prompts, commands and tool output: treat them as sensitive.
- The dashboard listens on `127.0.0.1` only. Nothing is sent anywhere, with four exceptions: **Analyze** gives the session to the agent you choose, on the dev channel the server asks GitHub for a newer dev build once an hour, and **⚙ Settings → Model…** (off by default) sends the last turns of a session, with secrets hidden, to the model you pick, to sum it up and tag the kind of work it is, and an error you click **✦ Explain** on, with its step and prompt. **Read now** in Limits (off by default, turned on for each agent in **⚙ Settings → Limits…**) asks an agent for its limits when you click it: it starts `codex app-server` or `omp usage`, or sends your OpenCode Go key to `opencode.ai`.
- To delete old sessions: **⚙ Settings → Storage…**, or set `OBSERVER_KEEP_DAYS`. Pinned sessions are kept. Your agents' own transcripts are not touched.

More: [Privacy and stored data](docs/guide.md#privacy-and-stored-data).

## Documentation (wiki)

The full documentation is in the [wiki](https://github.com/radekwojpl2/session-observer/wiki).

| Page | For |
| --- | --- |
| [Features](https://github.com/radekwojpl2/session-observer/wiki/Features) | Each view, with its numbered parts |
| [Use cases](https://github.com/radekwojpl2/session-observer/wiki/Use-cases) | Learn, watch long tasks, find improvements, compare models, monitor cost, work with many agents |
| [Guide](https://github.com/radekwojpl2/session-observer/wiki/Guide) | Install by hand, each agent, troubleshooting, cost estimates |
| [Onboarding](https://github.com/radekwojpl2/session-observer/wiki/Onboarding) | Your first day on the code, dev builds |
| [Architecture](https://github.com/radekwojpl2/session-observer/wiki/Architecture) | Goals, building blocks, runtime, decisions (arc42) |
| [Dashboard](https://github.com/radekwojpl2/session-observer/wiki/Dashboard-architecture) | Server layers, page scripts, render loop |
| [Windows, macOS, Linux](https://github.com/radekwojpl2/session-observer/wiki/Windows-macOS-and-Linux) | What works where, and how |
| [CI/CD](https://github.com/radekwojpl2/session-observer/wiki/CI-CD) | Checks, releases, dev builds, wiki |
| [Add an agent](https://github.com/radekwojpl2/session-observer/wiki/Adding-an-agent) | A new coding agent |
| [Glossary](https://github.com/radekwojpl2/session-observer/wiki/Glossary) | Terms: turn, model step, compaction, scope, … |

The wiki is made from [`docs/`](docs/) on each push to `main`. To change a page, edit its file in `docs/` and open a pull request. Edits made in the wiki are lost.

## Roadmap

The [roadmap](https://github.com/users/radekwojpl2/projects/6) shows the planned work and its order.

The Start and Target dates are predictions, not promises. They change when priorities or the size of the work change.

## Contribute

Read [CONTRIBUTING.md](CONTRIBUTING.md): open an issue first, then send a pull request from a fork. How it works: [docs/guide.md](docs/guide.md).

New here? Start with an issue labelled [good first issue](https://github.com/radekwojpl2/session-observer/issues?q=is%3Aopen+label%3A%22good+first+issue%22).

~~~sh
node test/check.js
node --test test/*/*.test.js
~~~

### Thanks

Thank you to everyone who has made Session Observer better:

<!-- CONTRIBUTORS:START - made by scripts/contributors.js, do not edit -->
<table>
  <tr>
    <td align="center"><a href="https://github.com/adrianstanek"><img src="https://avatars.githubusercontent.com/u/10141063?v=4&amp;s=160" width="80" alt=""><br><sub><b>Adrian Stanek</b></sub></a></td>
    <td align="center"><a href="https://github.com/trihatmojo"><img src="https://avatars.githubusercontent.com/u/249911612?v=4&amp;s=160" width="80" alt=""><br><sub><b>trihatmojo</b></sub></a></td>
  </tr>
</table>
<!-- CONTRIBUTORS:END -->

[MIT](LICENSE)
