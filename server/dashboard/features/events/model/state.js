'use strict';
// Session Observer dashboard — the page state: what is loaded, selected, filtered and shown.
const ALL_SESSIONS = 'all';
const DEFAULT_RANGE_MS = 24 * 60 * 60 * 1000; // the time range shown until another one is picked

/** @type {PageState} */
const state = {
  sessions: new Map(),      // session id → summary from the server
  history: { loadedFrom: null, olderDays: 0 }, // the oldest day folder the server has loaded, and how many are older
  events: [],               // the events in scope, oldest first
  scope: ALL_SESSIONS,      // a session id, or ALL_SESSIONS
  selectedTurnKey: null,    // the turn the Details panel shows
  openEventSeqs: new Set(), // the event rows opened in Details
  // filters
  rangeMs: Number(storage.get(SETTING_KEYS.range, DEFAULT_RANGE_MS)), // 0 = everything
  sessionOrder: storage.get(SETTING_KEYS.sessionOrder, 'started'), // how the sessions list is ordered (features/sessions)
  searchText: '',           // lower case
  group: '',                // a tool group id, or '' for all
  category: '',
  onlyProblems: false,
  agent: storage.get(SETTING_KEYS.agent, ''), // '' = every agent, or one agent's id (agents.js)
  project: storage.get(SETTING_KEYS.project, ''), // '' = every project, or one folder (features/filters/model.js)
  // live updates
  frozen: false,            // Freeze: new events wait in frozenEvents until resumed
  frozenEvents: [],
  frozenSessions: null,     // the sessions as they were when you froze the page: Home shows these (home/model.js)
  frozenAt: null,           // when you froze it: those sessions are judged at that time (session-activity.js)
  eventsMissed: false,      // the connection was lost and came back while frozen: the events load again on Unfreeze
  sessionsLoaded: false,    // the server answered with its sessions at least once
  connected: false,
  connectionLostAt: null,   // when the live connection was lost; null again once the sessions are loaded anew
  lastUpdateAt: null,
  serverStartedAt: null,    // when the server started (its hello): another time is another process
  canPictureWindows: null,  // whether the server can picture windows on its system (not on Linux); null: not known yet
  theme: storage.get(SETTING_KEYS.theme, 'auto'),
  view: 'overview',
};

// Freeze: Home shows the sessions as they are at this moment
function holdSessions() {
  state.frozenSessions = new Map(state.sessions);
  state.frozenAt = Date.now();
}

// every turn of the loaded events (turns.js), and the turn each event belongs to
/** @type {DashboardTurn[]} */
let allTurns = [];
/** @type {Map<number, DashboardTurn>} */
let turnBySeq = new Map();

const rangeCutoffIso = () => (state.rangeMs ? new Date(Date.now() - state.rangeMs).toISOString() : null);
const anyFilterActive = () => !!(state.group || state.category || state.onlyProblems || state.searchText);
/** @param {string} key */
const findTurn = key => allTurns.find(turn => turn.key === key);
const selectedTurn = () => (state.selectedTurnKey ? findTurn(state.selectedTurnKey) : null);

// an event's text for the search box, built once
/** @param {DashboardEvent} event */
const searchTextOfEvent = event => event._search ?? (event._search = (event.event + ' ' + JSON.stringify(event.data)).toLowerCase());

/** @param {DashboardEvent} event */
function eventMatchesFilters(event) {
  if (state.group && toolGroupOfEvent(event) !== state.group) return false;
  if (state.category && event.category !== state.category) return false;
  if (state.onlyProblems && !isProblemEvent(event)) return false;
  return !state.searchText || searchTextOfEvent(event).includes(state.searchText);
}
