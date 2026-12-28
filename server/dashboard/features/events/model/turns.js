'use strict';
// Session Observer dashboard — turns: a prompt and everything that happened until the next one.
// Things you do between turns (/model, /add-dir, settings edits, /clear or /compact…) belong to the turn they lead into.
const BETWEEN_TURN_EVENTS = new Set(['PreModelSwitch', 'PostModelSwitch', 'ConfigChange', 'DirectoryAdded', 'CwdChanged', 'InstructionsLoaded',
  'WorktreeCreate', 'WorktreeRemove', 'SessionStart', 'PreCompact', 'PostCompact']);
// a slash command's expansion joins the prompt that follows it when they come this close together
const EXPANSION_JOIN_MS = 2000;
// What comes after a turn has finished without being its work: the session closing, a settings change, a notice. They
// stay in the turn but don't make it longer (closing the window half an hour after the reply is not half an hour of work).
const AFTER_WORK_EVENTS = new Set([...BETWEEN_TURN_EVENTS, 'SessionEnd', 'Notification', 'TeammateIdle']);

// Claude Code sends a PreCompact when it starts a summary in the background, and again when it compacts: the first gets
// no PostCompact, and the agent works on. While the context is compacted the agent waits, so a PreCompact is no
// compaction when, before a PostCompact, the main agent calls a tool, gets a prompt, stops or compacts again. One with
// nothing after it yet may still be running: it counts.
const COMPACTION_ABANDONED_BY = new Set(['PreToolUse', 'UserPromptSubmit', 'Stop', 'StopFailure', 'Interrupt', 'SessionEnd', 'PreCompact']);

/** @param {DashboardEvent} event */
const isMainAgentEvent = event => event.data?.agent_id == null && !event.data?.subagent;

// events → the seqs of the PreCompacts that were no compaction
/** @param {DashboardEvent[]} events */
function abandonedCompactions(events) {
  const open = new Map(), abandoned = new Set(); // session id → its PreCompact still waiting for a PostCompact
  for (const event of events) {
    if (!isMainAgentEvent(event)) continue;
    const pre = open.get(event.session_id);
    if (pre && COMPACTION_ABANDONED_BY.has(event.event)) abandoned.add(pre.seq);
    if (pre && (event.event === 'PostCompact' || COMPACTION_ABANDONED_BY.has(event.event))) open.delete(event.session_id);
    if (event.event === 'PreCompact') open.set(event.session_id, event);
  }
  return abandoned;
}

/** @type {(event: DashboardEvent, prompt: string | null, awaitingPrompt: boolean, abandoned: Set<number>) => DashboardTurn} */
function newTurn(event, prompt, awaitingPrompt, abandoned) {
  return {
    key: event.session_id + ':' + event.seq,
    sessionId: event.session_id,
    start: event.ts, end: event.ts,
    prompt,                 // null for a prelude: what happened before a prompt
    awaitingPrompt,         // opened by a slash command's expansion; its UserPromptSubmit is still to come
    events: [],
    toolCount: 0, stepCount: 0, problemCount: 0,
    compactions: 0, compacting: false, // the main agent's: PreCompact and its PostCompact are one (an agent may send only one)
    abandonedCompactions: abandoned,   // the seqs of the PreCompacts that were no compaction (abandonedCompactions)
    toolGroupCounts: {},
    answer: null, done: false, failed: false,
    outputTokens: 0, toolMs: 0,
  };
}

// a prelude with nothing in it yet but between-turn events
/** @param {DashboardTurn | undefined} turn */
const isEmptyPrelude = turn => turn && turn.prompt === null && !turn.toolCount && !turn.stepCount;
/** @param {DashboardTurn | undefined} turn */
const hasJustStarted = turn => turn && turn.prompt !== null && !turn.toolCount && !turn.stepCount;
// a prelude kept for its compaction: a /compact after the last turn, until the next prompt takes it over
/** @param {DashboardTurn} turn */
const isBetweenTurns = turn => isEmptyPrelude(turn) && turn.compactions > 0;
// what a turn without a prompt is called
/** @param {DashboardTurn} turn */
const preludeTitle = turn => (isBetweenTurns(turn) ? TEXT.betweenTurns : TEXT.sessionStart);

/**
 * @param {DashboardTurn} turn
 * @param {DashboardEvent} event
 * @param {string | null} subagentKey
 * @param {Map<string, DashboardTurn>} turnBySubagent
 */
function countEventInTurn(turn, event, subagentKey, turnBySubagent) {
  const group = toolGroupOfEvent(event), data = event.data || {};
  if (event.event === 'PreToolUse') {
    turn.toolCount++;
    turn.toolGroupCounts[/** @type {string} */ (group)] = (turn.toolGroupCounts[/** @type {string} */ (group)] || 0) + 1;
  } else if (event.event === 'ModelStep') {
    turn.stepCount++;
    turn.outputTokens += data.tokens?.output || 0;
  } else if (event.event === 'SubagentStart') {
    turn.toolGroupCounts.agents = (turn.toolGroupCounts.agents || 0) + 1;
    if (subagentKey) turnBySubagent.set(subagentKey, turn);
  } else if (event.event === 'PreCompact' && isMainAgentEvent(event) && !turn.abandonedCompactions.has(event.seq)) {
    turn.compactions++;
    turn.compacting = true;
  } else if (event.event === 'PostCompact' && isMainAgentEvent(event)) {
    if (!turn.compacting) turn.compactions++;
    turn.compacting = false;
  }
  if (event.duration_ms && !QUESTION_TOOLS.has(data.tool_name)) turn.toolMs += event.duration_ms; // a question's time is yours
  if (isProblemEvent(event)) turn.problemCount++;
  if (event.event === 'Stop') { turn.done = true; turn.answer = data.last_assistant_message || turn.answer; }
  if (event.event === 'StopFailure') { turn.done = true; turn.failed = true; }
  if (event.event === 'SessionEnd') turn.done = true;
  if (event.event === 'Interrupt') { turn.done = true; turn.interrupted = true; }
}

// Splits events into turns, and fills turnBySeq. Returns the turns that have something in them.
/** @param {DashboardEvent[]} events */
function buildTurns(events) {
  const currentTurnBySession = new Map(), turns = [], turnBySubagent = new Map(), abandoned = abandonedCompactions(events);
  turnBySeq = new Map();
  for (const event of events) {
    let turn = currentTurnBySession.get(event.session_id);
    // a subagent's events stay with the turn that started it, even after a later prompt (a background subagent's
    // hand-back arrives as a new prompt), so its branch can still merge back on the route
    const subagentKey = event.data?.agent_id != null ? event.session_id + '/' + event.data.agent_id : null;
    // a slash command / skill fires UserPromptExpansion just before its UserPromptSubmit: the expansion opens the
    // turn and the prompt joins it (unless the prompt came first and this turn has only just started)
    const expansionOpensTurn = event.event === 'UserPromptExpansion'
      && !(hasJustStarted(turn) && eventTime(event) - Date.parse(turn.start) < EXPANSION_JOIN_MS);

    if (subagentKey && event.event !== 'SubagentStart' && turnBySubagent.has(subagentKey)) {
      turn = turnBySubagent.get(subagentKey);
    } else if (event.event === 'UserPromptSubmit' && turn?.awaitingPrompt) {
      turn.awaitingPrompt = false;
      turn.prompt = String(event.data?.prompt ?? '');
    } else if (event.event === 'UserPromptSubmit' || expansionOpensTurn || !turn
      // once a turn has finished, between-turn events open a prelude that the next prompt's turn takes over
      || (turn.done && BETWEEN_TURN_EVENTS.has(event.event) && !isEmptyPrelude(turn))) {
      const opensWithPrompt = event.event === 'UserPromptSubmit' || expansionOpensTurn;
      const next = newTurn(event, opensWithPrompt ? String(event.data?.prompt ?? '') : null, expansionOpensTurn, abandoned);
      // what happened before the first prompt (SessionStart, Setup, instructions loaded…) joins that prompt's turn
      if (opensWithPrompt && isEmptyPrelude(turn)) {
        next.events = turn.events;
        turn.events = [];
        next.compactions = turn.compactions;
        turn.compactions = 0;
        for (const moved of next.events) turnBySeq.set(moved.seq, next);
      }
      turn = next;
      currentTurnBySession.set(event.session_id, turn);
      turns.push(turn);
    }
    turn.events.push(event);
    if (!(turn.done && AFTER_WORK_EVENTS.has(event.event))) turn.end = event.ts;
    turnBySeq.set(event.seq, turn);
    countEventInTurn(turn, event, subagentKey, turnBySubagent);
  }
  // hide prelude "turns" with nothing in them (a session that started but got no prompt yet, or whose prelude moved
  // into its first prompt's turn); one with a compaction stays, so a /compact after the last turn shows before the
  // next prompt takes it over
  return turns.filter(turn => turn.prompt !== null || turn.toolCount || turn.stepCount || turn.compactions);
}

/** @param {DashboardTurn} turn */
function turnMatchesFilters(turn) {
  if (!anyFilterActive()) return true;
  const searchOnly = state.searchText && !state.group && !state.category && !state.onlyProblems;
  if (searchOnly && ((turn.prompt || '') + ' ' + (turn.answer || '')).toLowerCase().includes(state.searchText)) return true;
  return turn.events.some(eventMatchesFilters);
}

// the session's latest turn, while the session is busy with it
// a compaction with no PostCompact yet is running while its session is live; in a session that went quiet it never ended
/** @param {DashboardTurn} turn */
function isCompactionRunning(turn) {
  const session = state.sessions.get(turn.sessionId);
  return turn.compacting && !!session && isLive(session) && !isQuietSession(session);
}

/** @param {DashboardTurn} turn */
function isTurnRunning(turn) {
  const session = state.sessions.get(turn.sessionId);
  if (turn.done || !session || session.ended || !session.busy) return false;
  const latest = [...allTurns].reverse().find(candidate => candidate.sessionId === turn.sessionId);
  return latest === turn;
}
