'use strict';
// Session Observer dashboard — Route view, the model: a turn as stops on a metro line. The main agent runs along the
// main line; each subagent forks a branch below it and merges back when it finishes.
const FORK_OFFSET = 64;   // how far right of its Agent call a subagent's first stop sits
const LANE_GAP = 40;      // free space kept between two subagents sharing a lane
const RUNNING_TAIL = 40;  // the dashed tail a running subagent's lane is drawn with
const STOP_WIDTH = { step: 24, end: 58, regular: 80 }; // the room a stop takes on its lane
const MAIN_LANE = 'main';

// spacing between two consecutive stops on one lane
/** @param {Pick<RouteStop, 'isStep' | 'isEnd'>} stop */
const routeStopWidth = stop => (stop.isStep ? STOP_WIDTH.step : stop.isEnd ? STOP_WIDTH.end : STOP_WIDTH.regular);
/**
 * @param {Pick<RouteStop, 'isStep' | 'isEnd'>} a
 * @param {Pick<RouteStop, 'isStep' | 'isEnd'>} b
 */
const routeStopGap = (a, b) => (routeStopWidth(a) + routeStopWidth(b)) / 2;

// Every lane keeps its own left→right position (px along the unwrapped route), so a busy subagent never pushes the
// main line or the other subagents apart.
function createRouteBuilder() {
  /** @type {RouteStop[]} */
  const stops = [];
  /** @type {RouteBranch[]} */
  const branches = [];
  /** @type {Map<string, RouteBranch>} */
  const latestBranchById = new Map(); // an agent ID can start a new branch after its previous branch closes
  /** @type {Map<string | RouteBranch, RouteStop>} */
  const lastStepOfLane = new Map();   // MAIN_LANE or branch → its latest model-step stop
  /** @type {number | undefined} */
  let lastMainStopIndex;

  // adds a stop to a lane: the main line (branch null) or a subagent's branch
  /**
   * @param {NewRouteStop} added
   * @param {RouteBranch | null} branch
   */
  function addStop(added, branch) {
    const stop = /** @type {RouteStop} */ (added);
    stop.index = stops.length;
    stop.onBranch = branch;
    stop.seqs = stop.seq != null ? [stop.seq] : [];
    const previousIndex = branch ? branch.lastStopIndex : lastMainStopIndex;
    const previous = previousIndex != null ? stops[previousIndex] : null;
    stop.previousIndex = previousIndex;
    stop.position = previous ? previous.position + routeStopGap(previous, stop) : 0;
    if (branch) branch.lastStopIndex = stop.index;
    else lastMainStopIndex = stop.index;
    stops.push(stop);
    return stop;
  }

  // the open branch an event belongs to, if any
  /** @param {DashboardEventData} data */
  function branchOf(data) {
    const branch = data.agent_id != null && latestBranchById.get(String(data.agent_id));
    return branch && !branch.closed ? branch : null;
  }

  /** @param {RouteBranch} branch */
  function addBranch(branch) {
    branches.push(branch);
    latestBranchById.set(branch.id, branch);
  }

  return { stops, branches, lastStepOfLane, addStop, addBranch, branchOf, lastMainStop: () => (lastMainStopIndex != null ? stops[lastMainStopIndex] : null), lastMainStopIndex: () => lastMainStopIndex };
}

// Lanes: the subagent forked last gets the lane nearest the main line, so parallel forks nest (└┘ inside └──┘) instead
// of crossing; a lane is reused once its previous subagent has finished.
/**
 * @param {RouteStop[]} stops
 * @param {RouteBranch[]} branches
 */
function assignLanes(stops, branches) {
  /** @param {RouteBranch} branch */
  const spanOf = branch => [
    stops[branch.firstStopIndex].position - FORK_OFFSET,
    branch.mergeStopIndex != null ? stops[branch.mergeStopIndex].position : stops[branch.lastStopIndex].position + (branch.running ? RUNNING_TAIL : 0),
  ];
  /** @type {number[][][]} */
  const spansByLane = [];
  let maxLane = 0;
  const latestForkFirst = [...branches].sort((a, b) =>
    stops[b.firstStopIndex].position - stops[a.firstStopIndex].position || b.firstStopIndex - a.firstStopIndex);
  for (const branch of latestForkFirst) {
    const [from, to] = spanOf(branch);
    let lane = 1;
    while ((spansByLane[lane] ||= []).some(([otherFrom, otherTo]) => from < otherTo + LANE_GAP && otherFrom < to + LANE_GAP)) lane++;
    spansByLane[lane].push([from, to]);
    branch.lane = lane;
    maxLane = Math.max(maxLane, lane);
  }
  for (const stop of stops) stop.lane = stop.onBranch ? stop.onBranch.lane : 0;
  return maxLane;
}

/** @param {DashboardTurn} turn */
function buildRouteModel(turn) {
  const route = createRouteBuilder();
  const { stops, branches, lastStepOfLane, addStop, addBranch, branchOf } = route;
  /** @type {Map<string, RouteStop>} */
  const openToolStops = new Map();  // tool_use_id → its stop, until the result arrives
  /** @type {RouteStop[]} */
  const agentCallsWaiting = [];     // Agent calls whose subagent hasn't started yet
  let stepCount = 0, toolCount = 0, problemCount = 0, endEvent = null, lastText = null, lastEventTime = 0;

  /**
   * @param {DashboardEvent} event
   * @param {NewRouteStop} fields
   */
  const stopFor = (event, fields) => ({ seq: event.seq, tooltip: eventTooltip(event), ...fields });
  // a stop on the main line (never on a subagent's branch)
  /**
   * @param {DashboardEvent} event
   * @param {string} group
   * @param {string} label
   * @param {string | undefined} detail
   */
  const addMainStop = (event, group, label, detail) => addStop(stopFor(event, { group, label, detail }), null);

  for (const event of turn.events) {
    const data = event.data || {}, group = toolGroupOfEvent(event) || 'other', branch = branchOf(data);
    lastEventTime = Math.max(lastEventTime, eventTime(event));
    switch (event.event) {
      case 'UserPromptSubmit':
        addMainStop(event, 'you', TEXT.groups.you, TEXT.promptLc);
        break;
      case 'ModelStep':
        if (data.subagent && !branch) break; // internal helper agents with no branch: not part of the route
        stepCount++;
        lastStepOfLane.set(branch || MAIN_LANE, addStop(stopFor(event, { group: branch ? 'agents' : 'model', isStep: true }), branch));
        break;
      case 'ModelText': {
        if (data.subagent && !branch) break;
        const written = { text: String(data.text || ''), kind: data.kind, ts: eventTime(event) };
        const step = lastStepOfLane.get(branch || MAIN_LANE);
        if (step) {
          const prefix = written.kind === 'thinking' ? `(${TEXT.event.thinking}) ` : '';
          step.text = (step.text ? step.text + ' ' : '') + prefix + written.text;
          /** @type {number[]} */ (step.seqs).push(event.seq);
        }
        if (branch) branch.lastText = written;
        else lastText = written;
        break;
      }
      case 'PreToolUse': {
        toolCount++;
        const stop = addStop(stopFor(event, {
          group, tech: firstTechOfEvent(event), techs: techsOfEvent(event), label: toolDisplayName(data.tool_name),
          detail: toolArgument(data), startedAt: eventTime(event), toolUseId: data.tool_use_id,
        }), branch);
        if (stop.toolUseId) openToolStops.set(stop.toolUseId, stop);
        if (!branch && isSubagentCall(data.tool_name)) {
          stop.agentDescription = data.tool_input?.description;
          agentCallsWaiting.push(stop);
        }
        break;
      }
      case 'PostToolUse': case 'PostToolUseFailure': {
        const stop = openToolStops.get(data.tool_use_id);
        if (!stop) break;
        openToolStops.delete(data.tool_use_id);
        stop.durationMs = event.duration_ms ?? eventTime(event) - /** @type {number} */ (stop.startedAt);
        stop.seq = event.seq;
        /** @type {number[]} */ (stop.seqs).push(event.seq);
        stop.tooltip = eventTooltip(event);
        if (event.event === 'PostToolUseFailure') { stop.failed = true; problemCount++; }
        break;
      }
      case 'SubagentStart': {
        if (branch) break; // a repeated start must not replace the open branch or consume the next Agent call
        const agentCall = agentCallsWaiting.shift() ?? route.lastMainStop();
        // its stops' indexes come with its first stop, below
        const started = /** @type {RouteBranch} */ (/** @type {unknown} */ ({ id: String(data.agent_id ?? event.seq), type: data.agent_type || TEXT.subagentLc, startedAt: eventTime(event), lastStopIndex: null }));
        addBranch(started);
        const stop = addStop(stopFor(event, {
          group: 'agents', label: started.type, detail: agentCall?.agentDescription || TEXT.subagentLc,
          forkFromIndex: agentCall ? agentCall.index : null, startsBranch: started,
        }), started);
        stop.previousIndex = null;
        stop.position = agentCall ? agentCall.position + FORK_OFFSET : 0;
        started.firstStopIndex = stop.index;
        break;
      }
      case 'SubagentStop': {
        if (!branch) break; // helper agent that never started a branch
        branch.closed = true;
        const branchTail = stops[branch.lastStopIndex];
        const stop = addStop(stopFor(event, {
          group: 'agents', label: '⤴ ' + branch.type, detail: TEXT.backX(formatDuration(eventTime(event) - branch.startedAt)),
          mergeFromIndex: branch.lastStopIndex,
        }), null);
        stop.position = Math.max(stop.position, branchTail.position + FORK_OFFSET);
        branch.mergeStopIndex = stop.index;
        break;
      }
      case 'PermissionRequest':
        addStop(stopFor(event, { group: 'you', label: TEXT.event.permission, detail: toolDisplayName(data.tool_name) }), branch);
        break;
      case 'PermissionDenied':
        problemCount++;
        addStop(stopFor(event, { group: 'you', label: TEXT.event.denied, detail: toolDisplayName(data.tool_name), failed: true }), branch);
        break;
      // a model switch mid-session is a stop on the main line: the steps after it run on a different model
      case 'PostModelSwitch':
        addMainStop(event, 'model', TEXT.groups.model, '→ ' + String(data.to_model || '?').replace(/^claude-/, ''));
        break;
      // session start, config changes and memory loads are stops too (the first turn opens with the ones before its
      // prompt); the detail is kept short, since the route cuts it at 12 characters — the tooltip has it in full
      case 'SessionStart': addMainStop(event, 'context', describeEvent(event)[0], data.source || TEXT.event.startedSession); break;
      case 'ConfigChange': addMainStop(event, 'context', describeEvent(event)[0], underscoresToSpaces(data.source) || TEXT.event.changedConfig); break;
      case 'PreCompact': case 'InstructionsLoaded': {
        if (turn.abandonedCompactions?.has(event.seq)) break; // a PreCompact no compaction came of
        const [label, detail] = describeEvent(event);
        addMainStop(event, 'context', label, baseName(/** @type {string} */ (detail)));
        break;
      }
      case 'Stop': case 'StopFailure': case 'SessionEnd': case 'Interrupt': endEvent = endEvent || event; break;
    }
  }
  for (const [toolUseId, stop] of openToolStops) stop.running = activity.runningTools.has(toolUseId);
  for (const branch of branches) {
    if (!branch.closed) branch.running = [...activity.runningSubagents.keys()].some(id => String(id) === branch.id);
  }
  const maxLane = assignLanes(stops, branches);
  return { stops, branches, stepCount, toolCount, problemCount, endEvent, maxLane, lastMainStopIndex: route.lastMainStopIndex(), lastText, lastEventTime };
}

// ---- context at the end of a turn
// the last main-line model step's context tokens (null if none reported yet)
/** @param {DashboardTurn} turn */
function turnEndContextStep(turn) {
  for (let index = turn.events.length - 1; index >= 0; index--) {
    const { event, data } = turn.events[index];
    if (event === 'ModelStep' && !data?.subagent && data?.agent_id == null && data?.tokens?.context) return data;
  }
  return null;
}

// context at the end of this turn, its change from the end of the turn before, and how full the window is
/**
 * @param {DashboardTurn[]} sessionTurns
 * @param {DashboardTurn} turn
 */
function turnContextInfo(sessionTurns, turn) {
  const step = turnEndContextStep(turn);
  if (!step) return null;
  const tokens = /** @type {number} */ (step.tokens?.context);
  let previous = null;
  for (let index = sessionTurns.indexOf(turn) - 1; index >= 0 && previous == null; index--) {
    previous = turnEndContextStep(sessionTurns[index])?.tokens?.context ?? null;
  }
  const session = state.sessions.get(turn.sessionId);
  const window = contextWindowFor(session, tokens, step.model);
  const change = previous == null ? null : tokens - previous;
  return contextSize(tokens, change, window, change == null ? '' : signedTokens(change));
}
