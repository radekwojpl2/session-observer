# Features

The numbers in each table are the numbers in its screenshot. How to use each view: [guide.md](guide.md#use). What to use them for: [use-cases.md](use-cases.md).

| View | Shows | Scope |
| --- | --- | --- |
| [Home](#home) | What needs you, live agent windows, reports | All sessions |
| [Usage](#usage) | Cost and tokens for each day, by agent, model and project | All sessions |
| [Compare](#compare) | Up to 3 sessions side by side | Sessions you pick |
| [Overview](#overview) | Totals, turns, context, activity, files | One session or all |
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

## Overview

![Overview](overview.jpg)

| # | Feature | Does |
| --- | --- | --- |
| 1 | Totals | Turns, tool calls, model steps, subagents, problems, duration, context, tokens, estimated cost. |
| 2 | Turns | One bar for each turn. The height is the duration. ✕ marks a turn with problems. Click a bar to open the turn. |
| 3 | Context | Context use over time, with the window size and the compaction limit. |
| 4 | Activity by group | Model, shell, files, you, browser, context, git and more. Click a group to filter. |
| 5 | Files | The files that the agent read and changed most. |
| 6 | Details panel | The open turn: prompt, reply, and each event. |

A session that made commits or worked on pull requests also has a **Git** card: each commit that its `git commit` calls made
(short sha, subject, branch, time) and each PR that `gh pr create`, `gh pr view` or `gh pr merge` printed. Click a
row to open the turn that made it; click a PR number to open the PR. The server finds the commits in the repository's
reflogs (`git reflog`), so `git commit -q` works too. It only reads the repository.

## Route

![Route](route.jpg)

| # | Feature | Does |
| --- | --- | --- |
| 1 | Prompt | Your prompt starts the turn. |
| 2 | Parallel subagents | Each subagent gets a branch of the line. |
| 3 | Subagent tool calls | The tool calls of each subagent are on its own branch. |
| 4 | Turn steps | Go to the previous or next turn, or back to the latest. |
| 5 | Stop details | Click a stop to see its input and output. |

## Chat

![Chat](chat.jpg)

| # | Feature | Does |
| --- | --- | --- |
| 1 | Prompt | Your message. |
| 2 | Reply | The agent's reply. |
| 3 | Tool calls | One chip for each call. Click a chip for its input and output. |
| 4 | Thinking | The thinking text, if the agent records it. |
| 5 | Subagents | The subagents that the turn started. |
| 6 | Events | Each event of the turn. |

## Changes

| Feature | Does |
| --- | --- |
| Not committed | The session's changes that are not in a commit, new files included. A file that another session changed last shows there. Each other git worktree that the session worked in has its own group. |
| Commits | The commits of the session, newest first. Open one to see its files, each with its added and removed lines. |
| Git graph | Shows how the commits are connected: each branch has a colour, and a line goes from a commit to its parent. **Git graph** collapses the list to the left, and expands it again. |
| Diff | The diff of the file you click, with line numbers and code colours. |
| Turn | The turn that changed the file. Click it to open the turn in Route. |
| Secrets | A file that can hold secrets shows its name, but not its content. |

How it works, with diagrams: [changes.md](changes.md).

## Context

![Context](context.jpg)

| # | Feature | Does |
| --- | --- | --- |
| 1 | Context window | One cell for each part of the window. The colour is the category. |
| 2 | Tokens by category | System prompt, tools, MCP, memory, skills, messages, free space. Click a category to see it. |
| 3 | What fills it | System prompt, tool definitions, instructions, skills, subagent types. |
| 4 | Range | The whole session, or only since the last compaction. |
| 5 | Context now | The current size and the change from the last step. |

## Compare

![Compare](compare.jpg)

| # | Feature | Does |
| --- | --- | --- |
| 1 | Sessions | Up to 3 sessions, from any agent. |
| 2 | Baseline | Session A. The other sessions are compared with it. |
| 3 | Tabs | Summary, answers and steps. |
| 4 | Amber edge | A setting that is not the same as in A. |
| 5 | Change from A | Green is better. Red is worse. |

## Usage

![Usage](usage.jpg)

| # | Feature | Does |
| --- | --- | --- |
| 1 | Controls | Period: 7, 14, 30 or 90 days. Group by agent, model or project. Measure cost or tokens. |
| 2 | Totals | Estimated cost, cost per active day, tokens, model steps, prompts, sessions, busiest day. |
| 3 | Cost per day | One stacked bar for each day, one colour for each agent. Hover a day to see its numbers. |
| 4 | By agent | The cost of each agent and its share. |
| 5 | By model | The cost of each model and its share. |
| 6 | By project | The cost of each project and its share. |

Below the lists: the sessions that cost the most. Click one to open its Overview.

Cost is an estimate at API prices. Rules and your own prices: [guide.md](guide.md#cost-estimates).

## Analyze

Gives one session to an agent you choose. The agent reads the session as JSON ([export.md](export.md)) and sends a report back. The report shows in Analyze and on Home.

## Other features

| Feature | Does | More |
| --- | --- | --- |
| Focus | Brings the window of an agent to the front. | [Windows, macOS, Linux](architecture/platforms.md) |
| Pin | Keeps a session when old days are deleted. | [guide.md](guide.md#storage) |
| Freeze | Stops live updates. New events wait. | — |
| Filters | Range, order, search, agent, project, tool group, problems only. | — |
| Desktop notifications | Tells you when a session needs you. Optional: when a turn ends. | [README.md](../README.md#desktop-notifications) |
| Keyboard shortcuts | Keys 1–8 open the views. `?` shows all keys. | [README.md](../README.md#keyboard-shortcuts) |
| Languages | 10 languages. | [README.md](../README.md#languages) |
| Storage | Deletes the days before a date. | [guide.md](guide.md#storage) |
| Summaries from a model | Optional. A local or cloud model says what each session does: what the agent does now while a turn runs, what it got done (or why it stopped) once the turn ends, and a short name for each turn on the Route and the Overview. | [guide.md](guide.md#summaries-from-a-model) |
| Explain with a model | Optional, with the model on. **✦ Explain** on an error (a failed tool call in Details, or the error a turn ended with) asks the model what went wrong, why and what fixes it. Nothing goes to the model until you click. | [guide.md](guide.md#explain-with-a-model) |
| Topics from a model | Optional, with the model on. Each session gets 1 or 2 of 10 built-in tags (feature, bug fix, refactor, tests, review, planning, docs, ci & deploy, maintenance, research). Usage → Topic shows a radar of what you work on against the period before. You can change a session's tags on its Overview. | [guide.md](guide.md#topics-from-a-model) |
| Export | One session as JSON for an agent. | [export.md](export.md) |
| Dev channel | Shows **dev** and a link when a newer dev build is out. | [onboarding.md](onboarding.md#publish-a-dev-build) |
