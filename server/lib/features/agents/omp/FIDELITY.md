# omp: what is kept

omp (oh-my-pi) is pi's fork and loads the same extension: everything in `../pi/FIDELITY.md` holds. What differs:

| What | How |
| --- | --- |
| The system prompt | `before_agent_start` gives it as a list of parts, joined with blank lines. omp's session file keeps only a digest of the main session's prompt, so the Context view shows the one the extension recorded |
| Subagents | The `task` tool runs each in this process, in a session of its own. Its header's `parentSession` (or, for one started without a session file, the first main session in the process) becomes `parents`, so it nests under the session that ran it. Its file sits in a folder named after its parent's file: `<parent>/<task name>.jsonl` |
| The end of a turn | `session_stop` for the main session; `agent_end` without `willContinue` for a subagent, which gets no `session_stop` |
| The tools of a subagent | From its `session_init` entry (its system prompt, tools and type); the main session's tools from the latest `requestControls.tools.active`, by name only |
| Waking a subagent | `before_agent_start` with `reason: revive` is dropped: no new prompt |
