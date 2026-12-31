# pi: what is kept

How pi's extension events become contract events (`translate.js`). omp uses the same translation; what differs is in
`../omp/FIDELITY.md`. Every recorded event keeps the agent's own as `native` (`{ event, data }`); an assistant
message keeps its fields without its content, which becomes `ModelText` events.

Checked against pi 1.6.0 and 1.7.0 (`@earendil-works/pi-coding-agent`) and omp 19.1.1 and 19.3.0
(`@oh-my-pi/pi-coding-agent`): locally against a fake model server, on Ubuntu with a real model, and on Windows with a
real model (1.7.0 / 19.3.0). The extension API it asks (`getAllTools`, `getActiveTools`, `getThinkingLevel`,
`getMcpServers`) comes from those versions' type definitions.

## Mapped

| Contract event | From pi |
| --- | --- |
| `SessionStart` | `session_start`; its session file (`sessionManager.getSessionFile()`) as `transcript_path`; the model, unless pi still names it `unknown` |
| `UserPromptSubmit` | `before_agent_start` (its `prompt`); the thinking level (`getThinkingLevel()`) as `effort`, except in an omp subagent, whose level omp sets after its prompt (asked then, the API answers omp's default): its steps give it |
| `InstructionsLoaded` | `before_agent_start`, when the system prompt changed: the whole prompt in 7000-character parts (so the log keeps it whole), and the instruction files inside it (`<project_instructions path=…>` in pi, `<file path=…>` in omp) as `files`. With it: the tools the model gets (`getAllTools()` filtered by `getActiveTools()`, with description and schema), pi's skills (`systemPromptOptions.skills`), and the MCP servers (pi's `getMcpServers()`; omp names each MCP tool's server). Recorded again when any of them changes |
| `PreToolUse` | `tool_execution_start` |
| `PostToolUse` / `PostToolUseFailure` | `tool_execution_end`, by `isError`; this includes a call blocked, refused or with bad arguments |
| `ModelStep` | `message_end` of an assistant message: tokens from `usage`, the window from `ctx.model.contextWindow`, the tool calls from its `toolCall` blocks, the cost from `usage.cost.total`, the thinking level as `effort` |
| `ModelText` | the same message's `text` and `thinking` blocks |
| `PreCompact` / `PostCompact` | `session_before_compact` / `session_compact` |
| `Stop` | `agent_settled` (`agent_end` may still retry or continue) |
| `SessionEnd` | `session_shutdown` |

The extension also sets `OBSERVER_PARENT_AGENT` / `OBSERVER_PARENT_SESSION` in the agent's process, so a session
started from one of its shell calls (`claude -p`, `codex exec`, another pi) is linked to it. What those variables named when
the extension loaded (the OpenCode, pi or omp session that started this process) is read first, and stays each main
session's parent.

## Passed through as `AgentEvent`

| Event | Why |
| --- | --- |
| `model_select` | No contract event for a model switch; it carries `to_model`, which the server takes as the session's model |
| `thinking_level_select` (pi) | No contract event for a thinking level switch; it carries `effort`, which the server takes as the session's |

## Usage limits

`after_provider_response` gives the usage limits (`limits.js`), which go to `limits/` in the data folder and not to the log.
Only these headers are read; all others are dropped, as they can hold ids and secrets.

| Account | Headers |
| --- | --- |
| Claude | `anthropic-ratelimit-unified-5h-utilization`, `-5h-reset`, `-7d-utilization`, `-7d-reset` |
| ChatGPT | `x-codex-primary-used-percent`, `-window-minutes`, `-reset-at`, and the same for `secondary` |

The names are from omp 19.3.0; the providers do not document them. The event does not come over a WebSocket, which pi can
use for ChatGPT, and some providers give empty headers: then there are no limits.

## Dropped, and why

| What | Why |
| --- | --- |
| `message_end` of user and tool result messages | `UserPromptSubmit` and `PostToolUse` say the same |
| `agent_end` of a main session | Not the end of the turn: `agent_settled` is |
| `before_agent_start` with `reason: revive` (omp) | omp waking a parked subagent, not a new prompt |
| Streaming events (`message_update`, `tool_execution_update`, …) | The finished message and result carry what the dashboard shows |

## The Context view

Read from the agent's own session file (JSONL: a header, then entries linked by `id` / `parentId` into a tree). The
view follows the active branch, from the last entry back to the root, so an abandoned `/tree` branch stays out.
pi's system messages set and patch the system prompt's sections and the tools; replayed in order they give the
prompt and tools as they are now, and a later change shows as an item where it happened. When the file doesn't hold
the prompt, the one the extension recorded (`InstructionsLoaded`) is shown, and so are the tools it recorded when the
file names them only (omp). Skills come from what the extension recorded, or else from the prompt's own list (pi's
`<available_skills>`, omp's `<skills>` lines). An instruction file inside the session's folder is labelled Project.

## Not yet

- `ui_prompt_start` (pi waiting on you) isn't mapped to "needs you".
- macOS is untested, and so are other pi / omp versions (entries this reader doesn't know are skipped, not fatal).
