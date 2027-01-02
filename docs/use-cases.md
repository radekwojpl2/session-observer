# Use cases

Each use case gives the goal, the steps, and the views to use. View details: [features.md](features.md).

| Use case | Main views |
| --- | --- |
| [Learn how an agent works](#learn-how-an-agent-works) | Route, Chat, Context |
| [Watch a long task](#watch-a-long-task) | Home, Overview, Route |
| [Find improvements](#find-improvements) | Analyze, Overview, Context |
| [Compare models and agents](#compare-models-and-agents) | Compare, Usage |
| [Monitor cost across agents](#monitor-cost-across-agents) | Usage |
| [Work with many agents](#work-with-many-agents) | Home, Focus, notifications |

## Learn how an agent works

**Goal:** see what the agent reads, does and sends to the model.

~~~mermaid
flowchart LR
  p([Your prompt]) --> r["Route<br/>order of tool calls,<br/>subagents in parallel"]
  r --> c["Chat<br/>replies, thinking,<br/>tool chips"]
  c --> x["Context<br/>system prompt, tools,<br/>skills, instructions"]
  x --> d["Details panel<br/>input and output<br/>of each step"]
~~~

| Step | View | You see |
| --- | --- | --- |
| 1 | Route | Each tool call as a stop. Subagents get their own branch. |
| 2 | Chat | The reply, the thinking text, and the tool calls between them. |
| 3 | Context | What the agent sends to the model: system prompt, tool definitions, `CLAUDE.md` and `AGENTS.md`, skills. |
| 4 | Details | The input and output of each stop. Click a stop or a chip. |

![Route](route.jpg)

## Watch a long task

**Goal:** follow a task of many turns and subagents without reading the terminal.

~~~mermaid
flowchart LR
  h["Home<br/>live window, working"] --> o["Overview<br/>turn bars, context line,<br/>problems"]
  o -->|click a long bar| r["Route<br/>the turn and its subagents"]
  r --> f{Too fast to read?}
  f -->|yes| z["Freeze (p)<br/>new events wait"]
  f -->|no| d[Details panel]
~~~

| Signal | Where | Means |
| --- | --- | --- |
| Tall bar | Overview → Turns | A long turn. Click it to open it. |
| ✕ on a bar | Overview → Turns | The turn had problems. |
| Drop in the line | Overview → Context | A compaction. |
| Many branches | Route | Subagents that run in parallel. |
| `working` | Home → Running | The agent still works. |
| Problems count | Overview → Totals | Error events and refused permissions. |

Use `j` and `k` to go to the next and previous turn.

![Overview](overview.jpg)

## Find improvements

**Goal:** find what made a session slow, costly or wrong, and get changes for it.

~~~mermaid
flowchart LR
  s[Session] --> a["Analyze<br/>pick: whole session,<br/>a compaction or a turn"]
  a -->|copy prompt| ag[Your agent]
  ag -->|reads /api/export| s
  ag -->|sends report| rep["Report on Home<br/>and in Analyze"]
  rep --> fix["Apply a change:<br/>check, rule, skill,<br/>hook, setting"]
  fix --> new[New session]
  new -->|before and after| cmp[Compare]
~~~

The report is a table, ranked by estimated saving. Each row has a type, the change ready to apply, and links to the turns that show the need.

| Type of finding | Example sign in the session |
| --- | --- |
| Pointer, rule | Long searches. A file found late. |
| Check, hook | An error that a type check, lint or test could catch. |
| Token use | A costly step. A file read two times. A large tool output. |
| Friction | You corrected the agent, or waited for a permission. |
| Skill | Steps that will come again. |
| Removal | An instruction that is never needed. |
| Compaction | Context grew more than the next turns needed. |

Look also at:
- **Context:** large system prompt, tool definitions or MCP tools.
- **Overview:** the problems count and the files read most.

The agent gets the session from `/api/export`. Format: [export.md](export.md).

![Context](context.jpg)

## Compare models and agents

**Goal:** give the same task to different models or agents, and compare the results.

~~~mermaid
flowchart LR
  t([Same prompt]) --> a["Session A<br/>model 1"]
  t --> b["Session B<br/>model 2"]
  t --> c["Session C<br/>other agent"]
  a & b & c -->|c key or Compare| cmp["Compare<br/>A is the baseline"]
  cmp --> s["Summary<br/>setup + numbers"]
  cmp --> an["Answers<br/>replies side by side"]
  cmp --> st["Steps<br/>each step, with cost"]
~~~

| Tab | Shows | Read it as |
| --- | --- | --- |
| Summary: setup | Model, thinking level, permission mode, instruction files, skills, MCP servers | Amber edge: not the same as A |
| Summary: numbers | Outcome, working time, cost, tokens, tool calls, failed calls, retries, compactions, files, lines | Green: better than A. Red: worse. |
| Answers | The reply to each prompt | Side by side |
| Steps | Each model step and tool call, with its cost | Side by side |

- Up to 3 sessions, from any agent.
- Use the same prompt and the same start state for each session.
- **Usage** shows cost and tokens for each day by model, for a longer period.
- Compare shows the results side by side. It does not give a score.

![Compare](compare.jpg)

## Monitor cost across agents

**Goal:** see what each agent, model and project costs, and find the sessions that cost the most.

~~~mermaid
flowchart LR
  u["Usage<br/>30 days, Cost"] --> a["Group by Agent<br/>share of each agent"]
  a --> m["Group by Model<br/>which model drives it"]
  m --> p["Group by Project<br/>which project"]
  p --> s["Sessions that<br/>cost the most"]
  s -->|click| o["Overview<br/>of the session"]
  o --> an["Analyze<br/>find savings"]
~~~

| Question | Do |
| --- | --- |
| Which agent costs the most? | Usage → 30 days → Agent → Cost. Read **By agent**. |
| On which days? | Read **Cost per day**. Hover a day for the cost of each agent. |
| Which model or project? | Group by **Model** or **Project**. |
| Which sessions? | **Sessions that cost the most**. Click one to open it. |
| How do two agents compare on one task? | [Compare models and agents](#compare-models-and-agents) |
| Free or subscription models? | Measure **Tokens** in place of **Cost**. |

| Rule | Effect |
| --- | --- |
| Cost is an estimate at API prices. | A subscription pays differently. The estimate still compares agents fairly. |
| OpenCode reports its own cost. | Usage shows that figure as it is. |
| A model has no known price. | Its steps are left out. The total is marked **\***. |
| You want your own prices. | Add them in `prices.json` in the data folder: [guide.md](guide.md#cost-estimates). |
| Days use your time zone. | The view shows the zone under its title. |
| Older days are not loaded at start. | Click **Load sessions before …** to add them. |

![Usage](usage.jpg)

## Work with many agents

**Goal:** run many agents and not switch between terminals to find the one that needs you.

~~~mermaid
flowchart LR
  n["Desktop notification<br/>a session needs you"] --> h["Home<br/>What needs you"]
  h --> w["Running<br/>live window of each agent"]
  w -->|click| f["Focus<br/>its window comes to the front"]
  k["u key<br/>next session that needs you"] --> f
~~~

| Problem | Feature |
| --- | --- |
| Which agent waits for me? | Home → What needs you: permission, question, MCP input |
| I am in another window | Desktop notifications (⚙ Settings → Notify) |
| Which terminal is it in? | Home → Running: live picture or terminal text |
| Bring it to the front | Click the window, or the Focus button (Windows and macOS) |
| Go to the next one | `u`: next session that needs you. `Shift+J` / `Shift+K`: next and previous session. |
| Too many sessions | Agent and Project filters, Search, Pin (`*`) |
| Different agents | One list for Claude Code, Codex, OpenCode, pi, omp and Copilot CLI |

![Home](home.jpg)
