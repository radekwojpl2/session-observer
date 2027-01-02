# GitHub Copilot CLI: what is kept

How Copilot CLI's hook events become contract events (`translate.js`). Every recorded event keeps Copilot's own as
`native` (`{ event, data }`), so nothing that is mapped loses detail.

Checked against GitHub Copilot CLI 1.0.129 on Windows: `copilot -p … --allow-all-tools`, and an interactive session.

## Mapped

| Contract event | From Copilot CLI |
| --- | --- |
| `SessionStart` | `sessionStart`; source `new` becomes `startup`. `transcript_path` is where Copilot keeps the session: `$COPILOT_HOME/session-state/<id>/events.jsonl` |
| `UserPromptSubmit` | `userPromptSubmitted` of the main agent |
| `PreToolUse` | `preToolUse`; `toolCallId` is the call id. The tool `skill` becomes `Skill`, and a tool of an MCP server `mcp__<server>__<tool>`: the session file names the server. A `task` call gets `subagent_type` and `run_in_background` |
| `PostToolUse` | `postToolUse`; the response is `toolResult.textResultForLlm`. A command that exits with an error is a result too: its text has the exit code |
| `PostToolUseFailure` | `postToolUseFailure` |
| `SubagentStart`, `SubagentStop` | `subagentStart`, `subagentStop` |
| `PreCompact` | `preCompact` |
| `Stop` | `agentStop` of the main agent |
| `PostCompact` | The session file, a `session.compaction_complete` row: the summary, and the tokens before and after. No hook comes |
| `PermissionDenied` | The session file, a `permission.completed` row that is not an approval, or a `tool.execution_complete` row with the code `denied`. No hook comes |
| `StopFailure` | The session file, a `session.error` row, or `subagent.failed` for a subagent |
| `PostModelSwitch` | The session file, a `session.model_change` row that names the model before |
| `Notification` | `notification`; type `permission_prompt` shows that the session needs you |
| `SessionEnd` | `sessionEnd` |
| `ModelStep` | The session file, a `session.usage_record` row: tokens, model, thinking level, window (`maxPromptTokens`), and the cost from Copilot's AI credits ($0.01 each) |
| `Interrupt` | The session file, an `abort` row: you stopped the turn, or refused a call. No hook comes then |
| `ModelText` | The session file, an `assistant.message` row: the text, and the reasoning when it is readable |

A `permission.completed` row of the session file ends the wait for your answer, also when you refuse.

A hook inside a subagent has the subagent's id as `sessionId` and the session's as `parentAgentId`: its events go to
that session, with `agent_id`. A subagent that another subagent started names only that one: the hook finds the session
whose file has its id.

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

## Read from Copilot's files and programs

| What | Where |
| --- | --- |
| The Context view | The session file: the system prompt, instruction files, skills, subagent types, deferred tools, the conversation and its compactions. Copilot names its tools there, with the size of all their definitions, but not the definitions |
| The session's name | `name` in `workspace.yaml`, beside the session file |
| Usage limits | `account.getQuota` of `copilot --headless --stdio`, only when you click **Read now**. `completions` is left out: it is for editors |

## Not supported

- **A reply you took back with `/rewind`.** Copilot removes it from its file. The prompt stays in the log, but after a restart of the server its reply is gone.
- **Copilot in VS Code.** It has other field and tool names.
- **Not recorded yet:** a permission question of a subagent, a turn that fails after it started, and a change of the model. The last two follow the types of GitHub's Copilot SDK.

## The hooks run while Copilot waits

Copilot has no hooks that run in the background. Each takes about as long as Node needs to start. `sessionStart` takes
up to about a second more on Windows, to find Copilot's window. After 10 seconds Copilot goes on without the hook.
The command always exits with 0: Copilot denies a tool call when its `preToolUse` hook fails.
