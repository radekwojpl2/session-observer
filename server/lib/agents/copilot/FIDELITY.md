# GitHub Copilot CLI: what is kept

How Copilot CLI's hook events become contract events (`translate.js`). Every recorded event keeps Copilot's own as
`native` (`{ event, data }`), so nothing that is mapped loses detail.

Checked against GitHub Copilot CLI 1.0.129 on Windows: `copilot -p … --allow-all-tools`, and an interactive session.

## Mapped

| Contract event | From Copilot CLI |
| --- | --- |
| `SessionStart` | `sessionStart`; source `new` becomes `startup`. `transcript_path` is where Copilot keeps the session: `$COPILOT_HOME/session-state/<id>/events.jsonl` |
| `UserPromptSubmit` | `userPromptSubmitted` of the main agent |
| `PreToolUse` | `preToolUse`; `toolCallId` is the call id |
| `PostToolUse` | `postToolUse`; the response is `toolResult.textResultForLlm`. A command that exits with an error is a result too: its text has the exit code |
| `PostToolUseFailure` | `postToolUseFailure` |
| `SubagentStart`, `SubagentStop` | `subagentStart`, `subagentStop` |
| `PreCompact` | `preCompact` |
| `Stop` | `agentStop` of the main agent |
| `Notification` | `notification`; type `permission_prompt` shows that the session needs you |
| `SessionEnd` | `sessionEnd` |
| `ModelStep` | The session file, a `session.usage_record` row: tokens, model, thinking level, window (`maxPromptTokens`), and the cost from Copilot's AI credits ($0.01 each) |
| `Interrupt` | The session file, an `abort` row: you stopped the turn, or refused a call. No hook comes then |
| `ModelText` | The session file, an `assistant.message` row: the text, and the reasoning when it is readable |

A `permission.completed` row of the session file ends the wait for your answer, also when you refuse.

A hook inside a subagent has the subagent's id as `sessionId` and the session's as `parentAgentId`: its events go to
that session, with `agent_id`.

## Passed through as `AgentEvent`

| What | Why it is not mapped |
| --- | --- |
| `permissionRequest` | It comes before Copilot checks its rules, so also for a call that is allowed already (`git log`, or any with `--allow-all-tools`). As `PermissionRequest`, each such call would show as waiting for you |
| `userPromptTransformed` | The prompt with the date and reminders that Copilot adds. It comes with every prompt and repeats it |
| `errorOccurred` | Copilot can go on after it (`recoverable`), so it is not the end of a turn |
| A subagent's `userPromptSubmitted`, `agentStop`, `sessionStart`, `sessionEnd` | The prompt is not yours, and the end is not the session's |

## Dropped, and why

| What | Why |
| --- | --- |
| The hooks Copilot runs from a repository's `.claude/settings.json` | They repeat its own. `COPILOT_HOOK_DEPTH`, which only its hooks have, tells them from Claude Code's (`hookEnv` in `manifest.js`) |

## Not yet

- **The Context view.** The session file has the prompt and the messages; they are not read yet. Context use and its chart work.
- **Usage limits.** Copilot sends none.
- **The session's name.** Copilot keeps it in `workspace.yaml`, beside the session file.
- **A subagent of a subagent.** Its events name only the subagent that started it, so they make a session of their own.
- **Not recorded yet:** a permission question of a subagent.
- **Copilot in VS Code.** It has other field and tool names.

## The hooks run while Copilot waits

Copilot has no hooks that run in the background. Each takes about as long as Node needs to start. `sessionStart` takes
up to about a second more on Windows, to find Copilot's window. After 10 seconds Copilot goes on without the hook.
The command always exits with 0: Copilot denies a tool call when its `preToolUse` hook fails.
