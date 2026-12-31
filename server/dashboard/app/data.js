'use strict';
// Session Observer dashboard — data: loading the sessions and the events in scope, and live updates from the server.
const EVENTS_KEPT_MAX = 12000;
const RESENT_STEP_SEARCH_MAX = 4000; // how far back a re-sent model step is looked for

let latestLoad = 0; // a newer load makes an older one's answer stale

// All activity shows the events of the sessions that the agent and project filters show
/** @type {(event: DashboardEvent) => boolean} */
const isEventShown = event => isAgentShown(agentOfEvent(event)) && isEventProjectShown(event);

/** @type {() => RouteParams<'GET /api/events'>} */
function eventsToLoad() {
  if (state.scope !== ALL_SESSIONS) return { session: state.scope };
  const since = rangeCutoffIso();
  return since ? { session: 'all', since } : { session: 'all' };
}

/** @type {(a: DashboardEvent, b: DashboardEvent) => number} */
const byTimeThenSeq = (a, b) => (a.ts < b.ts ? -1 : a.ts > b.ts ? 1 : a.seq - b.seq);

async function loadScope() {
  const load = ++latestLoad;
  /** @type {DashboardEvent[]} */
  let events = [];
  try {
    const { answer } = await askServer('GET /api/events', eventsToLoad());
    if (answer) events = asDashboardEvents(answer);
  } catch { /* offline */ }
  if (load !== latestLoad) return;
  if (state.scope === ALL_SESSIONS) events = events.filter(isEventShown);
  events.sort(byTimeThenSeq);
  state.events = events;
  state.frozenEvents = [];
  allTurns = buildTurns(events);
  if (state.selectedTurnKey && !findTurn(state.selectedTurnKey)) state.selectedTurnKey = null;
  rebuildActivity();
  scheduleRender(...ALL_PARTS);
}

/** @type {(id: string) => Promise<void>} */
function selectScope(id) {
  state.scope = id;
  leaveUnavailableView(); // All activity under Changes, Context or Analyze: to Overview (views.js)
  state.selectedTurnKey = null;
  state.openEventSeqs.clear();
  try {
    const address = new URL(location.href);
    address.hash = id === ALL_SESSIONS ? '' : 'session=' + encodeURIComponent(id);
    history.replaceState(null, '', address.pathname + address.search + address.hash);
  } catch { /* ignore */ }
  scheduleRender('sessions', 'header');
  return loadScope();
}

/** @type {(event: DashboardEvent) => boolean} */
const isInScope = event => (state.scope === ALL_SESSIONS ? isEventShown(event) : event.session_id === state.scope);

// inserts an event in time order; true when it went at the end
/** @type {(event: DashboardEvent) => boolean} */
function insertEvent(event) {
  const events = state.events;
  let index = events.length;
  while (index > 0 && (events[index - 1].ts > event.ts || (events[index - 1].ts === event.ts && events[index - 1].seq > event.seq))) index--;
  events.splice(index, 0, event);
  if (events.length > EVENTS_KEPT_MAX) events.splice(0, events.length - EVENTS_KEPT_MAX);
  return index === events.length - 1;
}

// the server re-sends a model step when later transcript lines add its tool calls: update it in place
/** @type {(event: DashboardEvent) => boolean} */
function updateResentEvent(event) {
  if (event.seq == null) return false;
  const events = state.events;
  for (let index = events.length - 1, searched = 0; index >= 0 && searched < RESENT_STEP_SEARCH_MAX; index--, searched++) {
    if (events[index].seq !== event.seq) continue;
    events[index].data = event.data;
    scheduleRender('turns', 'mid', 'map', 'detail');
    markViewDirty();
    return true;
  }
  return false;
}

/** @type {(event: DashboardEvent) => void} */
function takeEvent(event) {
  if (updateResentEvent(event)) return;
  const atEnd = insertEvent(event);
  if (atEnd) applyEventToActivity(event);
  else rebuildActivity(); // a late model step
  scheduleRender('turns', 'cats', 'mid', 'map');
  if (state.selectedTurnKey && event.session_id === state.selectedTurnKey.split(':')[0]) scheduleRender('detail');
}

function applyFrozenEvents() {
  const frozen = state.frozenEvents;
  state.frozenEvents = [];
  for (const event of frozen) takeEvent(event);
  scheduleRender('header');
}

function connectLiveUpdates() {
  const stream = new EventSource('/api/stream');
  stream.onopen = () => { state.connected = true; scheduleRender('header'); };
  stream.onerror = () => {
    state.connected = false;
    state.connectionLostAt ??= Date.now(); // (each new try fails here too)
    scheduleRender('header');
  };
  onLiveMessage(stream, 'hello', ({ version, canPictureWindows, startedAt }) => {
    if (state.serverStartedAt && startedAt !== state.serverStartedAt) takeServerRestart();
    else if (state.connectionLostAt || !state.sessionsLoaded) catchUp();
    retryCompareSources();
    retryCompareLoads(); // features/compare: what could not be loaded while the server was away
    state.serverStartedAt = startedAt;
    renderVersion(version);
    state.canPictureWindows = canPictureWindows;
    scheduleRender('mid');
    void loadLimits(); // features/limits
    void requestUpdateStatus(); // features/updates: this server's channel, and a newer dev build
  });
  onLiveMessage(stream, 'session', session => {
    const previous = state.sessions.get(session.id)?.observedContext;
    const namedTurns = state.sessions.get(session.id)?.modelSummary?.turns?.length || 0; // features/summaries: the Details panel names its turn
    state.sessions.set(session.id, session);
    forgetSessionLinks();
    leaveUnavailableView(); // a second session: Changes, Context and Analyze need one picked (views.js)
    state.lastUpdateAt = Date.now();
    checkAlerts();
    requestUsage(); // features/usage
    if (state.frozen) return scheduleRender('header');
    scheduleRender('sessions', 'header', 'mid');
    if (previous?.window !== session.observedContext?.window || previous?.model !== session.observedContext?.model
      || namedTurns !== (session.modelSummary?.turns?.length || 0)) scheduleRender('detail');
  });
  onLiveMessage(stream, 'event', sent => {
    const [event] = asDashboardEvents([sent]);
    state.lastUpdateAt = Date.now();
    if (!state.frozen) noteComparedEvent(event); // Compare loads its sessions' events itself
    if (!isInScope(event)) return;
    if (state.frozen) {
      state.frozenEvents.push(event);
      return scheduleRender('header');
    }
    takeEvent(event);
  });
  // one session gone: the other tabs keep their view, unless they were looking at that session
  onLiveMessage(stream, 'session-deleted', ({ id }) => {
    state.sessions.delete(id);
    forgetSessionLinks();
    uncompareSession(id);
    requestUsage();
    if (state.scope === id) return resetView();
    state.events = state.events.filter(event => event.session_id !== id);
    state.frozenEvents = state.frozenEvents.filter(event => event.session_id !== id);
    if (state.selectedTurnKey?.split(':')[0] === id) state.selectedTurnKey = null;
    rebuildActivity();
    scheduleRender(...ALL_PARTS);
  });
  // older days were loaded: the sessions, and the events of this scope and range, once (a frozen page
  // keeps its events until it resumes)
  onLiveMessage(stream, 'history', history => {
    state.history = history;
    loadSessions().then(() => {
      leaveUnavailableView();
      requestUsage();
      if (state.frozen) {
        holdSessions();
        return scheduleRender('sessions', 'header');
      }
      return loadScope();
    });
  });
  onLiveMessage(stream, 'analyses', takeAnalyzeReports); // features/analyze
  onLiveMessage(stream, 'model', takeModelState); // features/model
  onLiveMessage(stream, 'tags', takeTagSettings); // features/tags
  onLiveMessage(stream, 'limits', takeLimits); // features/limits
  onLiveMessage(stream, 'reset', () => resetView());
}

// Another server process answers now. It numbers the events anew, so the ones here would name other events (Explain asks
// about an event by its number): they are loaded again, and what is kept by number goes.
function takeServerRestart() {
  forgetExplanations();
  forgetChanges();
  reloadComparedEvents();
  forgetCompareSources();
  state.openEventSeqs.clear();
  state.selectedTurnKey = null;
  void loadSessions().then(loadScope);
}

// The same server answers again: what happened in between was not sent, so it is loaded. A frozen page takes the
// sessions only, for what needs you, and its events on Unfreeze.
function catchUp() {
  void loadSessions().then(() => {
    if (!state.frozen) return void loadScope();
    state.eventsMissed = true;
    scheduleRender('header');
  });
}

// the whole log changed (it was cleared, or the session in view is gone): back to every session
function resetView() {
  state.sessions.clear();
  state.frozenSessions = null;
  forgetAnalyzeReports();
  forgetExplanations();
  forgetChanges();
  forgetCompareSources();
  forgetSessionLinks();
  state.events = [];
  state.frozenEvents = [];
  state.openEventSeqs.clear();
  state.selectedTurnKey = null;
  state.scope = ALL_SESSIONS;
  leaveUnavailableView();
  try {
    const address = new URL(location.href);
    address.hash = '';
    history.replaceState(null, '', address.pathname + address.search);
  } catch { /* ignore */ }
  allTurns = [];
  rebuildActivity();
  scheduleRender(...ALL_PARTS);
  loadSessions().then(() => { requestUsage(); return loadScope(); });
}

async function loadSessions() {
  try {
    const [sessions, history, agents] = await Promise.all([answerOrThrow('GET /api/sessions', {}), askServer('GET /api/history', {}), answerOrThrow('GET /api/agents', {})]);
    setAgents(agents);
    renderAgentColors();
    renderAgentFilterOptions();
    state.sessions = new Map(sessions.map(session => [session.id, session]));
    if (history.answer) state.history = history.answer; // the sessions show without it too
    state.sessionsLoaded = true;
    if (state.connected) state.connectionLostAt = null; // what the page shows is up to date again
  } catch { /* server down */ }
  checkAlerts(); // the first call only records what already waits
}

// #session=<id> in the address opens that session
function sessionFromAddress() {
  const match = location.hash.match(/session=([^&]+)/);
  const id = match && decodeURIComponent(match[1]);
  return id && state.sessions.has(id) ? id : null;
}

// &turn=<n> or &tool=<tool call id> after it (the export's inspect links): what in the session to open in Details.
// Read it before selectScope, which rewrites the address.
/** @typedef {{ tool: string, turn?: undefined } | { turn: number, tool?: undefined }} AddressTarget */
/** @type {() => AddressTarget | null} */
function targetFromAddress() {
  const params = new URLSearchParams(location.hash.slice(1));
  const turn = params.get('turn'), tool = params.get('tool');
  if (tool) return { tool };
  return turn !== null && /^\d+$/.test(turn) ? { turn: Number(turn) } : null;
}

// The event a target names in the session in scope: a tool call's PreToolUse (or its result, if that is all there
// is), or a turn's prompt. Turns count prompts as the export does, 0 before the first. When the dashboard holds only
// a session's newest events, the prompts it lacks are the first ones, so its count starts after them.
/** @type {(target: AddressTarget) => DashboardEvent | undefined} */
function targetEvent(target) {
  const events = state.events.filter(event => event.session_id === state.scope);
  if (target.tool) {
    const ofCall = events.filter(event => event.data?.tool_use_id === target.tool);
    return ofCall.find(event => event.event === 'PreToolUse') || ofCall[0];
  }
  const prompts = events.filter(event => event.event === 'UserPromptSubmit');
  const lacking = Math.max(0, (state.sessions.get(state.scope)?.turns ?? 0) - prompts.length);
  if (target.turn === 0) return lacking ? undefined : events[0];
  return prompts[/** @type {number} */ (target.turn) - lacking - 1];
}

// opens the target in Details: a turn at its top, a tool call at its row. One the dashboard doesn't hold leaves no turn
// open, so the turn an earlier link opened doesn't pass for it.
/** @type {(target: AddressTarget | null) => void} */
function selectTarget(target) {
  if (!target || state.scope === ALL_SESSIONS) return;
  const event = targetEvent(target);
  const turn = event && turnBySeq.get(event.seq);
  if (!turn) {
    if (state.selectedTurnKey) closeSelectedTurn();
    return;
  }
  selectTurn(turn.key, target.tool ? event.seq : undefined);
  viewNeedsDrawing = true;
}
