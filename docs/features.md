# Features

The numbers in each table are the numbers in its screenshot. How to use each view: [guide.md](guide.md#use). What to use them for: [use-cases.md](use-cases.md).

| View | Shows | Scope |
| --- | --- | --- |
| [Home](#home) | What needs you, running agents, reports, when each session ran | All sessions |
| [Usage](#usage) | Cost and tokens for each day, by agent, model and project | All sessions |
| [Limits](#limits) | How much of its usage limits each agent used, and when they reset | All agents |
| [Compare](#compare) | Up to 3 sessions side by side | Sessions you pick |
| [Left behind](#left-behind) | Programs, worktrees, packages and folders that agents left on this machine | All sessions |
| [Overview](#overview) | Totals, turns, context, activity, git, files | One session or all |
| [Route](#route) | A turn as a line of stops | One session or all |
| [Chat](#chat) | The conversation | One session or all |
| [Changes](#changes) | What the agent changed: commits, uncommitted files, diffs | One session |
| [Context](#context) | What fills the context window | One session |
| [Analyze](#analyze) | An agent reviews the session | One session |

## Home

![Home](home.jpg)

| # | Feature | Does |
| --- | --- | --- |
| 1 | What needs you | Lists sessions that wait for you: a permission, a question, or an MCP server that asks for input. |
| 2 | Running | Shows a live picture of each running agent window, by project. Click it to bring the window to the front (Windows and macOS). Click a project to collapse it. Each tile also shows how full the context is (a badge: green, amber from 50%, red from 80%), the turns, the last event and the failed tool calls. |
| 3 | Picture, Text or Summary | Shows the window picture, or the text in its terminal. With a model on, Summary shows a card: the task, the steps and the result. |
| 4 | Reports from agents | Lists the reports that agents sent back from Analyze. |
| 5 | Sessions | Shows when the sessions of all agents ran, by project. Click a project to collapse it. |
| 6 | Sidebar | Search, range, order and **Filters** (agent, project, tool group, problems only), then the sessions by project. Click a session to open it. |

## Overview

![Overview](overview.jpg)

| # | Feature | Does |
| --- | --- | --- |
| 1 | Totals | Turns, tool calls, model steps, subagents, problems, duration, context, tokens, estimated cost. |
| 2 | Turns | One bar for each turn. The height is the duration. ✕ marks a turn with problems. Click a bar to open the turn. |
| 3 | Context | Context use over time, with the window size and the compaction limit. |
| 4 | Activity by group | Model, shell, files, you, browser, context, git and more. Click a group to filter. |
| 5 | Git | The commits and pull requests of the session (see below). Only a session that made commits or worked on pull requests has it. |
| 6 | Details panel | The open turn: prompt, reply, and each event. |

Below the Git card: **Files** (the files that the agent read and changed most), **Commands** (the programs it ran most)
and **Subagents**.

The **Git** card lists each commit that the session's `git commit` calls made (short sha, subject, branch, time) and
each PR that `gh pr create`, `gh pr view` or `gh pr merge` printed. Click a row to open the turn that made it; click a
PR number to open the PR. The server finds the commits in the repository's reflogs (`git reflog`), so `git commit -q`
works too. It only reads the repository.

The **Processes** card shows the agent and each program it started that runs now: npm, a dev server, a test run, an MCP
server. It has the process id, CPU (% of one core), memory and start of each. After the agent stops, it shows the programs
that are left running. It works on Windows, macOS and Linux, and reads the processes only while the card is open, and for the
badge: once after an agent stops, and every 10 minutes while the badge shows. A session that left programs running has a ⚠
badge with their number in the sessions list and on Home. A shell
around a program is listed but not counted. It does not show Docker containers, nor the main dashboard's own server (port
4777), which is meant to stay; a dev dashboard on another port is shown. It stops nothing.

The **Left behind** card shows what a session left on disk. A session that left nothing has no card. It shows:

- The scratchpad folder of a Claude Code session: its path, the number of files, their size, the last change and the 5
  largest entries. It does not follow links, and stops counting at 100,000 files.
- Git worktrees that the session made with `git worktree add`, has in its scratchpad, or worked in last. Changed files, and
  commits that are not pushed, are in a warning colour: they are in no other place.
- Files that the session wrote with its file tool and that git shows as untracked. Files that a shell command made are not
  found.

- Global packages that the session installed and that are still installed, with the command to uninstall each. **Copy** copies
  it; **Keep** hides the package. The confidence compares the time of the installation with the command: **High**, less than 30
  minutes after it; **Medium**, less than 24 hours. A package installed later, or before, is probably yours: only Storage
  shows it, with **Show all**. npm, bun, pip, pipx, uv, cargo, dotnet, winget, scoop and brew are read.

The server reads them when you open the Overview, and about once a minute while it is open. The [Left behind](#left-behind) page has what
all sessions left.

## Limits

How much of its usage limits each agent used, as the agent last reported it. Open it in the sidebar, or press **m**. The page asks no agent and no provider, except with **Read now**.

| Part | Shows |
| --- | --- |
| Card | One for each agent on this machine, with its limits by provider |
| Bar | The used part of one limit: amber from 75%, red from 90%. The number is beside it |
| Reset | How long until the limit resets. The time is on hover |
| Age | When the agent reported the value, and where it is from |
| **Reached** | The agent said that the limit stopped it |
| **Not current** | The window was reset. A new value comes when the agent works again |
| **n/a** | The value is not known. The card gives the reason |
| **Read now** | Asks Codex, omp or OpenCode Go for the limits now. It is off until you turn it on in **⚙ Settings → Limits…** |

Home shows a line when a limit is at 75% or more, or reached. With **Notify** on, you get an alert at 90%, and one when a limit is reached: once for each window.

Two agents can use the same account, so do not add their limits. For the percentages of Claude Code, run `npx session-observer@latest statusline` ([guide.md](guide.md#optional-usage-limits-and-the-exact-context-window)).

## Left behind

What agents left on this machine, the most urgent first. Open it in the sidebar, or press **b**.

| Section | Shows |
| --- | --- |
| Still running | The programs that the loaded sessions left running after their agent stopped, with CPU, memory and start. |
| Worktrees | The git worktrees that the loaded sessions left. The ones with changed files or commits not pushed are first. |
| Packages left installed | The global packages that agents installed, from every session in the log. **Copy** copies the uninstall command, **Keep** hides a package. **Show all** lists the ones you keep and the ones that are probably yours. |
| Scratchpads | The scratchpad folders of the loaded sessions, the largest first. |

The name of a session opens it; a session that is not loaded is loaded first. The page reads when you open it, and with **Check again**. It
stops no program, deletes nothing and removes no package.

## Route

![Route](route.jpg)

| # | Feature | Does |
| --- | --- | --- |
| 1 | Compaction | A compaction is a stop of its own, before the turn that comes after it. |
| 2 | Prompt | Your prompt starts the turn. |
| 3 | Parallel subagents | Each subagent gets a branch of the line. |
| 4 | Subagent tool calls | The tool calls of each subagent are on its own branch. |
| 5 | Turn steps | Go to the previous or next turn, or back to the latest. |
| 6 | Stop details | Click a stop to see its input and output. |

## Chat

![Chat](chat.jpg)

| # | Feature | Does |
| --- | --- | --- |
| 1 | Compaction | Where the context was compacted, and how (manual or automatic). |
| 2 | Prompt | Your message. |
| 3 | Tool calls | One chip for each call. Click a chip for its input and output. |
| 4 | Subagents | The subagents that the turn started. |
| 5 | Reply | The agent's reply. |
| 6 | Events | Each event of the turn. |

The thinking text shows between the replies, if the agent records it.

## Changes

![Changes](changes.jpg)

| # | Feature | Does |
| --- | --- | --- |
| 1 | Not committed | The session's changes that are not in a commit, new files included. A file that another session changed last shows there. Each other git worktree that the session worked in has its own group. |
| 2 | Commits | The commits of the session, newest first. Open one to see its files, each with its added and removed lines. |
| 3 | Git graph | Shows how the commits are connected: each branch has a colour, and a line goes from a commit to its parent. **Git graph** collapses the list to the left, and expands it again. |
| 4 | Diff | The diff of the file you click, with line numbers and code colours. An image shows before and after. |
| 5 | Turn | The turn that changed the file. Click it to open the turn in Route. |

A file that can hold secrets shows its name, but not its content.

How it works, with diagrams: [changes.md](changes.md).

## Context

![Context](context.jpg)

| # | Feature | Does |
| --- | --- | --- |
| 1 | Context now | The current size and the change from the last step. |
| 2 | Context window | One cell for each part of the window. The colour is the category. |
| 3 | Tokens by category | System prompt, tools, MCP, memory, skills, messages, free space. Click a category to see it. |
| 4 | What fills it | System prompt, tool definitions, instructions, skills, subagent types, MCP server instructions, deferred tools. |
| 5 | Turns | Each turn and the records it added to the context. |
| 6 | Range | The whole session, or only since the last compaction. Newest or oldest first. |

## Compare

![Compare](compare.jpg)

| # | Feature | Does |
| --- | --- | --- |
| 1 | Sessions | Up to 3 sessions, from any agent. |
| 2 | Baseline | Session A. The other sessions are compared with it. |
| 3 | Tabs | Summary, answers, steps and changes. |
| 4 | Amber edge | A setting that is not the same as in A. |
| 5 | Change from A | Green is better. Red is worse. When the first prompts differ, the changes are grey and no value is "best". |
| 6 | Numbers | The outcome, the working time, the cost and the times it needed you come first. The other rows are in groups: time, work, problems, context, tokens, files. |

In **Steps**, each row is a turn: its prompt, its numbers, its route, and a word when it failed, was interrupted or did not finish. "≥ … *" is a cost that leaves out steps without a price. Click a turn to see its steps. A command shows its description. Without one, it shows the command after `cd …` and the variables. When you scroll, each session's card is one line.

**Differences**, at the top of Summary, has at most 5 lines: the largest changes from A, and a run that ended in another way than A. Click a line to go to its row. The page calculates the lines, without a model. It names no winner.

In **Numbers**, the Context group also shows what fills each session's context: the tokens at the last model step, a bar with one scale for all sessions, and a row for each category of the [Context](#context) view. The total is measured and the categories are estimates, so no value is better or worse. **n/a** is a category that the transcript does not have. Click a value to open the Context view of that session; Back returns to the same place. The data is read once. When a session continues, **Refresh** reads it again.

**How it grew**, in the same group, draws the context at each model step of the main agent. All charts have the same scale of tokens. The light lines are the starts of turns, ▼ is a compaction, and ○ is the largest jump. Click the jump to open in Steps the tool call that came before it, or the turn when a prompt made it. The turns of different sessions are not put in line, because they are not the same work.

**Left behind** shows what each session left: programs that still run, the scratchpad, worktrees and untracked files. Less is better, but only when the first prompts are the same. When git cannot read a repository, the value is **n/a**, or "≥" what it did read. While the agent of a session runs, its programs show **agent open**. Click a value to open the Overview of that session, which has the paths and the programs. Compare deletes and stops nothing.

In **Changes**, the numbers come from git, so they include the files that shell commands changed: commits, files, lines, and files not committed. Files are matched by their path in the repository, so two worktrees of one repository line up. When a session worked in more than one repository, the files of the others have the name of their repository before the path. A commit that a later one replaced, such as an amended one, does not count. "≥" is a number that leaves something out, such as a commit that git no longer has; when nothing could be read, it is **n/a**. Files that all sessions changed come first. Click a file to see its diff in each session, side by side, one diff for each commit. When three diffs do not fit, a switch picks two sessions. The page reads git only while this tab is open.

A word marks each session's longest turn and its most expensive turn. When a turn has steps without a price, no other turn is marked as the most expensive. **Next failure** opens the next failed step of any session, with its error first.

## Usage

![Usage](usage.jpg)

| # | Feature | Does |
| --- | --- | --- |
| 1 | Controls | Period: 7, 14, 30 or 90 days. Group by agent, model, project or (with a model on) topic. Measure cost or tokens. |
| 2 | Totals | Estimated cost, cost per active day, tokens, model steps, prompts, sessions, busiest day. |
| 3 | Cost per day | One stacked bar for each day, one colour for each agent. Hover a day to see its numbers. |
| 4 | By agent | The cost of each agent and its share. |
| 5 | By model | The cost of each model and its share. |
| 6 | By project | The cost of each project and its share. |
| 7 | Sessions that cost the most | Click one to open its Overview. |

Cost is an estimate at API prices. Rules and your own prices: [guide.md](guide.md#cost-estimates).

## Analyze

Gives one session to an agent you choose. The agent reads the session as JSON ([export.md](export.md)) and sends a report back. The report shows in Analyze and on Home.

![Analyze](analyze.jpg)

| # | Feature | Does |
| --- | --- | --- |
| 1 | Report | The HTML page that the agent sent back: what happened, and what it costs. |
| 2 | Changes | Checks, pointers, rules, skills, hooks and settings, ready to apply, ranked by what they would save. |
| 3 | Evidence | Links to the turns and tool calls that show the need. Click one to open it. |
| 4 | Prompts, New tab, Remove | Back to the prompts (the whole session, a compaction, one turn), the report in its own tab, or delete it. |

## Other features

| Feature | Does | More |
| --- | --- | --- |
| Focus | Brings the window of an agent to the front. | [Windows, macOS, Linux](architecture/platforms.md) |
| Pin | Keeps a session when old days are deleted. | [guide.md](guide.md#storage) |
| Freeze | Stops live updates. New events wait. | — |
| Filters | Range, order, search, agent, project, tool group, problems only. | — |
| Desktop notifications | Tells you when a session needs you. Optional: when a turn ends. | [README.md](../README.md#desktop-notifications) |
| Keyboard shortcuts | Keys 1–9, `m` and `b` open the views. `?` shows all keys. | [README.md](../README.md#keyboard-shortcuts) |
| Linked tabs | Two dashboard tabs in the browser's split view, with **Linked** on in both, follow each other: a turn or a session picked in one opens in the other. Microsoft Edge: turn on split screen first. | [README.md](../README.md#split-view) |
| Views | **⚙ Settings → Views** shows or hides each view in the sidebar and toolbar, and its key. Home and Usage are always shown. | — |
| Session names | The name that the agent gives a session (Claude Code's title) shows in the lists and on each view. | — |
| What's new | After an update with new features, the version number has a dot. A click opens the release notes, and the dot goes away. | — |
| Languages | 10 languages. | [README.md](../README.md#languages) |
| Storage | Deletes the days before a date. | [guide.md](guide.md#storage) |
| Summaries from a model | Optional. A local or cloud model says what each session does: what the agent does now while a turn runs, what it got done (or why it stopped) once the turn ends, and a short name for each turn on the Route and the Overview. | [guide.md](guide.md#summaries-from-a-model) |
| Explain with a model | Optional, with the model on. **✦ Explain** on an error (a failed tool call in Details, or the error a turn ended with) asks the model what went wrong, why and what fixes it. Nothing goes to the model until you click. | [guide.md](guide.md#explain-with-a-model) |
| Topics from a model | Optional, with the model on. Each session gets 1 or 2 of 10 built-in tags (feature, bug fix, refactor, tests, review, planning, docs, ci & deploy, maintenance, research). Usage → Topic shows a radar of what you work on against the period before. You can change a session's tags on its Overview. | [guide.md](guide.md#topics-from-a-model) |
| Export | One session as JSON for an agent. | [export.md](export.md) |
| Dev channel | Shows **dev** and a link when a newer dev build is out. | [onboarding.md](onboarding.md#publish-a-dev-build) |
