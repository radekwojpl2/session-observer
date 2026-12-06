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

## Open a turn in the dashboard

The dashboard opens what an address names, so an agent's report can link each piece of evidence to the place that
shows it. The export's `inspect` field has these addresses with the session filled in:

| Address | Opens |
|---|---|
| `/?layout=route#session=<id>&turn=4` | Turn 4 in Details, counted as the export counts them (`0`: before the first prompt). |
| `/?layout=route#session=<id>&tool=<tool call id>` | The turn the call is in, at its row. |

A turn the dashboard does not hold (older than its events, say) opens the session with no turn selected.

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

### Preferences

Above the prompts, **Preferences** adds a profile to each of them: who asks (*About you*: role, experience, stack), what
matters most (cost, speed, fewer interruptions or quality: the changes are ranked by it), which types of change to
propose, and the report's language, length (brief: the 3 largest changes) and layout (a table, or a card per change).
**None**, the default, leaves the prompts as below. Pick the profile by hand: it stays selected, whatever the session,
until another is picked. **Edit** adds, renames, changes and deletes profiles. They stay in the browser (localStorage):
the server never gets them.

The profile goes after the prompt's first line. Only *About you* is free text: it goes in a `<preferences>` block, with
any `<preferences>` or `</preferences>` tag and control character taken out, so it cannot close the block; the other
fields become fixed words. The prompt tells the agent that the block holds preferences only, and its report rules (one
HTML page, no scripts, the evidence links, the `curl` that sends it) come last and have priority.

### The report the agent sends back

Each prompt asks the agent for its report as one HTML page, sent back with `curl`. Home lists the newest reports of
every session, and the Analyze view a session's own; the Analyze view opens one as soon as it comes. Its links (T8, a
tool's name) open that turn or tool call in the dashboard.

| Request | What it does |
|---|---|
| `PUT /api/sessions/<session id>/analyses/<kind>` | Saves the body (one HTML page, at most 2 MB) as the session's report of that kind, in place of the last one. `<kind>` is `session`, `context` (when to compact), `compaction-<n>` or `turn-<n>`. It needs this server's `Origin` header, as every write does, and answers `{ ok, kind, view }`: `view` opens the report in the dashboard. An unknown session answers 404. |
| `GET /api/sessions/<session id>/analyses` | The session's reports, newest first: `[{ kind, savedAt, bytes }]`. |
| `GET /api/analyses` | Every session's reports, newest first: `[{ sessionId, kind, savedAt, bytes }]`. |
| `GET /api/sessions/<session id>/analyses/<kind>` | The report, in a sandbox: no scripts, no access to the dashboard or its API, nothing loaded from outside; its links open in the dashboard's window. |
| `DELETE /api/sessions/<session id>/analyses/<kind>` | Removes it. Deleting the session, or clearing the log, removes its reports too. |

Reports are kept in `~/.claude/session-observer/analyses/` (`OBSERVER_DATA_DIR`), a folder per session.

### What to change, from the whole session

~~~text
Analyse a coding-agent session to find how to run such sessions better and cheaper.
It is exported as JSON; its about and docs fields say how to read it.
1. Run: curl -s "http://127.0.0.1:4777/api/export?session=<session id>&turns=0"
   Read its totals (turns, modelSteps, toolCalls, failures, toolTimeMs, tokens, costUsd, context), toolUses and
   compactions.
2. Read its steps without the tool output:
   curl -s "http://127.0.0.1:4777/api/export?session=<session id>&output=none"
   If its eventCount is over 250, fetch a few turns at a time instead:
   curl -s "http://127.0.0.1:4777/api/export?session=<session id>&turns=<from>-<to>&output=none"
   Each tool call has outputChars in place of its output: fetch a turn again without &output=none only when a call's
   output matters.
3. If you can read its workingDirectory, first read the instruction files, skills and settings the agent
   works with there, and the project's checks (package scripts, lint and test tasks, CI workflows, git hooks), so
   that you do not propose what is already in place.
Go through these areas. Take one up only when the session shows its sign:
- finding the way. Sign: long searches, files opened for nothing, a file found late. Propose a pointer: where a
  thing lives, or which files change together;
- mistakes a tool could catch. Sign: a type, lint or test error, or a fault the person or a later step found. A
  check that exists but did not run is the finding, and so is a project with no check at all. A mechanical rule
  (a banned call, a code pattern, where a file goes) becomes a check or a hook, not a sentence;
- token use. Sign: a costly turn or step. What drove the cost (the context read again at every model step shows as
  cacheReadTokens), large outputs (outputChars), files read more than once, searches that found nothing, failed
  calls tried again, a tool or MCP server whose output is larger than its use, a costly model or effort for simple
  steps;
- friction. Sign: the person corrected or repeated themselves, waited on a permission (PermissionRequest events) or
  interrupted a call. Find the instruction or setting that would have answered it;
- missing information. Sign: the agent guessed, asked, or worked blind. What it could be given: a log file, a
  command, read-only access to a service;
- work that will come again. Sign: a step sequence the agent worked out, or the person spelled out (a skill), or a
  fact it had to find out, or be told, that holds for every session (a rule);
- instructions that do nothing. Sign: long instruction files, or an instruction the agent broke or never needed.
  Propose to remove it, shorten it, or turn it into a check;
- context. Sign: the context grew past what the next turns needed (each model step's tokens.contextTokens). Where a
  compaction, a fresh session or a subagent would have kept it smaller, and whether each compaction came at a good
  point.
Put each change where it costs least. The instruction file the agent loads in every session (such as
AGENTS.md or CLAUDE.md) is read at every step: keep it short, mostly pointers. Put detail in a doc it points to,
a procedure in a skill, and what a machine can check in a check or a hook. Prefer fixing a check that exists
to adding a new one.
Long strings were cut short when they were recorded: draw no conclusion from where a text ends.
Report a table, ranked by estimated saving, with these columns:
- type: check, pointer, rule, removal, skill, hook, permission, tool, information, compaction, prompt habit, or
  model/effort;
- the change, ready to apply: a check's command and where it runs; a pointer's or a rule's text and its file; the
  text to remove; a skill's name, when-to-use line and steps; a hook's event and command; a setting and its value;
  what to give the agent and how; where to compact (or start afresh) and what /compact should keep; or how to word
  the prompt; each in a <pre>, so it copies exactly;
- evidence: the turns and tool calls that show the need for it, each a link made from the export's inspect templates
  (a turn's number in {turn}, a tool call's id in {id}) with a short label, such as T8 or the tool's name, so the
  person can open it in the dashboard;
- estimated saving, in tokens, cost or minutes, from the export's numbers.
Write the report as one self-contained HTML page: no scripts, and nothing loaded from outside (styles, fonts,
images), since the dashboard shows it in a sandbox. Save it as session-analysis-<first 8 characters of the session id>-session.html in the system's temp
folder, not in the project, and send it to the dashboard:
curl -s -X PUT --data-binary "@<temp folder>/session-analysis-<first 8 characters of the session id>-session.html" -H "Content-Type: text/html" -H "Origin: http://127.0.0.1:4777" "http://127.0.0.1:4777/api/sessions/<session id>/analyses/session"
It answers with JSON whose view link opens the report. In your answer, give that link (or the file's full path, if
sending failed) and the three largest savings, one line each.
Only what the session shows: leave out a type it gives no evidence for, and generic advice. Propose; change nothing
else.
~~~

### When to compact

~~~text
Analyse when a coding-agent session should have compacted its context, and how.
It is exported as JSON; its about and docs fields say how to read it.
1. Run: curl -s "http://127.0.0.1:4777/api/export?session=<session id>&turns=0"
   Read its context (contextTokens, contextWindow, contextFill), tokens, costUsd and compactions (each with its
   trigger, tokensBefore, contextTokensAfter, turnBefore and turnAfter).
2. Read its steps without the tool output:
   curl -s "http://127.0.0.1:4777/api/export?session=<session id>&output=none"
   If its eventCount is over 250, fetch a few turns at a time instead:
   curl -s "http://127.0.0.1:4777/api/export?session=<session id>&turns=<from>-<to>&output=none"
   Each ModelStep's tokens.contextTokens is the context it read: follow it turn by turn.
3. If you can read its workingDirectory, first read the instruction files, skills and settings the agent
   works with there, and the project's checks (package scripts, lint and test tasks, CI workflows, git hooks), so
   that you do not propose what is already in place.
Look for:
- the points where the context held more than the next turns needed: a task finished, a long tool output read, a
  subtask a subagent could have run. At each, what compacting (/compact), starting afresh (/clear) or a subagent would
  have saved: the context the later steps read again (their cacheReadTokens and costUsd);
- for each compaction the session had: whether it came too late (auto, near the window's limit) or too early, and
  what the agent had to find out again after it (fetch &compaction=<index> for its turns and its summary);
- what /compact should be told to keep at each point you propose (its customInstructions), and whether a setting,
  such as when compacting starts on its own, or a rule would make it happen without being asked.
Long strings were cut short when they were recorded: draw no conclusion from where a text ends.
Report a table, ranked by estimated saving, with these columns:
- type: check, pointer, rule, removal, skill, hook, permission, tool, information, compaction, prompt habit, or
  model/effort;
- the change, ready to apply: a check's command and where it runs; a pointer's or a rule's text and its file; the
  text to remove; a skill's name, when-to-use line and steps; a hook's event and command; a setting and its value;
  what to give the agent and how; where to compact (or start afresh) and what /compact should keep; or how to word
  the prompt; each in a <pre>, so it copies exactly;
- evidence: the turns and tool calls that show the need for it, each a link made from the export's inspect templates
  (a turn's number in {turn}, a tool call's id in {id}) with a short label, such as T8 or the tool's name, so the
  person can open it in the dashboard;
- estimated saving, in tokens, cost or minutes, from the export's numbers.
Write the report as one self-contained HTML page: no scripts, and nothing loaded from outside (styles, fonts,
images), since the dashboard shows it in a sandbox. Save it as session-analysis-<first 8 characters of the session id>-context.html in the system's temp
folder, not in the project, and send it to the dashboard:
curl -s -X PUT --data-binary "@<temp folder>/session-analysis-<first 8 characters of the session id>-context.html" -H "Content-Type: text/html" -H "Origin: http://127.0.0.1:4777" "http://127.0.0.1:4777/api/sessions/<session id>/analyses/context"
It answers with JSON whose view link opens the report. In your answer, give that link (or the file's full path, if
sending failed) and the three largest savings, one line each.
Only what the session shows: leave out a type it gives no evidence for, and generic advice. Propose; change nothing
else.
~~~

### Before and after a compaction

~~~text
Analyse compaction #1 of a coding-agent session: what its summary lost, and what that cost.
Run: curl -s "http://127.0.0.1:4777/api/export?session=<session id>&compaction=1"
It is the turn the compaction came in and the first turn after it, exported as JSON (its about and docs fields say how
to read it). The Compaction node has the summary the agent made, tokensBefore and
contextTokensAfter. The agent kept only that summary from the turns before it. Compare the two sides:
- what the agent knew before (files read, decisions, the person's corrections) that the summary leaves out;
- what it had to read, ask or run again after it, and what that cost (ModelStep costUsd and tokens);
- whether the compaction came at a good point, and whether its customInstructions would have kept what was lost;
- whether compacting earlier or later, or with other customInstructions, would have cost less: name the turn where
  you would compact instead, and what /compact should be told to keep. To see how the context grew, fetch
  &turns=<from>-<to>&output=none and follow each ModelStep's tokens.contextTokens.
For more turns on either side, fetch &turns=<from>-<to> with turnBefore and turnAfter from the compaction, and add
&output=none to leave the tool output out.
If you can read its workingDirectory, first read the instruction files, skills and settings the agent
works with there, and the project's checks (package scripts, lint and test tasks, CI workflows, git hooks), so
that you do not propose what is already in place.
What the agent lost that holds for every session belongs in a rule: the instruction files outlast a compaction, and the
summary may not keep it.
Long strings were cut short when they were recorded: draw no conclusion from where a text ends.
Report a table, ranked by estimated saving, with these columns:
- type: check, pointer, rule, removal, skill, hook, permission, tool, information, compaction, prompt habit, or
  model/effort;
- the change, ready to apply: a check's command and where it runs; a pointer's or a rule's text and its file; the
  text to remove; a skill's name, when-to-use line and steps; a hook's event and command; a setting and its value;
  what to give the agent and how; where to compact (or start afresh) and what /compact should keep; or how to word
  the prompt; each in a <pre>, so it copies exactly;
- evidence: the turns and tool calls that show the need for it, each a link made from the export's inspect templates
  (a turn's number in {turn}, a tool call's id in {id}) with a short label, such as T8 or the tool's name, so the
  person can open it in the dashboard;
- estimated saving, in tokens, cost or minutes, from the export's numbers.
Write the report as one self-contained HTML page: no scripts, and nothing loaded from outside (styles, fonts,
images), since the dashboard shows it in a sandbox. Save it as session-analysis-<first 8 characters of the session id>-compaction-1.html in the system's temp
folder, not in the project, and send it to the dashboard:
curl -s -X PUT --data-binary "@<temp folder>/session-analysis-<first 8 characters of the session id>-compaction-1.html" -H "Content-Type: text/html" -H "Origin: http://127.0.0.1:4777" "http://127.0.0.1:4777/api/sessions/<session id>/analyses/compaction-1"
It answers with JSON whose view link opens the report. In your answer, give that link (or the file's full path, if
sending failed) and the three largest savings, one line each.
Only what the session shows: leave out a type it gives no evidence for, and generic advice. Propose; change nothing
else.
~~~

### One turn that went wrong

~~~text
Analyse turn <turn> of a coding-agent session: where the agent went the wrong way, and what would have kept it on track.
Run: curl -s "http://127.0.0.1:4777/api/export?session=<session id>&turns=<turn>"
It is the turn's prompt and everything until the next prompt, exported as JSON (its about and docs fields say how to
read it). Go through it step by step: what the agent tried, which tool calls failed
or were interrupted and why, and where it went the wrong way. The next prompt, if there is one, often says what the
person had to correct: curl -s "http://127.0.0.1:4777/api/export?session=<session id>&turns=<turn + 1>&output=none"
Find the one sentence in the prompt, the one rule, or the one check that would have kept the agent on track.
If you can read its workingDirectory, first read the instruction files, skills and settings the agent
works with there, and the project's checks (package scripts, lint and test tasks, CI workflows, git hooks), so
that you do not propose what is already in place.
Put each change where it costs least. The instruction file the agent loads in every session (such as
AGENTS.md or CLAUDE.md) is read at every step: keep it short, mostly pointers. Put detail in a doc it points to,
a procedure in a skill, and what a machine can check in a check or a hook. Prefer fixing a check that exists
to adding a new one.
Long strings were cut short when they were recorded: draw no conclusion from where a text ends.
Report a table, ranked by estimated saving, with these columns:
- type: check, pointer, rule, removal, skill, hook, permission, tool, information, compaction, prompt habit, or
  model/effort;
- the change, ready to apply: a check's command and where it runs; a pointer's or a rule's text and its file; the
  text to remove; a skill's name, when-to-use line and steps; a hook's event and command; a setting and its value;
  what to give the agent and how; where to compact (or start afresh) and what /compact should keep; or how to word
  the prompt; each in a <pre>, so it copies exactly;
- evidence: the turns and tool calls that show the need for it, each a link made from the export's inspect templates
  (a turn's number in {turn}, a tool call's id in {id}) with a short label, such as T8 or the tool's name, so the
  person can open it in the dashboard;
- estimated saving, in tokens, cost or minutes, from the export's numbers.
Write the report as one self-contained HTML page: no scripts, and nothing loaded from outside (styles, fonts,
images), since the dashboard shows it in a sandbox. Save it as session-analysis-<first 8 characters of the session id>-turn-<turn>.html in the system's temp
folder, not in the project, and send it to the dashboard:
curl -s -X PUT --data-binary "@<temp folder>/session-analysis-<first 8 characters of the session id>-turn-<turn>.html" -H "Content-Type: text/html" -H "Origin: http://127.0.0.1:4777" "http://127.0.0.1:4777/api/sessions/<session id>/analyses/turn-<turn>"
It answers with JSON whose view link opens the report. In your answer, give that link (or the file's full path, if
sending failed) and the three largest savings, one line each.
Only what the session shows: leave out a type it gives no evidence for, and generic advice. Propose; change nothing
else.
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
| <a id="inspect"></a>`inspect` | Links that open part of the session in the dashboard: `turn` (put a node's `turn` in `{turn}`) and `toolCall` (put a ToolCall's `id` in `{id}`). They use the address the export was fetched from. See [Open a turn in the dashboard](#open-a-turn-in-the-dashboard). |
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
