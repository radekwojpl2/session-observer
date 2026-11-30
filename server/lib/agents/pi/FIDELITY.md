# pi: what is kept

How pi's extension events become contract events (`translate.js`). omp uses the same translation; what differs is in
`../omp/FIDELITY.md`. Every recorded event keeps the agent's own as `native` (`{ event, data }`); an assistant
message keeps its fields without its content, which becomes `ModelText` events.

Checked against pi 1.6.0 (`@earendil-works/pi-coding-agent`) and omp 19.1.1 (`@oh-my-pi/pi-coding-agent`): locally
against a fake model server, and on Ubuntu with a real model.

## Mapped

| Contract event | From pi |
| --- | --- |
| `SessionStart` | `session_start`; its session file (`sessionManager.getSessionFile()`) as `transcript_path` |
| `UserPromptSubmit` | `before_agent_start` (its `prompt`) |
| `InstructionsLoaded` | `before_agent_start`, when the system prompt changed: the whole prompt in 7000-character parts (so the log keeps it whole), and the instruction files inside it (`<project_instructions path=…>` in pi, `<file path=…>` in omp) as `files` |
| `PreToolUse` | `tool_execution_start` |
| `PostToolUse` / `PostToolUseFailure` | `tool_execution_end`, by `isError`; this includes a call blocked, refused or with bad arguments |
| `ModelStep` | `message_end` of an assistant message: tokens from `usage`, the window from `ctx.model.contextWindow`, the tool calls from its `toolCall` blocks, the cost from `usage.cost.total` |
| `ModelText` | the same message's `text` and `thinking` blocks |
| `PreCompact` / `PostCompact` | `session_before_compact` / `session_compact` |
| `Stop` | `agent_settled` (`agent_end` may still retry or continue) |
| `SessionEnd` | `session_shutdown` |

The extension also sets `OBSERVER_PARENT_AGENT` / `OBSERVER_PARENT_SESSION` in the agent's process, so a session
started from one of its shell calls (`claude -p`, `codex exec`, another pi) is linked to it.

## Passed through as `AgentEvent`

| Event | Why |
| --- | --- |
| `model_select` | No contract event for a model switch; it carries `to_model`, which the server takes as the session's model |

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
the prompt, the one the extension recorded (`InstructionsLoaded`) is shown.

## Not yet

- `ui_prompt_start` (pi waiting on you) isn't mapped to "needs you".
- macOS is untested, and so are other pi / omp versions (entries this reader doesn't know are skipped, not fatal).
