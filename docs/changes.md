# How the Changes view works

Changes shows what one session changed: its commits, its files that are not committed, and their diffs. How to use it: [guide.md](guide.md#see-what-a-session-changed).

Git and the event log each know one half:

- **Git** knows what changed, but not which session or turn did it.
- **The event log** knows which call ran and when, but not the full change. Agents also change files with scripts and shell commands.

## Where the data comes from

~~~mermaid
flowchart LR
  subgraph log["Event log"]
    calls["Edit calls and shell commands<br/>of each session, with their times"]
  end
  subgraph git["Git, read only"]
    commits["Commits: files, parents"]
    work["Files not committed"]
  end
  calls --> turn{{"Turn of each file"}}
  commits --> turn
  calls --> owner{{"Session of each<br/>file not committed"}}
  work --> owner
  owner --> turn
  commits --> lanes["Git graph"]
  turn --> view["Changes view"]
  lanes --> view
~~~

The page asks for the list when you open the view, again while the session works, and every 15 seconds. It asks for a diff only when you pick a file. The server reads git only then.

## Which turn changed a file

Only calls after the previous commit of the file count. An older call did what is already committed.

~~~mermaid
flowchart TD
  start(["A changed file"]) --> edit{{"Does an edit call<br/>name the file?"}}
  edit -->|yes| sure["Turn of the last one"]
  edit -->|no| shell{{"Does a shell command<br/>name the file?"}}
  shell -->|yes| likely["Turn of the last one, <b>likely</b>"]
  shell -->|no| committed{{"Is the file<br/>in a commit?"}}
  committed -->|yes| bycommit["Turn that made the commit, <b>likely</b>"]
  committed -->|no| unknown["<b>turn not known</b>"]
~~~

**likely** means that the log does not say that the call changed the file. The command can also only have read it. For a file that is not committed, a command that ran after the file was written does not count.

## Which session has a file that is not committed

Many sessions can work in one folder. Git has one list of files that are not committed, and does not say who changed them. So each file goes to one session:

~~~mermaid
flowchart TD
  start(["A file that is not committed"]) --> edit{{"Did an edit call of<br/>any session name it?"}}
  edit -->|yes| lastedit["The session with<br/>the last edit call"]
  edit -->|no| shell{{"Did a shell command name it,<br/>before it was written?"}}
  shell -->|yes| lastshell["The session with<br/>the last of these commands"]
  shell -->|no| worked{{"Did a session work in the folder,<br/>before it was written?"}}
  worked -->|yes| lastworked["The session that worked there last<br/><b>turn not known</b>"]
  worked -->|no| nobody["No session"]
~~~

An example, with two sessions in one folder:

~~~mermaid
sequenceDiagram
  participant A as Session A
  participant F as Folder
  participant B as Session B
  A->>F: edits a.js
  B->>F: edits b.js
  A->>F: edits both.js
  B->>F: edits both.js
  A->>F: runs a script that writes docs.md
  B->>F: reads docs.md with cat
  Note over A: Shows a.js and docs.md<br/>2 files not from this session
  Note over B: Shows b.js and both.js<br/>2 files not from this session
~~~

- Both sessions edited `both.js`. B was the last one, so B has it.
- B only read `docs.md` after it was written, so A keeps it.
- A command works in the folder that it goes to with `cd`, or else in the folder that it started in.
- A file that you change by hand goes to the session that worked in the folder last, unless an edit call names it.
- A subagent with a session of its own (OpenCode, omp) shares its files with the session that started it.

## Worktrees

A session can work in more than one git worktree. Each worktree has its own **Not committed** group:

- the first group is the worktree of the session's folder;
- another worktree has a group only when the session worked there and has files in it.

Commits are shared by all worktrees, so a commit stays in the list after its worktree is removed.

## The git graph

The graph has only the commits of the session, newest at the top. Each branch has a colour, and its name is at its newest commit.

**Git graph** above the list collapses the list to the left, so the diff gets more width. The graph, the start of each commit message and the names of the open commit's files stay, and you can still click them. Point at a commit or a file to see its full name. Click **Git graph** again to expand the list. In a narrow window the list is above the diff, and collapses to the first few commits. The dashboard remembers your choice.

| In the graph | Means |
| --- | --- |
| Full dot | A commit |
| Hollow dot | The files that are not committed |
| Solid line | Goes down to the parent of the commit |
| Dashed line | Goes to the next commit of the same branch. Commits that are not from this session are in between, or the history was rewritten (a rebase, an amend). |
| Two lines into one dot | Two commits have the same parent: a branch starts there |
| Two lines out of one dot | A merge |

For example, branch `two` starts from the first commit of branch `one`:

~~~text
● c   two   add tests
│ ● b one   fix the parser
│ │
├─╯
● a         start the parser
~~~

## What it does not do

- It only reads. It does not stage, commit, discard or edit.
- The server answers only for the commits of the session, the files in them, and the files that are not committed in the worktrees where the session worked.
- Git runs no program that the repository's own config names: no external diff, text conversion, filter, hook or file monitor.
- Files that usually hold secrets show their name, but not their content.
- Only images have a preview, up to 5 MB each. The server knows an image by how its content starts, not by its name. Other binary files show only their size.
- A preview is large, so the page reads it again only when the file changes. Each binary file not committed has a stamp in the list: its size, when it was written, and the commit it is compared with.

## Where the code is

| Part | File |
| --- | --- |
| Requests | `server/lib/features/changes/changes-endpoints.js` |
| Commits, the owner of a file, worktrees | `server/lib/features/changes/changes-service.js` |
| Git commands | `server/lib/features/changes/changes-repository.js` |
| Which binary files are images | `server/lib/features/changes/image-type.js` |
| The call that changed a file | `server/lib/features/changes/file-turns.js`, `shell-paths.js` |
| The files an edit call names, for each agent | `editedFilesOf` in `server/lib/agents/registry.js` |
| Page | `server/dashboard/features/changes/` (`graph.js` draws the graph) |
