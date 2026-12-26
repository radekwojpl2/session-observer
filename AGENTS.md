# session-observer: notes for agents working on this repo

## What this is
A Claude Code and Codex plugin. `scripts/hook.js` receives every hook event (Codex's hook commands add
`--agent codex`; Claude Code's add nothing) and appends it to
`~/.claude/session-observer/sessions/<UTC day>/<session hash>.jsonl`; `server/server.js` starts the server, whose modules in `server/lib/` tail that log, read session transcripts,
and serve a live dashboard on http://127.0.0.1:4777.

## Rules
- Zero dependencies and no build step. Node built-ins only; the dashboard is plain browser scripts.
  The root `package.json` gets no `devDependencies` either (Claude Code installs them for every user of the plugin) and
  no `scripts`: the type checker, which never runs on a user's machine, has its own in `tools/typecheck/`.
- Types are JSDoc comments that `tsc` checks (`strict` and more: the options in `tsconfig.json`); files stay `.js`. An
  optional field that code sets to `undefined` says so: `name?: string | undefined`. Each `@param` has its own line, also
  the one of a parameter with a default: `@param {number} [now]`. A folder joins `include` in `tsconfig.json`
  only when it has no type errors. Shared types go in a `.d.ts` in the folder that owns them, never with the name of a
  `.js` file beside it. The dashboard has its own config, `server/dashboard/tsconfig.json` (browser types, no Node ones);
  `globals.d.ts` there is only for what comes from outside its scripts. Event types come from the contract
  (`event-types.d.ts`): `EventData<'ModelStep'>`.
- Data from outside (transcripts, hook input, HTTP bodies, files) is `unknown` until a guard of
  `building-blocks/json-guards.js` narrows it; the dashboard has its own, with `savedRecord` and `savedList` for what the
  browser saved. No `any` in a `.js` file, no `@ts-ignore` or `@ts-nocheck`;
  `@ts-expect-error` only with a reason on the same line. `test/check.js` enforces it.
- A cast, `/** @type {X} */ (value)`, checks nothing: the type checker believes it. Use one only when the code around it
  makes it true, never on data from outside. `test/check.js` has the number of casts in each area (`CASTS_MAX`): it only
  goes down.
- Write `const { name } = require('./x')`, not `require('./x').name`: TypeScript gives that no type.
- `server/dashboard/**/*.js` share one global scope and load in the order `server/dashboard.html` lists
  them. Every script starts with `'use strict';`, and the page and the folder must list the same files.
- Layers, in `server/lib/` and `server/dashboard/`: `building-blocks/` never use a feature; `features/<feature>/` group
  code by function (`model`, `render`, `controls`); dashboard `app/` wires the features and starts the page. A feature
  file runs nothing at load: its listeners go in an `init…Controls()` that `app/main.js` calls.
- A server feature that answers HTTP splits by role: `<feature>-endpoints.js` (requests and responses),
  `<feature>-service.js` (rules, live updates), `<feature>-repository.js` (files on disk). `features/web/routes.js`
  maps every URL to its endpoint; a new endpoint goes there and in its feature folder.
- What each URL answers, and each message of the live updates, is listed in `features/web/api-types.d.ts`. The server
  answers with `sendAnswer(response, '<method> <path>', answer)` and sends with `broadcast` of `features/web/live-messages.js`;
  the page asks with `askServer` or `answerOrThrow` (`building-blocks/server-answers.js`), never with `fetch` and a cast.
  Not in the list: an answer that is not JSON (a picture), or that comes in lines (`POST /api/sessions/<id>/explain`, whose
  lines the page checks one by one).
- The hook must never block or fail Claude: it always exits 0 and swallows errors.
- A line of the log is read with `parseLogLine` (`features/event-log/log-lines.js`), which checks it against the contract: a
  bad line must never stop the server.
- Events follow the contract in `server/lib/building-blocks/event-contract.js`. `docs/events.md` is generated from it
  (`node scripts/events-doc.js`): change the contract, never the doc. Each agent's recorded sessions live in
  `server/lib/agents/<agent>/fixtures/`; re-record them with `scripts/scrub-fixture.js` when the agent changes.
- Each agent is a folder in `server/lib/agents/` plus its id in `AGENT_IDS`; nothing about an agent goes
  elsewhere. A new one starts with `node scripts/new-agent.js <id> "<Name>"`; the steps are in `docs/adding-an-agent.md`.
- Agents are adapters beside the features, not features: an agent uses `building-blocks/` and `agents/kit/` (the
  part of the features it may read or change; add there what it needs), and a feature reaches agents through
  `agents/registry.js`. `test/check.js` enforces both directions.
- Files use CRLF. For scripted edits use Node, not Python (not installed here).

## Check your work
- `node test/check.js` — JSON parses, JS compiles, hooks point at real scripts, dashboard files match.
- `node scripts/typecheck.js` — the type check, as CI runs it. Run `npm install --prefix tools/typecheck` once before it.
- `node --test test/*/*.test.js` — smoke tests: hook → log → server → HTTP API. `test/agents/agents.test.js` is the
  conformance test every agent folder passes: its recorded sessions, through a real server, make the sessions
  `fixtures.json` expects.
- Tests are grouped by what they test: `test/agents/` (agent folders, the event contract), `test/dashboard/` (the page's
  scripts, run in a vm), `test/server/` (hook, server, HTTP API), `test/cli/` (`scripts/cli.js`, `scripts/restart.js`).
  `test/check.js`, `test/helpers.js` and `test/coverage-on-stop.js` (loaded by the Qodana workflow) stay at the top.
- To try a branch without touching the installed plugin's server: `OBSERVER_PORT=4778 node server/server.js`.

## Git
- Conventional Commit PR titles (`feat:`, `fix:`, `docs:`, `refactor:`); release-please cuts releases.
- Update README screenshots in `docs/` when the dashboard changes visibly.
- To give testers a PR before it merges, add the label `dev`. `.github/workflows/dev-build.yml` rebuilds the `dev` and
  `dev-release` branches and a GitHub prerelease from `main` plus every labeled PR, so changes go on the PR branches.
