# Onboarding

For new contributors. Rules: [AGENTS.md](../AGENTS.md). Pull request process: [CONTRIBUTING.md](../CONTRIBUTING.md).

## Day 1

~~~mermaid
flowchart LR
  a[Install Node 18+] --> b[Fork and clone]
  b --> c[Run the demo]
  c --> d[Run the server<br/>on port 4778]
  d --> e[Run the checks]
  e --> f[Read the architecture]
  f --> g[Pick a good first issue]
~~~

### 1. Get the code

~~~sh
git clone https://github.com/<you>/session-observer.git
cd session-observer
git remote add upstream https://github.com/radekwojpl2/session-observer.git
~~~

The project has no dependencies and no build step, so it runs as it is. Only the type check needs an install (step 3).

### 2. See the dashboard

| Command | Data | URL |
| --- | --- | --- |
| `node scripts/demo.js` | Made-up sessions in a temp folder. Does not touch `~/.claude`. | http://localhost:4800 |
| `OBSERVER_PORT=4778 node server/server.js` | Your real sessions | http://localhost:4778 |

Use port 4778. The installed plugin uses port 4777. Do not stop it.

What each view shows: [features.md](features.md).

PowerShell: `$env:OBSERVER_PORT=4778; node server/server.js`

### 3. Run the checks

~~~sh
node test/check.js            # JSON, JS syntax, hooks, dashboard file list, layer rules
npm install --prefix tools/typecheck  # once, for the type check
node scripts/typecheck.js     # JSDoc types, checked by TypeScript
node --test test/*/*.test.js  # hook → log → server → HTTP API
~~~

All must pass before each push.

### 4. Pick an issue

Start with an issue labelled [good first issue](https://github.com/radekwojpl2/session-observer/issues?q=is%3Aopen+label%3A%22good+first+issue%22). Write a comment on the issue before you start.

## Repository map

~~~mermaid
flowchart TB
  root[session-observer/]
  root --> scripts["scripts/<br/>hook.js, cli.js, start.js,<br/>restart.js, demo.js, new-agent.js"]
  root --> server["server/<br/>server.js, dashboard.html"]
  server --> lib["lib/<br/>building-blocks, features, agents"]
  server --> dash["dashboard/<br/>building-blocks, features, app"]
  root --> hooks["hooks/hooks.json<br/>(Claude Code hooks)"]
  root --> plug[".claude-plugin/, .codex-plugin/<br/>(plugin manifests)"]
  root --> test["test/<br/>agents, dashboard, server, cli"]
  root --> docs["docs/<br/>guide, events, architecture"]
~~~

| Folder | Holds |
| --- | --- |
| `scripts/hook.js` | Writes each agent event to the log. Always exits 0. |
| `scripts/cli.js` | `npx session-observer install`, `update`, `statusline`. Ships alone in the npm package. |
| `server/lib/building-blocks/` | Shared code. Never uses a feature. |
| `server/lib/features/` | Server functions, one folder each. |
| `server/lib/agents/` | One folder for each agent. |
| `server/dashboard/` | Browser scripts. One global scope. |
| `test/` | Tests by area. `check.js` and `helpers.js` stay at the top. |

## Read in this order

| # | File | You learn |
| --- | --- | --- |
| 1 | [features.md](features.md) | What the user sees, with screenshots |
| 2 | [architecture/README.md](architecture/README.md) | Goals, context, building blocks |
| 3 | `scripts/hook.js` | How an event gets into the log |
| 4 | `server/server.js` | Server start and timers |
| 5 | `server/lib/features/web/routes.js` | Each URL and its feature |
| 6 | [architecture/dashboard.md](architecture/dashboard.md) | Page layers, boot, render loop |
| 7 | `server/dashboard/app/main.js` | Page start |
| 8 | [events.md](events.md) | The event contract |
| 9 | [architecture/platforms.md](architecture/platforms.md) | Windows, macOS, Linux |
| 10 | [adding-an-agent.md](adding-an-agent.md) | Agent adapters |
| 11 | [Publish a dev build](#publish-a-dev-build) | Give a pull request to testers |
| — | [glossary.md](glossary.md) | Terms, when you need one |

## Where to make a change

~~~mermaid
flowchart TD
  q{What do you change?}
  q -->|a view or control| d["server/dashboard/features/&lt;feature&gt;/<br/>+ dashboard.html + app/main.js"]
  q -->|an API| s["server/lib/features/&lt;feature&gt;/<br/>+ features/web/routes.js"]
  q -->|page text| t["every file in<br/>dashboard/building-blocks/language/translations/"]
  q -->|a new agent| a[docs/adding-an-agent.md]
  q -->|an event field| c["building-blocks/event-contract.js<br/>then node scripts/events-doc.js"]
  q -->|window or process code| w["building-blocks/agent-window*.js<br/>see platforms.md"]
~~~

## Rules that catch new contributors

| Rule | Check |
| --- | --- |
| No `require` of a package outside Node. | Review |
| Each dashboard script starts with `'use strict';` and is in `dashboard.html`. | `node test/check.js` |
| A feature file runs nothing at load. | Review |
| Files use CRLF. Use Node for scripted edits. | Review |
| Do not edit `docs/events.md`. Edit the contract. | `node test/check.js` |
| New page text goes in every translation. Do not assume the reader's gender. | Review |
| The hook never blocks the agent and always exits 0. | `test/server/` |

## From issue to release

~~~mermaid
flowchart LR
  i[Issue] --> b["Branch from<br/>upstream/main"]
  b --> w[Change + checks]
  w --> p["Pull request<br/>Conventional Commit title,<br/>linked issue, proofs"]
  p -.->|label dev| dev[Dev prerelease<br/>for testers]
  p --> r[Review + CI]
  r --> m[Squash merge]
  m --> rp[release-please<br/>release + npm]
~~~

Proofs: real sessions, with annotations. Details: [CONTRIBUTING.md](../CONTRIBUTING.md#proofs). Workflows: [architecture/ci-cd.md](architecture/ci-cd.md).

## Publish a dev build

A dev build lets testers use a pull request before it merges. It is a GitHub prerelease only. It does not go to npm.

### Steps

You need write access to this repository. The build does not take pull requests from forks.

~~~mermaid
flowchart LR
  a["Push the branch to<br/>this repository (not a fork)"] --> b[Open the pull request]
  b --> c["Add the label dev"]
  c --> d["Dev build workflow runs<br/>(trigger: label, push)"]
  d --> e{Smoke test passed?}
  e -->|yes| h{"Admin approves<br/>(environment dev-release)"}
  h -->|yes| f["Testers:<br/>npx session-observer@latest install --dev"]
  h -->|no| g
  e -->|no| g[Prerelease deleted.<br/>Fix and push again.]
~~~

~~~sh
gh pr edit <number> --add-label dev                    # put the pull request in the next dev build
gh run list --workflow dev-build.yml --limit 3         # see the build
gh workflow run dev-build.yml --ref main               # build now (for example, a stacked pull request)
gh workflow run dev-build.yml --ref main -f force=true # build again when nothing changed
gh pr edit <number> --remove-label dev                 # take it out of the next dev build
~~~

### What the workflow does

~~~mermaid
flowchart TD
  t1([push to main]) --> build
  t2([each hour]) --> build
  t3(["dev-build-trigger.yml:<br/>label dev added or removed,<br/>push, reopen, close"]) --> build
  t4([Run workflow]) --> build
  build["build: start from main,<br/>merge open pull requests<br/>with label dev, lowest number first"]
  build --> same{same tree as dev?}
  same -->|yes, no force| stop([no build])
  same -->|no| rel["tag + prerelease<br/>v&lt;next minor&gt;-dev.&lt;run&gt;"]
  rel --> smoke["smoke: install --dev opencode,<br/>ask /api/health<br/>Ubuntu and Windows"]
  smoke -->|pass| ok{"admin approves?<br/>(run summary: each PR,<br/>its commit, who opened it)"}
  ok -->|yes| pub["publish: move dev and<br/>dev-release (both or neither)"]
  ok -->|"rejects, cancels,<br/>30 days pass"| ret
  pub --> clean[clean-up: keep 5 newest dev builds]
  smoke -->|fail| ret[retract: delete prerelease and tag]
  pub -->|fail| ret
~~~

### Pull requests that the build leaves out

| Pull request | Result |
| --- | --- |
| From a fork | Left out. Warning in the run log. |
| Changes a file in `.github/workflows` | Left out. Comment on the pull request. |
| Does not merge with `main` and the labeled pull requests before it | Left out. Comment on the pull request. Rebase it on `main`. |
| Merged | The build removes the label `dev`. |

### Versions and branches

| Item | Value |
| --- | --- |
| Version | Next minor after `main`: `0.32.0` → `0.33.0-dev.<run>`. A re-run adds `.<attempt>`. |
| Order | `0.33.0-dev.7` < `0.33.0`. The release replaces the dev build. |
| `dev` branch | `main` and the pull requests, merged. No version commit. |
| `dev-release` branch | `dev` with the version written in. `install --dev`, `update` and the plugin `session-observer-dev` read it. |
| Push to `dev` or `dev-release` | Do not. Each build makes them again. |

### When a build fails

| Problem | Do |
| --- | --- |
| Smoke test failed | Use **Re-run all jobs**, not **Re-run failed jobs**. The failed build deleted its tag. |
| Waits for approval, next build queued | The admin approves or rejects **Move dev and dev-release**. The next build starts after. |
| "is not newer than dev-release" | Start a new run (**Run workflow**). Do not re-run an old run. |
| "The tag … exists already" | Start a new run. |
| "The dev build has not changed" | Nothing is new. Use `-f force=true` to build again. |
| "the dev build that was deleted last" | The same pull requests as a build that failed or that you rejected (`dev-retracted`). Push a change, use **Re-run all jobs** on that run, or `-f force=true`. |
