# Add an agent

An agent is one folder, `server/lib/agents/<id>/`, and its id in `AGENT_IDS`. The dashboard needs no change: it gets names, colours, tool groups and the agent filter from `/api/agents`.

Worked example: `server/lib/agents/opencode/`. Architecture: [architecture/README.md](architecture/README.md).

## Steps

~~~mermaid
flowchart LR
  s1["1. Make the folder<br/>new-agent.js"] --> s2["2. Capture events<br/>hook or plugin"]
  s2 --> s3["3. Install<br/>setup.js"]
  s3 --> s4["4. Record sessions<br/>scrub-fixture.js"]
  s4 --> s5["5. Pass the checks"]
  s5 --> s6["6. README section"]
~~~

## Where the agent fits

~~~mermaid
flowchart LR
  agent([Your agent]) -->|hook command| hook[scripts/hook.js]
  agent -->|plugin or extension| cap["&lt;id&gt;/capture/"]
  cap -->|recordEvent| hook
  hook --> tr["&lt;id&gt;/translate.js<br/>native → contract events"]
  tr --> log[(session log)]
  log --> srv[server features]
  srv -->|registry.js| reg["&lt;id&gt;/manifest.js, tools.js,<br/>server.js"]
  srv -->|/api/agents| dash[dashboard]
~~~

### Dependency rules

~~~mermaid
flowchart LR
  folder["agents/&lt;id&gt;/"] --> bb[building-blocks/]
  folder --> kit[agents/kit/]
  kit --> feat[features/]
  feat -->|agents/registry.js only| folder
  folder -.->|forbidden| feat
~~~

`node test/check.js` fails when an agent uses a feature directly. If the agent needs more of the features, add it to `agents/kit/`.

| Kit file | Gives |
| --- | --- |
| `agent-types.d.ts` | The types: what each file of the folder exports (`AgentManifest`, `AgentTools`, `AgentServerHooks`, `AgentInstaller`), sessions and events, the Context view, `Emit` |
| `reported-steps.js` | Model steps that the agent reports itself |
| `listing-lines.js` | Skill listings |
| `sessions.js` | What the agent can read or change of the server's sessions |
| `limits.js` | `noteLimit`: keep a usage limit that the agent reported. Convert it to the shape of `Limit` first. `knownLimits`: the ones kept |
| `read-limits.js` | `limitsReader`, `runProgram`: read the limits when the user clicks **Read now** |
| `own-file.js` | Write or remove a loader file in the agent's folder, only if Session Observer wrote it |

## 1. Make the folder

~~~sh
node scripts/new-agent.js myagent "My Agent"
~~~

The script makes the folder from a template. It adds the id to `AGENT_IDS` in `server/lib/agents/registry.js`.

~~~
server/lib/agents/myagent/
├── manifest.js        name, colours, command, capture, runtime, context window
├── tools.js           tool names by group and role, file input fields, shell output fields
├── translate.js       native events → contract events (no I/O)
├── server.js          server hooks: sessionContext, and the optional ones
├── FIDELITY.md        mapped, passed through, dropped, and why
└── fixtures/
    └── fixtures.json  recorded sessions and expected results
~~~

The files have JSDoc types from `agents/kit/agent-types.d.ts`, and `node scripts/typecheck.js` checks them. `/** @satisfies {AgentServerHooks} */` on an export makes the check name a function that is missing. What the agent sends or writes (events, transcripts) is `unknown`: read it with the guards of `building-blocks/json-guards.js`. A missing field is a normal case, not an error.

| `manifest.js` field | Value |
| --- | --- |
| `capture` | `'hook commands'` or `'in-process plugin'` |
| `runtime` | `'node'` or `'bun'` (with `'bun'`, the server starts with the `node` on `PATH`) |
| `command` | Command word that starts the agent. Links sessions that an agent starts from a shell. |
| `parentEnv` | `{ session: [...], toolCall? }`: environment variables with the parent session id |
| `hookEnv` | For an agent that also runs another agent's hooks: a variable that only its hook commands have. `scripts/hook.js` then leaves those hooks out |
| `reportsContextWindow` | `true` if its steps carry `model_context_window` |
| `limitsNoteKey` | A key of `TEXT.limits.notes`: when the agent reports its usage limits |

| `server.js` hook | Use |
| --- | --- |
| `modelStepFrom`, `addStepUsage` | The agent reports its model steps and tokens. |
| `sessionContext` | Required. Its Context view, or `{ error, transcript }` when there is none. |
| `ownSessionFile` | Where the agent keeps the session (transcript, database). |
| `isOwnPrompt` | Tells a prompt that the agent sent itself (a background task's end) from yours, so Home shows yours. |
| `scratchpadOf` | The agent's own folder for a session's temporary files, from an event's data (the Left behind card). |
| `sessionFiles`, `readSessionFileRow` | Files the server reads beside the events (a transcript), and what each line adds: model steps, texts, the name the agent gave the session (`setAgentTitle` in `agents/kit/sessions.js`). |
| `limitsReader` | How its limits are read when the user clicks **Read now**: a program or a documented address, made with `limitsReader` of `agents/kit/read-limits.js`. Never read the agent's login. |
| `limitsSetup` | The command for a setup that its usage limits need, or `null` when it is done. |
| `afterSessionFilesRead` | After each read of the session files: saves once what their lines gave (Codex's usage limits). |
| `readSessionName` | After each read: the session's name, when the agent keeps it in a file apart from its session files (Codex's session index). |

After this step, `node --test test/agents/agents.test.js` fails for the new agent. It has no recorded session. This failure is the to-do list.

## 2. Capture events

~~~mermaid
flowchart TD
  q{Does the agent<br/>run hook commands?}
  q -->|yes: Claude Code, Codex, Copilot CLI| h["Point each hook at<br/>node scripts/hook.js &lt;Event&gt; --agent &lt;id&gt;"]
  q -->|no: OpenCode, pi, omp| p["Put a plugin in &lt;id&gt;/capture/<br/>require scripts/hook.js<br/>call recordEvent(...)"]
  h --> c{Payload follows<br/>the contract?}
  c -->|yes| e[translate.js can stay empty]
  c -->|no| t[Map events in translate.js<br/>hooks: translateHook]
  p --> t
~~~

`recordEvent(payload, eventName, '<id>', parents, native, ts)`

An agent with hook commands and its own payload exports `translateHook(nativeEvent, payload, env)` from `translate.js`.
`scripts/hook.js` calls it and writes what it returns. Example: `server/lib/agents/copilot/`.

- Swallow every error in the plugin. The plugin must never break the agent.
- Keep the agent's own event as `native`.
- Map an event only if it has a real equivalent in [events.md](events.md).
- Send all other events as `AgentEvent` (`recorder.passThrough`).
- Drop only noise. Write each drop in `FIDELITY.md`.

## 3. Install

`npx session-observer install <id>` and `update` (`scripts/cli.js`) find the installer with `agentInstaller(id)`. The installer is the `installer` export of `<id>/setup.js`.

~~~mermaid
sequenceDiagram
  participant C as scripts/cli.js
  participant I as setup.js installer
  C->>I: isSetUp(env)
  I-->>C: agent is on this machine?
  C->>I: installed(env)
  I-->>C: { root, … } or null
  C->>I: install(env, options)
  Note over C,I: options = result of installed(), kept on update
  C->>C: print installer.next
~~~

| Field | Does |
| --- | --- |
| `isSetUp(env)` | Tells if the agent is on this machine. Used by `install` with no agent named. |
| `installed(env)` | Gives the copy that the hook or loader runs (`{ root, … }`), or `null`. |
| `install(env, options)` | Points the agent at this copy. |
| `next` | The step after install, for example "restart the agent". |

Also add the id to `AGENT_IDS` in `scripts/cli.js`. The npm package ships this file alone, so it has its own list. `node test/check.js` fails until both lists match.

## 4. Record sessions

~~~mermaid
flowchart LR
  run["Run the agent on a<br/>throwaway project"] --> raw[("/tmp/so-record/sessions/…jsonl")]
  raw --> scrub["scripts/scrub-fixture.js"]
  scrub -->|user name, email or key found| stop([refuses to write])
  scrub --> fx["&lt;id&gt;/fixtures/session.jsonl"]
  fx --> json["fixtures.json:<br/>version, what it did, expect"]
~~~

~~~sh
OBSERVER_DATA_DIR=/tmp/so-record OBSERVER_AUTOSTART=0 myagent run "read notes.txt, then run echo ok"
node scripts/scrub-fixture.js /tmp/so-record/sessions/<day>/<hash>.jsonl \
  server/lib/agents/myagent/fixtures/session.jsonl --project /path/to/the/throwaway/project
~~~

- The scrubber replaces the project and home folders.
- Add `--keep-parents` for a subagent session if you also recorded its parent.
- In `fixtures.json`, set `expect`: the session that the server must make (`turns`, `toolCalls`, `tools`, `modelSteps`, `usage`, `parent`, …).

## 5. Pass the checks

~~~sh
node test/check.js                         # the folder is complete and registered
node scripts/typecheck.js                  # its types (once before: npm install --prefix tools/typecheck)
node --test test/agents/agents.test.js     # its sessions follow the contract and give the expected result
node --test test/*/*.test.js
~~~

- Add `test/agents/<id>.test.js` for its translation. Feed it what the agent really sends.
- Add a README section: how to install the agent.

## When the agent changes

~~~mermaid
flowchart LR
  v[New agent version] --> r[Record the fixtures again]
  r --> t[Run agents.test.js]
  t -->|diff| f[Fix translate.js and FIDELITY.md]
  f -.->|only if the dashboard needs new data| c["Change event-contract.js<br/>node scripts/events-doc.js"]
~~~
