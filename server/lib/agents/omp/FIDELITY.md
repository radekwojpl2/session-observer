# omp: what is kept

omp (oh-my-pi) is pi's fork and loads the same extension: everything in `../pi/FIDELITY.md` holds. What differs:

| What | How |
| --- | --- |
| The system prompt | `before_agent_start` gives it as a list of parts, joined with blank lines. omp's session file keeps only a digest of the main session's prompt, so the Context view shows the one the extension recorded |
| Subagents | The `task` tool runs each in this process, in a session of its own. Its file sits in a folder named after its parent's file, `<parent>/<task name>.jsonl`, and its header's `parentSession` names that file; one started without a session file runs under `/tmp/omp-task-*/`, and its parent is the latest main session in the process. That parent becomes `parents`, so it nests under the session that ran it. A `parentSession` alone (a /fork, a branch, a session continued in a new file) is a main session |
| The end of a turn | `session_stop` for the main session; `agent_end` without `willContinue` for a subagent, which gets no `session_stop` |
| Tools | A subagent's from its `session_init` entry (its system prompt, tools and type). The main session's file names them only (`requestControls.tools.active`), so the Context view shows the ones the extension recorded, with description and schema |
| Skills and MCP | Skills are listed in the prompt as `- name: description` lines inside `<skills>`; MCP tools name their server (`mcpServerName`). omp has no thinking level switch event: the level is read on each prompt and step (a subagent's on its steps only: on its prompt omp still answers its default) |
| Subagent names | The subagent's name (its file's, `<task name>.jsonl`) is its `SessionStart`'s `agent_type`; the dashboard names the session by it, and its parent counts each session its `task` call started as a subagent |
| Edits | omp 19.3's `edit` takes one `input`, a hashline patch: `[path#TAG]` over each file's `PUT` / `CUT` / `REM` / `MV` ops, its new lines as `+` rows. The dashboard reads the files from those headers and the lines a `PUT N.=M` / `CUT N.=M` range replaces; pi's `edit`, of the same name, takes `path` and `edits` of `oldText` / `newText`. `ast_edit` takes `ops` and `paths`: files, folders or patterns, of which only the files can be told |
| Waking a subagent | `before_agent_start` with `reason: revive` is dropped: no new prompt |
