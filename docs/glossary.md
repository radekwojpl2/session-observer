# Glossary

Terms that the dashboard and these docs use. arc42 section 12.

## Sessions and activity

| Term | Meaning |
| --- | --- |
| Agent | A coding agent that Session Observer records: Claude Code, Codex, OpenCode, pi, omp or GitHub Copilot CLI. |
| Session | One run of an agent, from start to end. It has one session id. |
| Subagent | An agent that a session starts for a part of the work. Claude Code, Codex and Copilot CLI record it in the same session. OpenCode and omp give it a session of its own, linked to its parent. |
| Parent session | The session that started another session. Example: Claude Code runs `codex exec`. The new session shows under its parent. |
| Prompt | A message that you send to the agent. |
| Turn | A prompt and all that happens until the next prompt. |
| Model step | One response from the model. A turn has one or more model steps. |
| Tool call | One use of a tool by the agent: a shell command, a file read, an edit, a search, a subagent. |
| Tool group | A set of tools in the dashboard: files, shell, git, MCP, network, browser, agents, skills, context, other. |
| Problem | An error event, or a permission that was refused. |
| Needs you | The session waits for you: a permission, a question, or an MCP server that asks for input. It counts for as long as the agent is open. After 30 quiet minutes with no open agent known, Home says that it may still be waiting. |
| Running agent | An agent whose session did not end, and that is open or had an event in the last 30 minutes. Home counts these. |
| Working | A turn runs, or its subagents still run after it. When nothing happened for 3 minutes, its card on Home says for how long, and in amber from 10 minutes: a long command, or an agent that is stuck. |
| Idle | The agent is open, no turn runs, and its session had no event for 30 minutes. |
| Inactive | The session had no event for 30 minutes, and no open agent is known for it. |

## Context and cost

| Term | Meaning |
| --- | --- |
| Context window | The maximum number of tokens that the model can read in one step. |
| Context | The tokens that the agent sends to the model in a step: system prompt, tools, instructions, skills, messages. |
| Compaction | The agent replaces older messages with a summary, to make the context smaller. Manual (`/compact`) or automatic. |
| Autocompact buffer | Space that Claude Code keeps free in the context window for a compaction. |
| Cache read, cache write | Tokens that the model provider reads from, or writes to, its prompt cache. They have their own prices. |
| Estimated cost | The cost of a model step at the model maker's API prices. A subscription pays differently. |

## Data

| Term | Meaning |
| --- | --- |
| Hook | A command that an agent runs on an event. Claude Code, Codex and Copilot CLI run `scripts/hook.js`. |
| Plugin, extension | Code that runs inside the agent's own process and records its events: OpenCode's plugin, the pi and omp extension. |
| Event | One line in a session log: what happened, when, in which session. |
| Event contract | The events and fields that the server and the dashboard read. Source: `event-contract.js`. Doc: [events.md](events.md). |
| Native event | An event as the agent sent it, before translation. Kept in the field `native`. |
| AgentEvent | An agent's own event that has no match in the contract. It is kept as it came. |
| Synthetic event | An event that the server made from a transcript or rollout file. The agent did not send it. |
| Session log | The file that holds the events of one session: `sessions/<UTC day>/<session hash>.jsonl`. |
| Transcript, rollout | The agent's own record of a session: Claude Code's transcript, Codex's rollout file, OpenCode's database, the pi and omp session file. The server reads it for messages and context. |
| Export | One session as compact JSON for an agent to read: `/api/export`. Doc: [export.md](export.md). |

## Dashboard

| Term | Meaning |
| --- | --- |
| View | One page of the dashboard: Home, Usage, Limits, Compare, Left behind, Overview, Route, Chat, Changes, Context, Analyze. |
| Scope | What the session views show: one session, or **All activity**. |
| Range | The time span that the session list and views show. |
| Details panel | The right column. It shows the open turn, step by step. |
| Focus | Brings the window of an agent to the front. Windows and macOS. |
| Live window | The picture of an agent's window, or the text of its terminal, on Home. |
| Pin | Keeps a session when old days are deleted. |
| Freeze | Stops live updates. New events wait until you unfreeze. What needs you on Home stays live. |
| Baseline | Session A in Compare. The other sessions are compared with it. |
| Report | The HTML page that an agent sends back after Analyze. |
| Preference profile | Your settings for Analyze reports: who you are, what matters most, language, length, layout. |

## Development

| Term | Meaning |
| --- | --- |
| Building block | Shared code in `building-blocks/`. It never uses a feature. |
| Feature | Code for one function, in `features/<feature>/`. |
| Agent folder | All code for one agent, in `server/lib/agents/<id>/`. |
| Kit | `agents/kit/`: the part of the features that an agent folder can use. |
| Registry | `agents/registry.js`: the list of agents, and how a feature finds an agent. |
| Fixture | A recorded real session of an agent, scrubbed of private data. The conformance test uses it. |
| Fidelity | What an agent's translation maps, passes through or drops: `FIDELITY.md`. |
| Stable channel | The releases. |
| Dev channel | The releases and the dev builds. |
| Dev build | A GitHub prerelease of `main` and the pull requests with the label `dev`. Doc: [onboarding.md](onboarding.md#publish-a-dev-build). |
