# Session export (JSON)

`GET /api/export?session=<session id>` returns one session as one JSON document (`application/json`). Give it to an
agent to analyse the session: what was asked, what the model did step by step, which tool calls failed, where the time
and tokens went. An agent is its reader, so the document is compact (no indentation) and says each thing once.

The session ids are in `GET /api/sessions` (`id`). An id with no log answers 404.

Any recorded session exports, whatever its age or length. The server holds the sessions of its last
`OBSERVER_LOAD_DAYS` days, and at most the newest `OBSERVER_MAX_EVENTS` events of each; a session it does not hold
whole is read from its log files (`~/.claude/session-observer/sessions/<day>/`) and its agent's transcript, in a
process of its own, without loading it into the dashboard. What is lost for good: text the hook cut short when it
recorded it (`OBSERVER_MAX_FIELD`), and model steps and text from a transcript the agent has since deleted.

~~~sh
curl -s "http://127.0.0.1:4777/api/export?session=<session id>" -o session.json
~~~

From another machine, the server needs `OBSERVER_TOKEN` and the request sends it as `Authorization: Bearer <token>`.
The export holds prompts, commands and tool output: treat it as sensitive.

## Some of the turns, or the turns around a compaction

A long session is too big for an agent to read whole. These take part of its timeline; the session's own fields
(totals, tokens, cost, `compactions`) stay the whole session's.

| Query | The timeline holds |
|---|---|
| `&turns=4` | Turn 4: its prompt and everything until the next prompt. |
| `&turns=3-5`, `&turns=3-` | Turns 3 to 5; turn 3 to the end. `0` is what came before the first prompt. |
| `&compaction=2` | The turns around the second compaction: the turn it came in, to the first turn after it. |

The document then has a [TimelineSelection](#TimelineSelection) in `selection`. A malformed query answers 400, and a
compaction the session does not have 404. `compactions` lists every compaction with its turns, so an agent can read
it first and then ask for the turns around the one it wants.

`&output=none`, alone or with these, leaves the tool output out: each [ToolCall](#ToolCall) keeps its `input` and any
`error`, and has `outputChars` (the length of its output) in place of `output`. Tool output is often half the document
or more, so this reads the steps of many turns cheaply; fetch a turn again without it when a call's output matters.
The document then has `toolOutput: "omitted"`.

## Analyze

The dashboard's **Analyze** view has these prompts with the selected session filled in, each with Copy. Or hand the agent a prompt below, with the session id in place of `<session id>`. The ids are in
`GET /api/sessions` (`id`). The agent runs on the machine the dashboard is on, so
it fetches with `curl` (a web-fetch tool may refuse `127.0.0.1`). From another machine, add
`-H "Authorization: Bearer <token>"` to each `curl`.

How to read a session without filling the agent's context:

1. `&turns=0` first: the session's fields (turns, tokens, cost, failures, `toolUses`, `compactions`) and only what came
   before the first prompt. It is a few KB, whatever the session's size.
2. Then the part worth reading: `&compaction=<n>` for the turns around a compaction, `&turns=<a>-<b>` for others.
   Add `&output=none` to see their steps without the tool output first.
3. The whole session (no query) only when it is short: under about 100 KB, or a few turns.

### A short session, whole

~~~text
Run: curl -s "http://127.0.0.1:4777/api/export?session=<session id>"
It is one coding-agent session exported as JSON; its about and docs fields say how to read it. Analyse the session:
- what was asked in each prompt, and whether the agent did it;
- where the time went (tool calls by durationMs) and where the tokens and cost went (ModelStep costUsd and tokens);
- each failed tool call (status failed): why it failed and what the agent did next;
- steps the agent repeated or did not need.
End with at most five changes to the prompts, the instructions the agent was given or its tools that would have made
the session shorter or cheaper, each with the timeline nodes that show why.
~~~

### A long session, part by part

~~~text
Analyse a coding-agent session exported as JSON (its about and docs fields say how to read it).
It may be too big to read whole, so:
1. Run: curl -s "http://127.0.0.1:4777/api/export?session=<session id>&turns=0"
   Read its totals (turns, modelSteps, toolCalls, failures, toolTimeMs, tokens, costUsd), toolUses and compactions.
2. Choose the turns worth reading: the ones around each compaction, and the ones you expect the failures and the
   most cost in. Fetch them, a few turns at a time, without the tool output:
   curl -s "http://127.0.0.1:4777/api/export?session=<session id>&turns=<from>-<to>&output=none"
   Each timeline node has its turn; selection says which turns a response holds. Each tool call has outputChars in
   place of its output: fetch a turn again without &output=none when a call's output matters.
3. Report where the session lost time and tokens, which tool calls failed and why, and at most five changes to the
   prompts or the instructions the agent was given, each with the turn numbers that show why.
~~~

### Before and after a compaction

~~~text
Run: curl -s "http://127.0.0.1:4777/api/export?session=<session id>&compaction=1"
It is the turn a context compaction came in and the first turn after it, from a coding-agent session exported as JSON
(its about and docs fields say how to read it). The Compaction node has the summary the agent made, tokensBefore and
contextTokensAfter. The agent kept only that summary from the turns before it. Compare the two sides:
- what the agent knew before (files read, decisions, the user's corrections) that the summary leaves out;
- what it had to read, ask or run again after it, and what that cost (ModelStep costUsd and tokens);
- whether the compaction came at a good point, and whether its customInstructions would have kept what was lost.
End with what the compaction should keep, and how to tell the agent to keep it, so the next one loses less.
For more turns on either side, use &turns=<from>-<to> with turnBefore and turnAfter from the compaction.
~~~

### One turn that went wrong

~~~text
Run: curl -s "http://127.0.0.1:4777/api/export?session=<session id>&turns=<turn>"
It is one turn of a coding-agent session exported as JSON (its about and docs fields say how to read it): its prompt
and everything until the next prompt. Go through it step by step: what the agent tried, which tool calls failed or
were interrupted and why, and where it went the wrong way. Say what in the prompt or the instructions the agent was
given would have kept it on track.
~~~

## The document

Each timeline node has a `type`. `input`, `output`, `error`, `details` and the `…Uses` and `eventCounts` maps hold
what the agent sent, as it sent it. A field that is unknown is left out. Times are ISO 8601, in UTC.

### <a id="Session"></a>Session

| Field | What it holds |
|---|---|
| <a id="format"></a>`format` | `session-observer-export/1`: this format and its version. |
| <a id="about"></a>`about` | How to read the document. |
| <a id="docs"></a>`docs` | A link to this page. |
| <a id="id"></a>`id` | The session id. |
| <a id="title"></a>`title` | Its title: the start of its first prompt. |
| <a id="agent"></a>`agent` | The agent that ran it: `id` (`claude`, `codex`, …) and `name`. |
| <a id="agentType"></a>`agentType` | The name its agent gave it (an omp subagent's session). |
| <a id="parentSession"></a>`parentSession` | The session that started it: `agent` and `id`. |
| <a id="workingDirectory"></a>`workingDirectory` | The working directory. |
| <a id="transcriptPath"></a>`transcriptPath` | The agent's own session file. |
| <a id="model"></a>`model` | The model it ran on last. |
| <a id="effort"></a>`effort` | Its thinking level now. |
| <a id="efforts"></a>`efforts` | Each thinking level it ran at, in order (`default`: the model's default). |
| <a id="permissionMode"></a>`permissionMode` | The permission mode. |
| <a id="source"></a>`source` | Why it started: `startup`, `resume`, `clear`, `compact`. |
| `startTime` / `endTime` | Its first event; its last, once it ended. |
| <a id="lastActivity"></a>`lastActivity` | Its last event. |
| <a id="status"></a>`status` | `working`, `idle` or `ended`. |
| <a id="endReason"></a>`endReason` | Why it ended. |
| <a id="turns"></a>`turns` | Prompts sent. |
| <a id="modelSteps"></a>`modelSteps` | Model responses. |
| <a id="toolCalls"></a>`toolCalls` | Tool calls made. |
| <a id="failures"></a>`failures` | Events that report an error. |
| <a id="toolTimeMs"></a>`toolTimeMs` | Time spent in tool calls, in milliseconds. |
| <a id="tokens"></a>`tokens` | Its [TokenUsage](#TokenUsage), all steps together. |
| <a id="costUsd"></a>`costUsd` | What it cost at API prices, in USD (an estimate unless the agent reported it). |
| <a id="costComplete"></a>`costComplete` | `false` when some steps' model has no known price, so `costUsd` leaves them out. |
| <a id="context"></a>`context` | Its [ContextUsage](#ContextUsage) at the last step. |
| <a id="eventCounts"></a>`eventCounts` | Events by category (`tool`, `model`, `prompt`, `error`, …). |
| <a id="toolUses"></a>`toolUses` | Calls by tool name. |
| <a id="skillUses"></a>`skillUses` | Calls by skill. |
| <a id="mcpServerUses"></a>`mcpServerUses` | Calls by MCP server. |
| <a id="subagents"></a>`subagents` | Its [Subagent](#Subagent)s. |
| <a id="compactions"></a>`compactions` | Its [Compaction](#Compaction)s, in order, without their `summary` (that is on the timeline node with the same `index`). |
| <a id="waitingFor"></a>`waitingFor` | What it waits on you for now: `[{ kind, tool, text, since, agentId }]`. |
| <a id="eventCount"></a>`eventCount` | Its events: hook events and those read from its transcript. |
| <a id="exportedAt"></a>`exportedAt` | When the export was made. |
| <a id="generator"></a>`generator` | The Session Observer version that made it. |
| <a id="selection"></a>`selection` | The [TimelineSelection](#TimelineSelection) a `turns` or `compaction` query made; absent for the whole timeline. |
| <a id="toolOutput"></a>`toolOutput` | `omitted` with `&output=none`; absent when the tool output is there. |
| <a id="timeline"></a>`timeline` | Its events, oldest first: [Prompt](#Prompt), [ModelText](#ModelText), [ModelStep](#ModelStep), [ToolCall](#ToolCall), [Compaction](#Compaction) and [Event](#Event) nodes. |

### Timeline nodes

Every node has `startTime` and <a id="turn"></a>`turn`: the turn it is in, counted by prompts (`0` before the first).
A node a subagent made has <a id="subagentId"></a>`subagentId`.

- <a id="Prompt"></a>**Prompt**: a prompt you sent, in `text`.
- <a id="ModelText"></a>**ModelText**: text the model wrote: <a id="kind"></a>`kind` (`text` or `thinking`), `text`, and <a id="messageId"></a>`messageId`, the response it is part of.
- <a id="ModelStep"></a>**ModelStep**: one model response: `messageId` (its response id), `model`, `effort`, <a id="stopReason"></a>`stopReason`, `tokens` ([TokenUsage](#TokenUsage)), `costUsd`, <a id="toolsCalled"></a>`toolsCalled` and <a id="toolCallIds"></a>`toolCallIds`.
- <a id="ToolCall"></a>**ToolCall**: one tool call with its result: `id` (the call id), <a id="tool"></a>`tool`, <a id="input"></a>`input`, `endTime`, <a id="durationMs"></a>`durationMs`, `status` (`completed`, `failed`, or `running` while no result has come), <a id="output"></a>`output` (with `&output=none`, <a id="outputChars"></a>`outputChars`: its length) or <a id="error"></a>`error`, and <a id="interrupted"></a>`interrupted` when you stopped it.
- <a id="Compaction"></a>**Compaction**: the agent compacted its context (a PreCompact and its PostCompact): <a id="index"></a>`index` (from 1), <a id="trigger"></a>`trigger` (`manual` or `auto`), `endTime`, `durationMs`, <a id="customInstructions"></a>`customInstructions` (what `/compact` was told to keep), <a id="summary"></a>`summary` (the summary the agent made, when it gives it), <a id="tokensBefore"></a>`tokensBefore` (the context before it: as the agent reports it, or else the last step's), <a id="contextTokensAfter"></a>`contextTokensAfter` (the context the first step after it read), <a id="turnBefore"></a>`turnBefore` (the turn it came in) and <a id="turnAfter"></a>`turnAfter` (the first turn after it; a compaction inside a turn has the rest of that turn after it too).
- <a id="Event"></a>**Event**: any other event: <a id="eventName"></a>`eventName` and <a id="category"></a>`category` (see [events.md](events.md)), and <a id="details"></a>`details`, its fields without the ones every event repeats (`session_id`, `cwd`, `transcript_path`, `model`, …). The reply as shown (`MessageDisplay`) and tool batches (`PostToolBatch`) are left out: they repeat other nodes.

### Other nodes

- <a id="TokenUsage"></a>**TokenUsage** (`tokens`): <a id="inputTokens"></a>`inputTokens`, <a id="outputTokens"></a>`outputTokens`, <a id="cacheReadTokens"></a>`cacheReadTokens`, <a id="cacheWriteTokens"></a>`cacheWriteTokens`, <a id="cacheWrite1hTokens"></a>`cacheWrite1hTokens` (the part of the cache writes kept for an hour), <a id="contextTokens"></a>`contextTokens` (the context the step read).
- <a id="ContextUsage"></a>**ContextUsage** (`context`): `contextTokens`, <a id="contextWindow"></a>`contextWindow`, <a id="contextFill"></a>`contextFill` (0 to 1).
- <a id="TimelineSelection"></a>**TimelineSelection** (`selection`): <a id="fromTurn"></a>`fromTurn`, <a id="toTurn"></a>`toTurn` (absent: to the end), <a id="compaction"></a>`compaction` (the `index` of the compaction asked for), <a id="selectedNodes"></a>`selectedNodes` and <a id="timelineNodes"></a>`timelineNodes` (the nodes in the whole timeline).
- <a id="Subagent"></a>**Subagent** (in `subagents`): `id`, `agentType`, `description` (what its call asked), <a id="background"></a>`background`, `startTime`, `endTime`.

Strings were cut short when they were recorded (`OBSERVER_MAX_FIELD`). For a session's whole context, in full, use
`GET /api/context?session=<session id>`.
