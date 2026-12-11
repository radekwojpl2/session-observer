# Architecture

This folder follows the [arc42](https://arc42.org) template. It has only the sections that this project needs.

| arc42 section | Where |
| --- | --- |
| 1. Goals | [Goals](#1-goals) |
| 2. Constraints | [Constraints](#2-constraints) |
| 3. Context and scope | [Context](#3-context-and-scope) |
| 5. Building blocks | [Building blocks](#5-building-blocks) |
| 6. Runtime view | [Runtime](#6-runtime-view), [dashboard.md](dashboard.md#runtime) |
| 7. Deployment view | [Deployment](#7-deployment-view) |
| 8. Cross-cutting concepts | [platforms.md](platforms.md), [dashboard.md](dashboard.md) |
| 9. Decisions | [Decisions](#9-decisions) |
| CI/CD | [ci-cd.md](ci-cd.md) |
| 12. Glossary | [../glossary.md](../glossary.md) |
| Agents (extension point) | [../adding-an-agent.md](../adding-an-agent.md) |
| Event contract | [../events.md](../events.md) |

## 1. Goals

| Priority | Goal | Measure |
| --- | --- | --- |
| 1 | Do not disturb the agent | The hook always exits 0. It swallows all errors. |
| 2 | Show sessions live | The server reads new log lines every 400 ms and pushes them to the page. |
| 3 | Keep data on this machine | The server listens on `127.0.0.1`. Nothing goes out by default. |
| 4 | Install with one command | `npx session-observer install`. No build step. No dependencies. |

## 2. Constraints

| Constraint | Effect |
| --- | --- |
| Node built-ins only | No `node_modules`. No bundler. |
| Node 18 or newer | CI tests Node 18, 20, 22 and 24. |
| Plain browser scripts | The dashboard scripts share one global scope. `dashboard.html` sets the load order. |
| Windows, macOS, Linux | See [platforms.md](platforms.md). |
| CRLF line endings | All files. |

## 3. Context and scope

~~~mermaid
flowchart LR
  user([You, in a browser])
  subgraph agents[Coding agents]
    cc[Claude Code]
    cx[Codex]
    oc[OpenCode]
    pi[pi / omp]
  end
  so[[Session Observer]]
  files[("Agent files:<br/>transcripts, rollouts,<br/>opencode.db, session files")]
  os["Operating system:<br/>processes, windows"]
  gh[GitHub releases]

  agents -->|events| so
  so -->|reads| files
  so -->|asks| os
  user <-->|HTTP + SSE<br/>127.0.0.1:4777| so
  so -.->|dev channel only:<br/>check for a new build| gh
~~~

## 5. Building blocks

### Level 1

~~~mermaid
flowchart LR
  subgraph capture[Capture]
    hook[scripts/hook.js]
    plug["agents/&lt;id&gt;/capture/"]
  end
  log[("sessions/&lt;day&gt;/&lt;hash&gt;.jsonl")]
  subgraph server[server/]
    lib[server/lib]
    dash[server/dashboard]
  end
  cli[scripts/cli.js<br/>install, update]

  hook --> log
  plug --> log
  log --> lib
  lib -->|serves| dash
  cli -->|puts capture in place| capture
~~~

### Level 2: `server/lib`

~~~mermaid
flowchart TB
  subgraph features[features/]
    web[web<br/>routes, guard]
    evlog[event-log]
    sess[sessions]
    other[events, context, export,<br/>analyses, usage, storage,<br/>updates, cost]
  end
  subgraph agents[agents/]
    reg[registry.js]
    kit[kit/]
    ids[claude, codex, opencode,<br/>pi, omp]
  end
  bb[building-blocks/<br/>config, event-contract,<br/>session-logs, file-tail,<br/>live-updates, agent-window]

  web --> evlog & sess & other
  features -->|through registry only| reg
  reg --> ids
  ids --> kit
  ids --> bb
  kit --> features
  features --> bb
~~~

| Rule | Check |
| --- | --- |
| `building-blocks/` never use a feature. | `node test/check.js` |
| A feature uses an agent only through `agents/registry.js`. | `node test/check.js` |
| An agent uses only `building-blocks/` and `agents/kit/`. | `node test/check.js` |
| A feature that answers HTTP has `-endpoints.js`, `-service.js`, `-repository.js`. | Review |

Dashboard building blocks: [dashboard.md](dashboard.md).

## 6. Runtime view

### One event, from agent to page

~~~mermaid
sequenceDiagram
  participant A as Agent
  participant H as hook.js
  participant L as Session log
  participant S as Server
  participant D as Dashboard

  A->>H: hook command, payload on stdin
  opt SessionStart
    H->>S: start server if port is free
    H->>H: find agent process (pid)
  end
  H->>L: append one JSON line
  H-->>A: exit 0
  loop every 400 ms
    S->>L: read new bytes
  end
  S->>S: update session in memory
  S-->>D: SSE "event", "session"
  D->>D: render on next animation frame
~~~

Storage details: [../guide.md#event-storage](../guide.md#event-storage).

## 7. Deployment view

~~~mermaid
flowchart TB
  subgraph machine[Your computer]
    subgraph home["~/.claude/session-observer/"]
      app["app/&lt;version&gt;/ (npx install)"]
      data["sessions/, analyses/,<br/>deleted-sessions.jsonl, channel"]
    end
    plugin["Claude Code plugin cache<br/>(Claude Code only)"]
    agentcfg["Agent config:<br/>~/.codex, ~/.config/opencode,<br/>~/.pi/agent, ~/.omp/agent"]
    node["node server/server.js<br/>(detached, port 4777)"]
    browser[Browser]
  end

  plugin -->|hooks.json| node
  agentcfg -->|points at| app
  app --> node
  node --> data
  browser -->|127.0.0.1:4777| node
~~~

| Setting | Default | Effect |
| --- | --- | --- |
| `OBSERVER_PORT` | `4777` | Server port. |
| `OBSERVER_HOST` | `127.0.0.1` | Other hosts need `OBSERVER_TOKEN`. |
| `OBSERVER_DATA_DIR` | `~/.claude/session-observer` | Log folder. |
| `OBSERVER_AUTOSTART` | `1` | `0`: the hook does not start the server. |

All settings: [../../README.md#config](../../README.md#config).

Dev builds (GitHub prereleases for testers): [../onboarding.md#publish-a-dev-build](../onboarding.md#publish-a-dev-build).

## 9. Decisions

| Decision | Reason | Rejected |
| --- | --- | --- |
| One JSONL file for each session, in a folder for each UTC day | A start reads only recent days. A delete removes one file. | One combined log, SQLite, day files for all sessions |
| The hook writes the file, not the server | The agent never waits for the server. Events are safe when the server is down. | Hook posts to HTTP |
| Server-Sent Events to the page | Node `http` sends them. No dependency is necessary. | — |
| Agents are adapters in one folder | A new agent changes no feature and no dashboard file. | Agent code in each feature |
| OS window code through PowerShell and AppleScript | No native modules. No build step. | Native addons |
