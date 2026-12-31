'use strict';
// Session Observer dashboard — Compare, the model: the sessions compared (up to COMPARE_MAX, the first is the
// baseline the others are measured against), their events (loaded apart from the scope's), and what is measured.
// Use it to see whether a run of the same task did better than the one before, or how agents did on the same task.
const COMPARE_MAX = 3;
const COMPARE_LETTERS = ['A', 'B', 'C'];
const COMPARE_RELOAD_MS = 2000; // a compared session that is working reloads its events at most this often

/** @type {string[]} */
let compareIds = [];               // the compared session ids, the baseline first
let compareWide = false;           // Compare takes the whole window: the sessions list and filters are hidden
const COMPARE_TABS = ['summary', 'answers', 'steps', 'changes'];
let compareTab = 'summary';        // what Compare shows under the sessions: the numbers, the answers, the steps, or what git has
/** @type {Map<string, ComparedEntry>} */
const compareData = new Map();     // session id → { measure, events, loading, stale, timer, loadedAt }
/** @type {CompareDrill | null} */
let compareDrill = null;           // the step whose details show under the comparison: { sessionId, seq }

// ---- which sessions are compared: kept in the address (?compare=a,b) and in the browser, so a reload keeps them
function loadCompareSelection() {
  const fromAddress = new URLSearchParams(location.search).get('compare');
  const saved = fromAddress ?? storage.get(SETTING_KEYS.compare, '');
  compareIds = [...new Set(String(saved).split(',').filter(Boolean))].slice(0, COMPARE_MAX);
  compareWide = storage.get(SETTING_KEYS.compareWide, '') === '1';
  compareDifferencesOnly = storage.get(SETTING_KEYS.compareDiffOnly, '') === '1';
  const tab = storage.get(SETTING_KEYS.compareTab, 'summary');
  compareTab = COMPARE_TABS.includes(tab) ? tab : 'summary';
}

/** @param {string} tab */
function setCompareTab(tab) {
  if (!COMPARE_TABS.includes(tab)) return;
  compareTab = tab;
  storage.set(SETTING_KEYS.compareTab, tab);
}

/** @param {boolean} isWide */
function setCompareWide(isWide) {
  compareWide = isWide;
  storage.set(SETTING_KEYS.compareWide, isWide ? '1' : '');
}

// the compared sessions that are loaded, in order (a session from an older day stays chosen until it is loaded)
const comparedSessions = () => /** @type {DashboardSession[]} */ (compareIds.map(id => state.sessions.get(id)).filter(Boolean));
/** @param {string} id */
const compareSlotOf = id => comparedSessions().findIndex(session => session.id === id); // 0 = A, -1 = not compared
const isCompareFull = () => comparedSessions().length >= COMPARE_MAX;

/** @param {string[]} ids */
function setCompareIds(ids) {
  compareIds = [...new Set(ids)].slice(0, COMPARE_MAX);
  storage.set(SETTING_KEYS.compare, compareIds.join(','));
  try {
    const address = new URL(location.href);
    if (compareIds.length) address.searchParams.set('compare', compareIds.join(','));
    else address.searchParams.delete('compare');
    history.replaceState(history.state, '', address.pathname + address.search + address.hash);
  } catch { /* ignore */ }
  for (const [id, entry] of compareData) {
    if (compareIds.includes(id)) continue;
    clearTimeout(entry.timer);
    compareData.delete(id);
  }
  if (compareDrill && !compareIds.includes(compareDrill.sessionId)) compareDrill = null;
  scheduleRender('sessions');
  markViewDirty();
}

// the chosen sessions that are not loaded: from an older day, or no longer in the log
const missingCompareIds = () => compareIds.filter(id => !state.sessions.has(id));

// in or out of the comparison; when there is no room, the sessions that are not loaded give their places up
/** @param {string} id */
function toggleCompared(id) {
  if (compareIds.includes(id)) return setCompareIds(compareIds.filter(other => other !== id));
  const kept = compareIds.length < COMPARE_MAX ? compareIds : compareIds.filter(other => state.sessions.has(other));
  if (kept.length < COMPARE_MAX) setCompareIds([...kept, id]);
}

/** @param {string} id */
const uncompareSession = id => { if (compareIds.includes(id)) setCompareIds(compareIds.filter(other => other !== id)); };
/** @param {string} id */
const makeCompareBaseline = id => setCompareIds([id, ...compareIds.filter(other => other !== id)]);
// every session out at once, a chosen one not loaded yet too
const clearCompared = () => setCompareIds([]);

// the add menu's filters: a folder, an agent, a model ('' = any)
/** @type {Record<string, string>} */
const comparePickerFilter = { cwd: '', agent: '', model: '' };
/** @param {DashboardSession[]} sessions */
const comparePickerCandidates = sessions => sessions.filter(session =>
  (!comparePickerFilter.cwd || session.cwd === comparePickerFilter.cwd)
  && (!comparePickerFilter.agent || (session.agent || DEFAULT_AGENT) === comparePickerFilter.agent)
  && (!comparePickerFilter.model || session.model === comparePickerFilter.model));

// ---- each compared session's events, loaded on their own (the page's events are the scope's)
/**
 * @param {DashboardEvent} a
 * @param {DashboardEvent} b
 */
const byEventOrder = (a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.seq - b.seq);

/** @param {string} id */
function requestCompareLoad(id) {
  const entry = compareData.get(id) || {};
  compareData.set(id, entry);
  if (entry.loading || entry.timer) return;
  const wait = Math.max(0, (entry.loadedAt || 0) + COMPARE_RELOAD_MS - Date.now());
  entry.timer = setTimeout(() => {
    entry.timer = undefined;
    void loadCompareEvents(id, entry);
  }, wait);
}

/**
 * @param {string} id
 * @param {ComparedEntry} entry
 */
async function loadCompareEvents(id, entry) {
  entry.loading = true;
  entry.stale = false;
  try {
    const { answer } = await askServer('GET /api/events', { session: id });
    if (answer) {
      // secrets in commands, outputs and prompts are hidden before anything is measured or shown (building-blocks/redact.js)
      const events = asDashboardEvents(answer);
      entry.events = /** @type {DashboardEvent[]} */ (redactValue(events.sort(byEventOrder)));
      entry.measure = measureSessionEvents(entry.events, state.sessions.get(id)?.cwd);
    }
    entry.failed = !answer;
  } catch { entry.failed = true; /* server down: the last measure stays */ }
  entry.loading = false;
  entry.loadedAt = Date.now();
  if (compareData.get(id) !== entry) return; // taken out of the comparison meanwhile
  if (entry.stale && state.view === 'compare') requestCompareLoad(id);
  markViewDirty();
}

// a live event of a compared session: its measure is out of date (reloaded now when Compare is shown, else when it is)
/** @param {DashboardEvent} event */
function noteComparedEvent(event) {
  const entry = compareData.get(event.session_id);
  if (!entry) return;
  entry.stale = true;
  if (state.view === 'compare') requestCompareLoad(event.session_id);
}

// asks again for the events that could not be loaded: a session's (Retry), or every one's (the server is back)
/** @param {string} [id] */
function retryCompareLoads(id) {
  for (const [key, entry] of compareData) {
    if (!entry.failed || (id && key !== id)) continue;
    entry.failed = false;
    entry.stale = true;
  }
  markViewDirty();
}

// another server process numbers the events anew: all are loaded again, and the open step (kept by its number) closes
function reloadComparedEvents() {
  for (const entry of compareData.values()) entry.stale = true;
  compareDrill = null;
  markViewDirty();
}

/** @param {string} id */
const hasCompareLoadFailed = id => !!compareData.get(id)?.failed;
// some session's events are still to come (not: they could not be loaded)
/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
const isCompareLoading = (sessions, measures) => sessions.some((session, index) => !measures[index] && !hasCompareLoadFailed(session.id));

// the session's measure, or null while it loads; asks for its events when they are missing or out of date
/** @param {string} id */
function compareMeasureOf(id) {
  const entry = compareData.get(id);
  if (!entry || entry.stale) requestCompareLoad(id);
  return entry?.measure || null;
}

// a path inside the folder as a path from it ("src/app.ts"), with / between its parts; any other path as it is
/**
 * @param {unknown} filePath
 * @param {string | null | undefined} folder
 */
function pathInFolder(filePath, folder) {
  const path = String(filePath).replace(/\\/g, '/'), root = String(folder || '').replace(/\\/g, '/').replace(/\/+$/, '');
  return root && path.toLowerCase().startsWith(root.toLowerCase() + '/') ? path.slice(root.length + 1) : path;
}

// Every step of a turn, in order: model steps (with what each cost), what the model wrote or thought, tool calls
// (with their argument, how long they took and whether they failed) and subagent starts; each with its tool group,
// and whether it ran inside a subagent. stopCount: the steps the route strip draws (all but the model's text).
const COMPARE_ARGUMENT_MAX = 400;
const COMPARE_STEP_TEXT_MAX = 1500;
const FAILED_CALL_EVENTS = new Set(['PostToolUseFailure', 'PermissionDenied']);
/** @type {Record<string, string>} */
const STEP_KINDS = { ModelStep: 'step', ModelText: 'text', PreToolUse: 'tool', SubagentStart: 'subagent', PreCompact: 'compact', PostCompact: 'compact' };

// what a command does, without the folder change and the variables before it: commands of one session often start with
// the same ones, and a line shows only its start. In Bash, cmd and PowerShell; a variable whose value runs a command stays
const FOLDER_CHANGE = /(?:cd(?:\s+\/d)?|Set-Location(?:\s+-(?:Literal)?Path)?)\s+(?:"[^"]*"|'[^']*'|[^\s"';&|]+)/;
const VARIABLE_VALUE = /(?:"(?:[^"`$]|\$(?!\())*"|'[^']*'|(?:[^\s"'`;&|$()]|\$(?!\())*)/;
const VARIABLES = new RegExp(`(?:export\\s+)?[a-z_]\\w*=${VARIABLE_VALUE.source}(?:[ \\t]+[a-z_]\\w*=${VARIABLE_VALUE.source})*|\\$(?:env:)?\\w+\\s*=\\s*${VARIABLE_VALUE.source}`);
const LEADS_UP = new RegExp(`^\\s*(?:${FOLDER_CHANGE.source}|${VARIABLES.source})\\s*(?:&&|;|\\n)\\s*`, 'i');
/** @param {string} command */
function commandWithoutLead(command) {
  let rest = command;
  while (LEADS_UP.test(rest)) rest = rest.replace(LEADS_UP, '');
  return rest.trim() || command;
}

/** @type {(kind: string, event: DashboardEvent, folder: string | null | undefined) => CompareStop} */
function newStop(kind, event, folder) {
  const data = event.data || {};
  /** @type {CompareStop} */
  const stop = {
    kind, seq: event.seq, sub: data.agent_id != null && kind !== 'subagent', failed: false, ms: null,
    group: kind === 'tool' ? toolGroupOfEvent(event) || 'other' : kind === 'subagent' ? 'agents' : kind === 'compact' ? 'context' : 'model',
    tool: '', argument: '', label: '', isPath: false, text: '', thinking: false, cost: null,
    compaction: null, again: false, // a compaction's numbers; a call that reads again a file the agent had before one
  };
  if (kind === 'tool') {
    stop.tool = toolDisplayName(data.tool_name);
    const argument = String(toolArgument(data) || '');
    // a file is named from the session's folder, as in the Files card
    stop.isPath = FILE_TOOLS.has(data.tool_name) && argument !== '' && argument === String(data.tool_input?.file_path ?? data.tool_input?.path ?? '');
    stop.argument = (FILE_TOOLS.has(data.tool_name) ? pathInFolder(argument, folder) : argument).slice(0, COMPARE_ARGUMENT_MAX);
    const description = data.tool_input?.description;
    stop.label = !COMMAND_TOOLS.has(data.tool_name) ? stop.argument
      : typeof description === 'string' && description.trim() ? description.trim().slice(0, COMPARE_ARGUMENT_MAX)
        : commandWithoutLead(argument).slice(0, COMPARE_ARGUMENT_MAX);
  } else if (kind === 'subagent') {
    stop.tool = data.agent_type || '';
  } else if (kind === 'text') {
    stop.text = String(data.text || '').slice(0, COMPARE_STEP_TEXT_MAX);
    stop.thinking = data.kind === 'thinking';
  } else {
    stop.cost = Number.isFinite(event.cost_usd) ? /** @type {number} */ (event.cost_usd) : null;
  }
  return stop;
}

// compacted: compactionsOfSession's result, so a compaction is a stop with its numbers and a call that reads a file again
// after one is marked
/**
 * @param {DashboardTurn} turn
 * @param {string | null | undefined} folder
 * @param {Pick<CompactedSession, 'bySeq' | 'againSeqs'>} [compacted]
 */
function routeStopsOfTurn(turn, folder, compacted = { bySeq: new Map(), againSeqs: new Set() }) {
  const /** @type {CompareStop[]} */ stops = [], /** @type {Map<string, CompareStop>} */ stopByCall = new Map();
  for (const event of turn.events) {
    const data = event.data || {};
    const call = data.tool_use_id && stopByCall.get(data.tool_use_id);
    if (call && (event.event === 'PostToolUse' || event.event === 'PostToolUseFailure') && event.duration_ms != null) call.ms = event.duration_ms;
    if (call && FAILED_CALL_EVENTS.has(event.event)) call.failed = true;
    const kind = STEP_KINDS[event.event];
    if (!kind || (kind === 'text' && !String(data.text || '').trim())) continue;
    // a compaction is one stop, at its PreCompact (or its PostCompact, when the agent sends only that)
    if (kind === 'compact' && !compacted.bySeq.has(event.seq)) continue;
    const stop = newStop(kind, event, folder);
    if (kind === 'compact') stop.compaction = compacted.bySeq.get(event.seq) || null;
    stop.again = compacted.againSeqs.has(event.seq);
    stops.push(stop);
    if (kind === 'tool' && data.tool_use_id) stopByCall.set(data.tool_use_id, stop);
  }
  return { stops, stopCount: stops.filter(stop => stop.kind !== 'text' && stop.kind !== 'compact').length };
}

// what the model replied to a turn: its final reply (the Stop event's), else the last text the main agent wrote
/** @param {DashboardTurn} turn */
function answerOfTurn(turn) {
  if (turn.answer) return String(turn.answer);
  const said = turn.events.filter(event => event.event === 'ModelText' && event.data?.kind !== 'thinking' && event.data?.agent_id == null && !event.data?.subagent);
  return said.length ? String(said[said.length - 1].data.text || '') : '';
}

// what a turn's model steps cost (each step's cost_usd, set by the server); null when none of them has a price
/** @param {DashboardTurn} turn */
function costOfTurn(turn) {
  const costs = turn.events.filter(event => event.event === 'ModelStep' && Number.isFinite(event.cost_usd)).map(event => /** @type {number} */ (event.cost_usd));
  return costs.length ? costs.reduce((total, cost) => total + cost, 0) : null;
}
// some of its model steps have a price and some have none: its cost is at least that much
/** @param {DashboardTurn} turn */
const isTurnCostPartial = turn => costOfTurn(turn) !== null && turn.events.some(event => event.event === 'ModelStep' && !Number.isFinite(event.cost_usd));

// The files a shell command reads: the file arguments of cat, head, tail, sed -n, Get-Content and the like (agents
// such as Codex read only this way). A search (grep, rg) or a command that writes is not a read of a file.
const READ_PROGRAMS = new Set(['cat', 'head', 'tail', 'less', 'more', 'nl', 'bat', 'sed', 'awk', 'wc', 'type', 'get-content', 'gc']);
const SCRIPT_FIRST = new Set(['sed', 'awk']); // their first argument is a script, not a file
const SHELL_WORD = /(?:"[^"]*"|'[^']*'|[^\s"'])+/g;
/** @param {string} word */
const looksLikeFile = word => !/^[-<>&|$]|^\d|^\/dev\/|^nul$/i.test(word) && !/[*?{}]|\$\(/.test(word) && (/[\\/]/.test(word) || /\.[A-Za-z0-9]{1,8}$/.test(word));

// a command given as words: a shell running a script (["bash", "-lc", "cat a.txt"]) is that script
const SHELL_PROGRAMS = /^(?:ba|z|da)?sh$|^pwsh$|^powershell$|^cmd$/i;
/** @param {unknown} command */
const commandLineOf = command => (!Array.isArray(command) ? String(command || '')
  : command.length > 2 && SHELL_PROGRAMS.test(baseName(command[0]).replace(/\.exe$/i, '')) ? String(command[command.length - 1]) : command.join(' '));

/** @param {unknown} command */
function filesReadByCommand(command) {
  /** @type {string[]} */
  const files = [], commandLine = commandLineOf(command);
  for (const part of splitShellCommands(commandLine)) {
    const program = baseName(programOfCommand(part)).toLowerCase().replace(/\.exe$/, '');
    if (!READ_PROGRAMS.has(program) || (program === 'sed' && /\s-i\b/.test(part))) continue;
    const words = (part.match(SHELL_WORD) || []).map(word => word.replace(/^["']|["']$/g, ''));
    const arguments_ = words.slice(words.findIndex(word => baseName(word).toLowerCase().replace(/\.exe$/, '') === program) + 1);
    const positional = arguments_.filter(word => !word.startsWith('-'));
    files.push(...positional.slice(SCRIPT_FIRST.has(program) ? 1 : 0).filter(looksLikeFile));
  }
  return files;
}

// ---- how a session's work went, from its events: the time it waited on you and how often it asked (permissions,
// questions, MCP servers asking), failed calls and retries (a failed call followed by another call to the same tool,
// from the same agent), the lines its edits added and removed, and each tool's calls and failures. Compactions: compactionsOfSession.
/** @param {DashboardEvent} event */
const eventMs = event => Date.parse(event.ts);
/** @param {DashboardEvent} event */
const agentOfStep = event => event.data?.agent_id ?? '';

// the lines an edit adds and removes: the lines that differ once the lines both texts start and end with are left out
/**
 * @param {unknown} before
 * @param {unknown} after
 */
function changedLines(before, after) {
  const old = before ? String(before).split('\n') : [], now = after ? String(after).split('\n') : [];
  let start = 0;
  while (start < old.length && start < now.length && old[start] === now[start]) start++;
  let end = 0;
  while (end < old.length - start && end < now.length - start && old[old.length - 1 - end] === now[now.length - 1 - end]) end++;
  return { added: now.length - start - end, removed: old.length - start - end };
}

// the lines a hashline patch's ranges replace or cut ("PUT 3.=5:", "CUT 3.=5"); a block op's size isn't in the patch
const HASHLINE_RANGE = /^(?:PUT|CUT) (\d+)\.=(\d+)/;
/** @param {string} line */
const rangeLines = line => { const range = line.match(HASHLINE_RANGE); return range ? Math.max(0, Number(range[2]) - Number(range[1]) + 1) : 0; };

// the lines a file tool's call adds and removes (Write: every line it writes; a patch: its + and − lines, or the lines
// a hashline patch's ranges replace; text replacements: the lines each changes), or null
/**
 * @param {string | null | undefined} tool
 * @param {ToolInput | null | undefined} input
 */
function linesOfCall(tool, input) {
  if (!input) return null;
  if (isPatchCall(tool, input)) {
    const lines = patchTextOf(input).split(/\r?\n/);
    const removed = isHashlinePatch(input) ? lines.reduce((sum, line) => sum + rangeLines(line), 0) : lines.filter(line => /^-(?!-- )/.test(line)).length;
    return { added: lines.filter(line => /^\+(?!\+\+ )/.test(line)).length, removed };
  }
  const edits = textEditsOf(input);
  if (edits) {
    return edits.map(one => changedLines(one.before, one.after)).reduce((sum, one) => ({ added: sum.added + one.added, removed: sum.removed + one.removed }), { added: 0, removed: 0 });
  }
  if (EDIT_TOOLS.has(tool) && input.content != null) return { added: String(input.content).split('\n').length, removed: 0 };
  return null;
}

// a time it waited on you, from start to end (ms)
/**
 * @param {MeasuredWork} work
 * @param {number} start
 * @param {number} end
 */
function addWait(work, start, end) {
  if (end <= start) return;
  work.waits.push({ start, end });
}

// how much of the time from start to end it waited on you (waits at the same time count once)
/**
 * @param {MeasuredWork['waits']} waits
 * @param {number} start
 * @param {number} end
 */
function waitedWithin(waits, start, end) {
  let total = 0, counted = start;
  for (const wait of [...waits].sort((a, b) => a.start - b.start)) {
    const from = Math.max(wait.start, counted), to = Math.min(wait.end, end);
    if (to <= from) continue;
    total += to - from;
    counted = to;
  }
  return total;
}

// these come while a permission still waits for you: they do not end the wait
const PASSIVE_EVENTS = new Set(['Notification', 'MessageDisplay']);
// a question you dismiss gets no result: its wait ends with one of these
const TURN_END_EVENTS = new Set(['Interrupt', 'Stop', 'StopFailure', 'UserPromptSubmit', 'SessionEnd']);

/** @param {DashboardEvent[]} events */
function measureWork(events) {
  /** @type {MeasuredWork} */
  const work = { waits: [], interventions: 0, failedCalls: 0, retries: 0, linesAdded: 0, linesRemoved: 0, tools: {} };
  const /** @type {Map<string, DashboardEvent>} */ questionsAsked = new Map(), failedToolByAgent = new Map();
  /** @param {string} name */
  const toolStats = name => (work.tools[name] ??= { calls: 0, failed: 0 });
  /** @type {(callId: string | null | undefined, end: DashboardEvent) => void} */
  const endQuestion = (callId, end) => {
    const question = callId && questionsAsked.get(callId);
    if (!question) return;
    addWait(work, eventMs(question), eventMs(end));
    questionsAsked.delete(callId);
  };
  events.forEach((event, index) => {
    const data = event.data || {}, tool = data.tool_name;
    if (TURN_END_EVENTS.has(event.event)) {
      for (const [callId, question] of questionsAsked) if (agentOfStep(question) === agentOfStep(event)) endQuestion(callId, event);
    }
    if (event.event === 'PermissionDenied') {
      endQuestion(data.tool_use_id, event);
      work.failedCalls++; // as in Steps, where a denied call is a failed step
      if (tool) toolStats(toolDisplayName(tool)).failed++;
    }
    if (event.event === 'PermissionRequest' && QUESTION_TOOLS.has(tool)) return; // a question asks once: its call counts
    if (event.event === 'PermissionRequest' || event.event === 'Elicitation') {
      work.interventions++;
      // it waits until the agent that asked does anything next
      const next = events.slice(index + 1).find(other => agentOfStep(other) === agentOfStep(event) && !PASSIVE_EVENTS.has(other.event));
      if (next) addWait(work, eventMs(event), eventMs(next));
    } else if (event.event === 'PreToolUse' && tool) {
      toolStats(toolDisplayName(tool)).calls++;
      if (failedToolByAgent.get(agentOfStep(event)) === tool) work.retries++;
      failedToolByAgent.delete(agentOfStep(event));
      if (QUESTION_TOOLS.has(tool)) {
        work.interventions++;
        if (data.tool_use_id) questionsAsked.set(data.tool_use_id, event);
      }
      const lines = EDIT_TOOLS.has(tool) || isPatchCall(tool, data.tool_input) ? linesOfCall(tool, data.tool_input) : null;
      if (lines) { work.linesAdded += lines.added; work.linesRemoved += lines.removed; }
    } else if (event.event === 'PostToolUse' || event.event === 'PostToolUseFailure') {
      endQuestion(data.tool_use_id, event);
      if (event.event === 'PostToolUseFailure' && !data.is_interrupt) {
        work.failedCalls++;
        if (tool) { toolStats(toolDisplayName(tool)).failed++; failedToolByAgent.set(agentOfStep(event), tool); }
      }
    }
  });
  return work;
}

// ---- what each compaction of the main agent's context cost and freed (a subagent works in a context of its own, so its
// events are left out). Context before: the agent's own count (tokens_before), else the main agent's last model step
// before it; after: the main agent's first model step after it. Read again: a file read or edited since the compaction
// before it and read again after it (until the next one): what the summary did not keep.
/**
 * @param {string | null | undefined} tool
 * @param {ToolInput | null | undefined} input
 */
function filesReadBy(tool, input) {
  if (COMMAND_TOOLS.has(tool)) return filesReadByCommand(input?.command);
  return READ_TOOLS.has(tool) ? filesOfToolCall(tool, input) : [];
}

/** @type {(events: DashboardEvent[], folder: string | null | undefined) => CompactedSession} */
function compactionsOfSession(events, folder) {
  const /** @type {MeasuredCompaction[]} */ list = [], bySeq = new Map(), againSeqs = new Set(), abandoned = abandonedCompactions(events);
  let /** @type {MeasuredCompaction | null} */ open = null, /** @type {MeasuredCompaction | null} */ latest = null;
  let /** @type {number | null} */ lastContext = null, /** @type {Set<string>} */ known = new Set(); // known: the files read or edited since the last compaction
  for (const event of events) {
    const data = event.data || {};
    if (data.agent_id != null || data.subagent) continue;
    if (abandoned.has(event.seq)) continue; // a PreCompact no compaction came of
    if (event.event === 'PreCompact' || (event.event === 'PostCompact' && !open)) {
      latest = open = { seq: event.seq, ts: event.ts, trigger: data.trigger || null, ms: null, before: data.tokens_before ?? lastContext, after: null, known, readAgain: new Set() };
      known = new Set();
      list.push(open);
      bySeq.set(event.seq, open);
    }
    if (event.event === 'PostCompact' && open) {
      if (open.seq !== event.seq) open.ms = Math.max(0, eventMs(event) - Date.parse(open.ts));
      open.trigger ??= data.trigger || null;
      if (data.tokens_before) open.before = data.tokens_before;
      open = null;
    }
    if (event.event === 'ModelStep' && data.tokens?.context) {
      if (latest && !open && latest.after == null) latest.after = data.tokens.context;
      lastContext = data.tokens.context;
    }
    if (event.event !== 'PreToolUse') continue;
    const tool = data.tool_name, input = data.tool_input || {};
    for (const filePath of filesReadBy(tool, input).map(one => pathInFolder(one, folder))) {
      if (latest && !open && latest.known?.has(filePath)) {
        latest.readAgain.add(filePath);
        againSeqs.add(event.seq);
      }
      known.add(filePath);
    }
    if (EDIT_TOOLS.has(tool)) for (const filePath of filesOfToolCall(tool, input)) known.add(pathInFolder(filePath, folder));
  }
  for (const compaction of list) delete compaction.known;
  return { list, bySeq, againSeqs };
}

// The context at each model step of the main agent, in the order of the events (their seqs have another: a model step
// comes later to the log than the calls around it)
/**
 * @param {DashboardEvent[]} events
 * @param {DashboardTurn[]} turns
 * @param {CompactedSession['bySeq']} compactionBySeq
 * @returns {ContextGrowth}
 */
function contextGrowthOf(events, turns, compactionBySeq) {
  const turnIndexBySeq = new Map(turns.flatMap((turn, index) => turn.events.map(event => /** @type {const} */ ([event.seq, index]))));
  /** @type {ContextGrowthPoint[]} */
  const points = [];
  let turnIndex = -1, /** @type {number | null} */ callSeq = null, /** @type {MeasuredCompaction[]} */ compactions = [];
  for (const event of events) {
    const data = event.data || {};
    if (data.agent_id != null || data.subagent) continue; // (it can be of an older turn)
    const index = turnIndexBySeq.get(event.seq) ?? turnIndex;
    if (index !== turnIndex) callSeq = null; // a prompt came between
    turnIndex = index;
    const compaction = compactionBySeq.get(event.seq);
    if (compaction) compactions.push(compaction);
    if (event.event === 'PreToolUse') callSeq ??= event.seq;
    if (event.event !== 'ModelStep' || !data.tokens?.context) continue;
    points.push({ tokens: data.tokens.context, turnIndex, compactions, callSeq });
    callSeq = null;
    compactions = [];
  }
  return { points, compactionsAfter: compactions };
}

// the compactions' totals for the comparison: time spent compacting, context freed, files read again after them
/** @param {MeasuredCompaction[]} list */
function compactionTotals(list) {
  const timed = list.filter(compaction => compaction.ms != null);
  const measured = list.filter(compaction => compaction.before != null && compaction.after != null);
  return {
    compactingMs: timed.length || !list.length ? timed.reduce((total, compaction) => total + /** @type {number} */ (compaction.ms), 0) : null,
    contextFreed: measured.length || !list.length ? measured.reduce((total, compaction) => total + Math.max(0, /** @type {number} */ (compaction.before) - /** @type {number} */ (compaction.after)), 0) : null,
    readAgain: list.reduce((total, compaction) => total + compaction.readAgain.size, 0),
  };
}

// ---- what is measured from a session's events (the server's summary has the rest); file paths are from its folder
/**
 * @param {DashboardEvent[]} events
 * @param {string | null | undefined} folder
 */
function measureSessionEvents(events, folder) {
  const pageTurnBySeq = turnBySeq; // buildTurns fills the page's turnBySeq: keep the page's own
  const turns = buildTurns(events).filter(turn => turn.prompt !== null);
  turnBySeq = pageTurnBySeq;
  const compacted = compactionsOfSession(events, folder);
  const /** @type {Set<string>} */ edited = new Set(), /** @type {Set<string>} */ read = new Set(), /** @type {Set<string>} */ instructions = new Set();
  const /** @type {Record<string, number>} */ groups = {}, /** @type {string[]} */ permissionModes = [];
  /** @type {Map<string, FileEdit[]>} */
  const editsByFile = new Map(); // a file's path from the folder → the calls that changed it: [{ tool, input, seq, failed }]
  let commands = 0;
  for (const event of events) {
    const mode = event.data?.permission_mode;
    if (mode && permissionModes[permissionModes.length - 1] !== mode) permissionModes.push(mode);
    if (event.event === 'InstructionsLoaded' && event.data?.file_path) instructions.add(pathInFolder(event.data.file_path, folder));
    if (event.event !== 'PreToolUse') continue;
    const tool = event.data?.tool_name, group = toolGroupOfEvent(event) || 'other';
    groups[group] = (groups[group] || 0) + 1;
    const input = event.data.tool_input || {};
    if (COMMAND_TOOLS.has(tool)) {
      commands++;
      for (const filePath of filesReadByCommand(input.command)) read.add(pathInFolder(filePath, folder));
    }
    const files = READ_TOOLS.has(tool) ? read : EDIT_TOOLS.has(tool) ? edited : null;
    if (files) for (const filePath of filesOfToolCall(tool, input)) files.add(pathInFolder(filePath, folder));
    if (files === edited) {
      for (const filePath of filesOfToolCall(tool, input).map(one => pathInFolder(one, folder))) {
        if (!editsByFile.has(filePath)) editsByFile.set(filePath, []);
        editsByFile.get(filePath)?.push({ tool: /** @type {string} */ (tool), input, seq: event.seq });
      }
    }
  }
  for (const filePath of edited) read.delete(filePath); // a file read and edited counts as edited
  const work = measureWork(events);
  const turnRows = turns.map(turn => ({
    key: turn.key, prompt: turn.prompt, ms: Math.max(0, Date.parse(turn.end) - Date.parse(turn.start)),
    waitMs: waitedWithin(work.waits, Date.parse(turn.start), Date.parse(turn.end)),
    tools: turn.toolCount, compactions: turn.compactions, problems: turn.problemCount, done: turn.done, failed: turn.failed, interrupted: !!turn.interrupted, cost: costOfTurn(turn), costPartial: isTurnCostPartial(turn), answer: answerOfTurn(turn), ...routeStopsOfTurn(turn, folder, compacted),
  }));
  // only the waits within the turns, as Steps shows them: the time between two turns is no wait to take off their work
  const turnsMs = turnRows.reduce((total, turn) => total + turn.ms, 0), waitMs = turnRows.reduce((total, turn) => total + turn.waitMs, 0);
  return {
    ...work, compactions: compacted.list.length, ...compactionTotals(compacted.list), turns: turnRows, waitMs, activeMs: Math.max(0, turnsMs - waitMs),
    contextGrowth: contextGrowthOf(events, turns, compacted.bySeq), edited, read, groups, commands, instructions, permissionModes, editsByFile,
    firstPrompt: turns[0]?.prompt || '',
  };
}

/** @param {ComparedTurn} turn */
const workedMsOf = turn => Math.max(0, turn.ms - turn.waitMs);

// the place of the only highest value, or -1: a value that others share says nothing, nor does one with none to beat
/** @param {number[]} values */
function placeOfHighest(values) {
  const highest = Math.max(0, ...values);
  return highest > 0 && values.filter(value => value > 0).length > 1 && values.indexOf(highest) === values.lastIndexOf(highest) ? values.indexOf(highest) : -1;
}

// a session's longest and most expensive turn (their places, or -1). When another turn has steps without a price, that
// one may have cost more, so no turn is the most expensive
/** @param {ComparedTurn[]} turns */
function standoutTurns(turns) {
  const costliest = placeOfHighest(turns.map(turn => turn.cost ?? 0));
  const isUnsure = turns.some((turn, place) => place !== costliest && (turn.costPartial || (turn.cost === null && turn.stops.some(stop => stop.kind === 'step'))));
  return { longest: placeOfHighest(turns.map(workedMsOf)), costliest: isUnsure ? -1 : costliest };
}

// every step that can be opened, in the order Steps shows them: turn by turn, and in a turn session by session
/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
function comparedStepsInOrder(sessions, measures) {
  const count = Math.max(0, ...measures.map(measure => measure?.turns.length || 0));
  return Array.from({ length: count }, (unused, turnIndex) => measures.flatMap((measure, index) =>
    (measure?.turns[turnIndex]?.stops || []).map(stop => ({ sessionId: sessions[index].id, seq: stop.seq, turnIndex, failed: stop.failed })))).flat();
}

// the failed step after the open one (the first, when none is open), then from the start again; null when none failed.
// place: which of the failed steps is open, from 1 (0: none of them)
/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
function comparedFailures(sessions, measures) {
  const steps = comparedStepsInOrder(sessions, measures), failures = steps.filter(step => step.failed);
  /** @param {{ sessionId: string, seq: number }} step */
  const isOpen = step => step.sessionId === compareDrill?.sessionId && step.seq === compareDrill.seq;
  const next = steps.slice(steps.findIndex(isOpen) + 1).find(step => step.failed) || failures[0] || null;
  return { count: failures.length, place: failures.findIndex(isOpen) + 1, next };
}

// subagents go on after the session's own turn: in the background, or in sessions of their own (omp)
/** @param {DashboardSession} session */
const hasRunningSubagents = session => (session.subagentList || []).some(subagent => !subagent.ended)
  || [...state.sessions.values()].some(other => other.parent?.id === session.id && sessionActivity(other) === 'working');

// a compared session still at work: its numbers will change, so nothing should be read from them yet
/** @param {DashboardSession} session */
function isComparedSessionLive(session) {
  const activity = sessionActivity(session);
  return activity === 'working' || activity === 'needsYou' || (activity === 'yourTurn' && hasRunningSubagents(session));
}

// ---- Setup: what each session started with. A different outcome often comes from a different setup.
// Each row gives a session's names (what is shown); needs: the event they come from, so an agent that never sends it
// shows n/a; keep: their order matters (permission modes switched one after another); unknownWhenEmpty: none means it
// was not recorded (an agent that sends no permission mode), which says nothing about a difference, while no skills is
// a setup of its own. namesByUse: a session's counts by name ({ name: calls }), most used first.
/** @param {Record<string, number> | null | undefined} counts */
const namesByUse = counts => Object.entries(counts || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name]) => name);
/** @param {(string | null)[]} names */
const sortedKey = names => [...names].sort().join('\n');
/** @type {CompareSetupRow[]} */
const COMPARE_SETUP_ROWS = [
  { id: 'prompt', names: (session, measure) => (measure?.firstPrompt ? [stripTags(measure.firstPrompt).replace(/\s+/g, ' ').trim()] : []), keep: true, unknownWhenEmpty: true },
  // (Claude Code names a step it made up itself, such as an error, <synthetic>: not a model)
  { id: 'model', names: session => [...new Set([session.model, ...Object.keys(session.usage?.models || {})].filter(name => name && !/^<.*>$/.test(name)))] },
  // the thinking levels in the order it ran at them (none: the agent didn't say, or ran at its model's default; that
  // says nothing about a difference)
  { id: 'effort', names: session => session.efforts || (session.effort ? [session.effort] : []), keep: true, unknownWhenEmpty: true },
  { id: 'permission', names: (session, measure) => measure?.permissionModes || [], keep: true, needs: 'UserPromptSubmit', unknownWhenEmpty: true },
  { id: 'instructions', names: (session, measure) => [...(measure?.instructions || [])], needs: 'InstructionsLoaded', unknownWhenEmpty: true },
  { id: 'skills', names: session => namesByUse(session.skills) },
  { id: 'mcp', names: session => namesByUse(session.mcp) },
];

// a row's cells: each session's names, whether its agent can't record them, and whether they differ from the baseline's
// (keep: the order matters, as in permission modes switched one after another)
/**
 * @param {CompareSetupRow} row
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
function compareSetupCells(row, sessions, measures) {
  const cells = sessions.map((session, index) => {
    const names = row.names(session, measures[index]);
    const missing = !names.length && !!row.needs && !agentSends(session.agent, row.needs);
    return { names, missing, key: row.keep ? names.join('\n') : sortedKey(names) };
  });
  return cells.map((cell, index) => ({ ...cell, differs: index > 0 && !(row.unknownWhenEmpty && (!cell.names.length || !cells[0].names.length)) && cell.key !== cells[0].key }));
}

// How a session ended: still running, its last turn completed, failed (an error ended it), interrupted (you
// stopped it), or abandoned (left without a reply: the session closed, or went quiet, mid-turn). null while loading.
const COMPARE_OUTCOMES = ['running', 'completed', 'failed', 'interrupted', 'abandoned'];
/**
 * @param {DashboardSession} session
 * @param {SessionMeasure | null} measure
 */
function compareOutcome(session, measure) {
  if (isComparedSessionLive(session)) return 'running';
  const last = measure?.turns[measure.turns.length - 1];
  if (!last) return measure ? 'abandoned' : null;
  return last.failed ? 'failed' : last.interrupted ? 'interrupted' : last.done ? 'completed' : 'abandoned';
}

// ---- the rows of the comparison: a value per session, how it is written, and whether less of it is better.
// absolute: its change from the baseline is written as an amount (−3m 05s), not a share; needs: the event it is made
// from, so it is n/a (not 0) for an agent that never sends it; text: a word, not a number (compared, not measured).
// group: the rows it stands with. 'main' comes first and has no title: how the run ended and what it took.
/** @param {SessionUsage | null | undefined} usage */
const totalInputTokens = usage => (usage?.input || 0) + (usage?.cache_read || 0) + (usage?.cache_write || 0);
/** @type {CompareMetric[]} */
const COMPARE_METRICS = [
  { id: 'outcome', group: 'main', text: true, value: compareOutcome, format: outcome => /** @type {Record<string, string>} */ (TEXT.compare.outcomes)[outcome] },
  { id: 'activeTime', group: 'main', value: (session, measure) => measure?.activeMs, format: formatDuration, lessIsBetter: true, absolute: true },
  { id: 'cost', group: 'main', value: session => sessionCostOf(session) ?? undefined, format: formatUsd, lessIsBetter: true, partial: isCostPartial },
  { id: 'interventions', group: 'main', value: (session, measure) => measure?.interventions, format: String, lessIsBetter: true },
  { id: 'waitTime', group: 'time', value: (session, measure) => measure?.waitMs, format: formatDuration, lessIsBetter: false, absolute: true },
  { id: 'toolTime', group: 'time', value: session => session.toolMs || 0, format: formatDuration, lessIsBetter: true, absolute: true },
  { id: 'span', group: 'time', value: session => Date.parse(/** @type {string} */ (session.last)) - Date.parse(/** @type {string} */ (session.started)), format: formatDuration, lessIsBetter: false, absolute: true },
  { id: 'turns', group: 'work', value: session => session.turns || 0, format: String, lessIsBetter: false },
  { id: 'modelSteps', group: 'work', value: session => session.modelSteps || 0, format: String, lessIsBetter: true },
  { id: 'toolCalls', group: 'work', value: session => session.toolCalls || 0, format: String, lessIsBetter: true },
  { id: 'subagents', group: 'work', value: session => session.subagents || 0, format: String, lessIsBetter: false },
  { id: 'commands', group: 'work', value: (session, measure) => measure?.commands, format: String, lessIsBetter: false },
  { id: 'failedCalls', group: 'problems', value: (session, measure) => measure?.failedCalls, format: String, lessIsBetter: true, needs: 'PostToolUseFailure' },
  { id: 'retries', group: 'problems', value: (session, measure) => measure?.retries, format: String, lessIsBetter: true, needs: 'PostToolUseFailure' },
  { id: 'problems', group: 'problems', value: session => session.failures || 0, format: String, lessIsBetter: true },
  { id: 'context', group: 'context', value: session => session.context?.pct, format: pct => Math.round(pct * 100) + '%', lessIsBetter: true },
  { id: 'compactions', group: 'context', value: (session, measure) => measure?.compactions, format: String, lessIsBetter: true },
  { id: 'compactingTime', group: 'context', value: (session, measure) => measure?.compactingMs, format: formatDuration, lessIsBetter: true, absolute: true },
  { id: 'contextFreed', group: 'context', value: (session, measure) => measure?.contextFreed, format: formatCompactNumber },
  { id: 'readAgain', group: 'context', value: (session, measure) => measure?.readAgain, format: String, lessIsBetter: true },
  { id: 'inputTokens', group: 'tokens', value: session => totalInputTokens(session.usage), format: formatCompactNumber, lessIsBetter: true },
  { id: 'cacheRead', group: 'tokens', value: session => session.usage?.cache_read || 0, format: formatCompactNumber, lessIsBetter: false },
  { id: 'cacheWrite', group: 'tokens', value: session => session.usage?.cache_write || 0, format: formatCompactNumber, lessIsBetter: false },
  { id: 'outputTokens', group: 'tokens', value: session => session.usage?.output || 0, format: formatCompactNumber, lessIsBetter: true },
  { id: 'filesEdited', group: 'files', value: (session, measure) => measure?.edited.size, format: String, lessIsBetter: false },
  { id: 'linesAdded', group: 'files', value: (session, measure) => measure?.linesAdded, format: String, lessIsBetter: false },
  { id: 'linesRemoved', group: 'files', value: (session, measure) => measure?.linesRemoved, format: String, lessIsBetter: false },
  { id: 'filesRead', group: 'files', value: (session, measure) => measure?.read.size, format: String, lessIsBetter: false },
];

// One row's cells: each session's value, whether its agent can't have it (na), whether it is the best of them, and how
// it differs from the baseline's (change: a fraction, Infinity when the baseline had none; diff: the amount;
// verdict: better, worse, or '' when equal or neither). A text row only says whether it differs from the baseline's.
// A value that leaves something out (partial: a cost with unpriced steps) is only the least it can be: it has no change
// and is never the best, and neither is a value above it. isScored: false when the sessions did different tasks, so no
// value is better, worse or the best.
/** @type {(metric: CompareMetric, sessions: DashboardSession[], measures: Measures, isScored?: boolean) => CompareCell[]} */
function compareCells(metric, sessions, measures, isScored = true) {
  const na = sessions.map(session => !!metric.needs && !agentSends(session.agent, metric.needs));
  if (metric.text) {
    const texts = sessions.map((session, index) => metric.value(session, measures[index]) ?? null);
    return texts.map((value, index) => ({ value, na: false, best: false, change: null, diff: null, verdict: '', partial: false, differs: index > 0 && value !== null && texts[0] !== null && value !== texts[0] }));
  }
  const values = sessions.map((session, index) => {
    const value = na[index] ? null : metric.value(session, measures[index]);
    return Number.isFinite(value) ? /** @type {number} */ (value) : null;
  });
  const known = values.filter(value => value !== null);
  const partial = sessions.map(session => !!metric.partial?.(session));
  const least = isScored && metric.lessIsBetter && new Set(known).size > 1 ? Math.min(...known) : null;
  const best = values.some((value, index) => partial[index] && value === least) ? null : least;
  const baseline = values[0];
  return values.map((value, index) => {
    const compared = index > 0 && value !== null && baseline !== null && !partial[index] && !partial[0];
    const change = !compared ? null : baseline ? (value - baseline) / baseline : value ? Infinity : 0;
    const verdict = !compared || !isScored || !metric.lessIsBetter || value === baseline ? '' : value < baseline ? 'better' : 'worse';
    return { value, na: na[index], best: best !== null && value === best, change, diff: compared ? value - baseline : null, verdict, partial: partial[index], differs: compared && value !== baseline };
  });
}

/** @param {Pick<CompareMetric, 'group' | 'id'>} metric */
const compareRowKey = ({ group, id }) => `${group}-${id}`;

// a row where every session has the same (or no) value: hidden when only the differences are shown. At least $2 is not the
// same as $2
/** @param {CompareCell[]} cells */
const isRowAllSame = cells => cells.length > 1 && new Set(cells.map(cell => (cell.na ? 'n/a' : cell.partial ? '≥ ' + cell.value : cell.value))).size === 1;
let compareDifferencesOnly = false;
/** @param {boolean} isOn */
function setCompareDifferencesOnly(isOn) {
  compareDifferencesOnly = isOn;
  storage.set(SETTING_KEYS.compareDiffOnly, isOn ? '1' : '');
}

// each tool's calls and failed calls per session, the most used (by all of them) first: [{ tool, by: [{ calls, failed }] }]
/** @param {Measures} measures */
function comparedTools(measures) {
  const names = new Set(measures.flatMap(measure => Object.keys(measure?.tools || {})));
  /** @param {string} name */
  const total = name => measures.reduce((sum, measure) => sum + (measure?.tools[name]?.calls || 0), 0);
  return [...names].sort((a, b) => total(b) - total(a) || a.localeCompare(b))
    .map(tool => ({ tool, by: measures.map(measure => measure?.tools[tool] || { calls: 0, failed: 0 }) }));
}

// how the sessions relate: one agent run again, or different agents; and whether they started from the same prompt
/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
function compareKind(sessions, measures) {
  const agents = new Set(sessions.map(session => session.agent || DEFAULT_AGENT));
  const prompts = measures.map(measure => measure && String(measure.firstPrompt).replace(/\s+/g, ' ').trim());
  // two that differ are enough to know; the same only when every one is loaded and has a prompt (null: not known)
  const known = new Set(prompts.filter(Boolean)), samePrompt = known.size > 1 ? false : prompts.every(Boolean) ? true : null;
  return { sameAgent: agents.size === 1, samePrompt };
}

// different tasks: the numbers show how they differ, not which session did better
/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
const isCompareScored = (sessions, measures) => compareKind(sessions, measures).samePrompt !== false && measures.every(Boolean);

// the files any of them read or edited, and what each did with it: [{ path, by: ['edited' | 'read' | '', …] }].
// Files someone edited come first, then those more sessions touched.
/** @param {Measures} measures */
function comparedFiles(measures) {
  const paths = new Set(measures.flatMap(measure => (measure ? [...measure.edited, ...measure.read] : [])));
  /**
   * @param {SessionMeasure | null | undefined} measure
   * @param {string} filePath
   */
  const touch = (measure, filePath) => (measure?.edited.has(filePath) ? 'edited' : measure?.read.has(filePath) ? 'read' : '');
  const rows = [...paths].map(filePath => ({ path: filePath, by: measures.map(measure => touch(measure, filePath)) }));
  /** @param {ComparedFile} row */
  const edits = row => row.by.filter(how => how === 'edited').length, /** @type {(row: ComparedFile) => number} */ touches = row => row.by.filter(Boolean).length;
  return rows.sort((a, b) => edits(b) - edits(a) || touches(b) - touches(a) || a.path.localeCompare(b.path));
}

// The files split by who touched them: shared by every session, by some of them (with three), or only by one.
// [{ id: 'every' | 'some' | 'only', only: the session's index for 'only', rows }], the empty groups left out.
/**
 * @param {ComparedFile[]} rows
 * @param {number} sessionCount
 */
function comparedFileGroups(rows, sessionCount) {
  /** @param {ComparedFile} row */
  const touches = row => row.by.filter(Boolean).length;
  /** @type {ComparedFileGroup[]} */
  const groups = [{ id: 'every', rows: rows.filter(row => touches(row) === sessionCount) }];
  if (sessionCount > 2) groups.push({ id: 'some', rows: rows.filter(row => touches(row) > 1 && touches(row) < sessionCount) });
  for (let index = 0; index < sessionCount; index++) groups.push({ id: 'only', only: index, rows: rows.filter(row => touches(row) === 1 && row.by[index]) });
  return groups.filter(group => group.rows.length);
}
