'use strict';
// Session Observer dashboard — the sessions panel: All activity, and each session in the range with a hover card.
// [state word, dot class] for each activity (session-activity.js)
const SESSION_STATUS = {
  needsYou: () => [TEXT.sessionState.needsYou, 'dot need'],
  working: () => [TEXT.sessionState.working, 'dot busy'],
  yourTurn: () => [TEXT.sessionState.yourTurn, 'dot on'],
  idle: () => [TEXT.sessionState.idle, 'dot'],
  inactive: () => [TEXT.sessionState.inactive, 'dot'],
  ended: () => [TEXT.sessionState.ended, 'dot ended'],
};
/** @param {DashboardSession} session */
const sessionStatus = session => SESSION_STATUS[sessionActivity(session)]();

/** @param {DashboardSession} session */
const sessionTitle = session => stripTags(session.title) || baseName(session.cwd) || session.id.slice(0, 8);
// a session another one started under a name (an omp subagent: "LineCounter"), by that name first: its prompt is the
// task's boilerplate
/** @param {DashboardSession} session */
const sessionName = session => (session.agentType && session.parent ? `${session.agentType} · ${sessionTitle(session)}` : sessionTitle(session));

// The orders of the sessions inside each folder. Only "activity" moves a session while it works; the others change
// only when a session starts or is renamed.
/**
 * @param {DashboardSession} a
 * @param {DashboardSession} b
 */
const byStarted = (a, b) => (b.started || b.last || '').localeCompare(a.started || a.last || '');
/**
 * @param {DashboardSession} a
 * @param {DashboardSession} b
 */
const byPinned = (a, b) => Number(!!b.pinned) - Number(!!a.pinned);
/** @param {Pick<DashboardSession, 'cwd'>} session */
const projectOf = session => projectKeyOf(session.cwd);
/** @type {Record<string, (a: DashboardSession, b: DashboardSession) => number>} */
const SESSION_ORDERS = {
  started: byStarted,
  activity: (a, b) => (b.last || '').localeCompare(a.last || ''),
  name: (a, b) => sessionName(a).localeCompare(sessionName(b), undefined, { sensitivity: 'base' }) || byStarted(a, b),
};

// the folders A–Z by name (no folder last), then by full path. Not by their sessions: a session that starts, works or
// goes in one folder never moves another folder's sessions.
/**
 * @param {Pick<DashboardSession, 'cwd'>} a
 * @param {Pick<DashboardSession, 'cwd'>} b
 */
const byFolder = (a, b) => (baseName(projectOf(a)) || '\uffff').localeCompare(baseName(projectOf(b)) || '\uffff', undefined, { sensitivity: 'base' })
  || projectOf(a).localeCompare(projectOf(b));

// The list's groups: what waits on you, then the other running agents, then the rest by folder. A session changes its
// place only when it changes its group: the first is the longest waiting first, the second by folder and start.
const LIST_GROUP = { needsYou: 0, running: 1, folder: 2 };
/** @param {DashboardSession} session */
const listGroupOf = session => (waitsOf(session).length ? LIST_GROUP.needsYou : isSessionRunning(session) ? LIST_GROUP.running : LIST_GROUP.folder);
/** @type {(a: DashboardSession, b: DashboardSession) => number} */
const byListGroup = (a, b) => listGroupOf(a) - listGroupOf(b);
/** @param {DashboardSession} session */
const waitingSince = session => waitsOf(session)[0]?.since || '';
/** @type {(a: DashboardSession, b: DashboardSession) => number} */
function byGroupOrder(a, b) {
  const group = listGroupOf(a);
  if (group === LIST_GROUP.needsYou) return waitingSince(a).localeCompare(waitingSince(b)) || byStarted(a, b);
  return group === LIST_GROUP.running ? byFolder(a, b) || byStarted(a, b) : 0;
}

// whether the filters, the search and the topic clicked in Usage (features/tags) leave a session in the list, whatever
// its age; the open session stays
/** @param {DashboardSession} session */
const isInList = session => state.scope === session.id
  || (isAgentShown(session.agent || DEFAULT_AGENT) && isProjectShown(session) && sessionMatchesSearch(session) && sessionMatchesTag(session));

// why no session shows: the range when it leaves out some that match (hasEarlier), else the search or the filters; ''
// when it is none of them
/** @param {boolean} hasEarlier */
function whyNoSessions(hasEarlier) {
  if (hasEarlier) return TEXT.home.noSessions;
  if (state.searchText) return TEXT.home.noMatchText(state.searchText);
  return filtersActive() ? TEXT.home.noMatchFilters : '';
}

// Below the two groups, each folder's sessions together under its heading, the folders A–Z, and in each folder the pins
// first, then the chosen order. Pins and what waits on you bypass the date range.
function visibleSessions() {
  const cutoff = rangeCutoffIso();
  const order = SESSION_ORDERS[state.sessionOrder] || byStarted;
  return [...state.sessions.values()]
    .filter(session => session.pinned || waitsOf(session).length || !cutoff || (session.last || '') >= cutoff)
    .filter(isInList)
    .sort((a, b) => byListGroup(a, b) || byGroupOrder(a, b) || byFolder(a, b) || byPinned(a, b) || order(a, b));
}

// A folder shows its newest few finished sessions (in the chosen order) with the pins and the open one, and folds the
// others until you ask for them; with a filter or a search on, all that match show.
const FOLDER_SESSIONS_SHOWN = 3;
/** @type {Set<string>} */
const foldersShownWhole = new Set();
/** @type {Map<string, string>} */
const foldedBySession = new Map(); // session id → its folder, for those the list folds
/** @param {DashboardSession[]} sessions */
function foldSessions(sessions) {
  foldedBySession.clear();
  if (filtersActive() || tagFilterHtml()) return;
  /** @type {Map<string, DashboardSession[]>} */
  const byFolderKey = new Map();
  for (const session of sessions) {
    if (listGroupOf(session) !== LIST_GROUP.folder || session.pinned || session.id === state.scope) continue;
    const key = projectOf(session);
    byFolderKey.set(key, [...byFolderKey.get(key) || [], session]);
  }
  for (const [key, members] of byFolderKey) {
    // (one alone is not folded: its line would take the same room)
    if (!foldersShownWhole.has(key) && members.length > FOLDER_SESSIONS_SHOWN + 1) for (const session of members.slice(FOLDER_SESSIONS_SHOWN)) foldedBySession.set(session.id, key);
  }
}

// the sessions the list shows now: J / K step through these
function listedSessions() {
  const sessions = visibleSessions();
  foldSessions(sessions);
  return sessions.filter(session => !foldedBySession.has(session.id));
}

function selectedRangeLabel() {
  const option = elementById('range').selectedOptions[0];
  return option ? option.textContent : '';
}

// a badge colored by agent, so Claude Code and Codex sessions tell apart at a glance
/**
 * @param {string | null | undefined} agent
 * @param {string} className
 */
const agentBadgeHtml = (agent, className) =>
  `<span class="${className} agent-${agentKey(agent)}">${escapeHtml(agentName(agent))}</span>`;

// the same in little room: the first two letters of its name, in its colour
/** @param {string | undefined} agent */
function agentMarkHtml(agent) {
  const name = agentShortName(agent), mark = name.slice(0, 1).toUpperCase() + name.slice(1, 2);
  return `<span class="agent-mark agent-${agentKey(agent)}" role="img" aria-label="${escapeHtml(agentName(agent))}" title="${escapeHtml(agentName(agent))}">${escapeHtml(mark)}</span>`;
}

/** @param {DashboardSession} session */
function sessionChipsHtml(session) {
  return agentBadgeHtml(session.agent, 'chip') + leftRunningBadgeHtml(session)
    + (session.cwd ? `<span class="chip" title="${escapeHtml(session.cwd)}">${iconSvg('files')}${escapeHtml(baseName(session.cwd) || '?')}</span>` : '')
    + (session.model ? `<span class="chip">${escapeHtml(session.model)}</span>` : '')
    + (session.subagents ? `<span class="chip">${iconSvg('agents')}${session.subagents}</span>` : '')
    + (session.failures ? `<span class="chip"><span class="x">✕ ${session.failures}</span></span>` : '')
    + (session.context ? `<span class="chip" title="${escapeHtml(TEXT.ctxWindow)}">${escapeHtml(TEXT.ctxShort)} ${Math.round(session.context.pct * 100)}%</span>` : '');
}

/**
 * @param {DashboardSession} session
 * @param {string} className
 */
function sessionPinHtml(session, className) {
  const pinTitle = session.pinned ? TEXT.home.unpinSession : TEXT.home.pinSession;
  return `<button class="session-pin ${className}" type="button" data-pin-session="${escapeHtml(session.id)}" title="${escapeHtml(pinTitle)}" aria-label="${escapeHtml(TEXT.home.pinSession)}" aria-pressed="${!!session.pinned}">${iconSvg('star')}</button>`;
}

// whether Focus can bring the session's window to the front: the server knows it (`canFocus`), and the dashboard runs
// on that machine (the server refuses another one)
/** @param {DashboardSession} session */
const canFocusHere = session => !!session.canFocus && !isRemoteDashboard();

// brings the window the session's agent runs in to the front (features/sessions/controls.js): only while it can
// (canFocusHere). `labelled`: the word beside the icon.
/**
 * @param {DashboardSession} session
 * @param {string} className
 * @param {boolean} [labelled]
 */
function sessionFocusHtml(session, className, labelled = false) {
  if (!canFocusHere(session)) return '';
  return `<button class="session-focus ${className}" type="button" data-focus-session="${escapeHtml(session.id)}" title="${escapeHtml(TEXT.home.focusTitle)}" aria-label="${escapeHtml(TEXT.home.focusTitle)}">`
    + `${iconSvg('focus')}${labelled ? `<span>${escapeHtml(TEXT.home.focus)}</span>` : ''}</button>`;
}

// in or out of Compare (features/compare): the session's letter there while it is compared
/** @param {DashboardSession} session */
function sessionCompareHtml(session) {
  if (!isViewShown('compare')) return '';
  const slot = compareSlotOf(session.id), full = slot < 0 && isCompareFull();
  const title = slot >= 0 ? TEXT.compare.remove : full ? TEXT.compare.full : TEXT.compare.addThis;
  return `<button class="session-compare ${slot >= 0 ? 'cmp-' + slot : ''}" type="button" data-compare-session="${escapeHtml(session.id)}" title="${escapeHtml(title)}" aria-label="${escapeHtml(TEXT.compare.addThis)}" aria-pressed="${slot >= 0}"${full ? ' aria-disabled="true"' : ''}>${slot >= 0 ? `<span class="cap">${COMPARE_LETTERS[slot]}</span>` : iconSvg('compare')}</button>`;
}

// the second line of a running session: what it asks you, or its state and for how long, then its folder
/**
 * @param {DashboardSession} session
 * @param {string} status
 */
function sessionNowHtml(session, status) {
  const wait = waitsOf(session)[0], activity = sessionActivity(session);
  const since = wait ? wait.since : activity === 'working' ? session.promptAt || session.last : session.last;
  const ms = since ? Date.now() - Date.parse(since) : 0;
  const text = [wait ? waitTitle(wait) : status, ms >= 60000 ? formatAge(ms) : '', baseName(session.cwd)].filter(Boolean).join(' · ');
  return `<div class="snow act-${activity}">${escapeHtml(text)}</div>`;
}

// A session that ended shows one line: the state dot, the title and the agent's mark; a running one a second line, with
// what it does (sessionNowHtml). The rest (when, turns, tools, folder…) is in a card
// that floats beside it on hover. The agent's mark shows only when the list has sessions of more than one agent. A pin or
// a Compare letter sits before the title only while the session has one; the buttons only hover shows (Focus, pin, add
// to Compare, delete) float over the row's end.
/**
 * @param {DashboardSession} session
 * @param {SessionRowParts} show
 */
function sessionCardHtml(session, show) {
  const [status, dotClass] = sessionStatus(session);
  const outputTokens = session.usage ? session.usage.output : 0;
  const lastTool = !session.ended && session.lastTool
    ? `<div class="meta">${escapeHtml(TEXT.lastLbl)} <b>${escapeHtml(toolDisplayName(session.lastTool.name))}</b> <span class="mono">${escapeHtml(shorten(session.lastTool.arg, 60))}</span></div>` : '';
  const name = escapeHtml(sessionName(session));
  // the name is the one the agent gave the session: the card shows the first prompt too
  const firstPrompt = session.agentTitle && session.firstPrompt && session.firstPrompt !== session.agentTitle
    ? `<div class="meta">${escapeHtml(TEXT.firstPromptLbl)} ${escapeHtml(shorten(stripTags(session.firstPrompt), TITLE_PREVIEW_MAX))}</div>` : '';
  const agentTag = show.agent ? agentMarkHtml(session.agent) : '';
  const isNow = listGroupOf(session) !== LIST_GROUP.folder;
  const meta = `${session.last ? escapeHtml(formatAgo(session.last)) : ''} · ${escapeHtml(countOf(session.turns || 0, 'turn'))} · ${escapeHtml(countOf(session.toolCalls || 0, 'tool'))}`
    + (outputTokens ? ` · ${escapeHtml(TEXT.outX(formatCompactNumber(outputTokens)))}` : '');
  const compared = compareSlotOf(session.id) >= 0, pin = sessionPinHtml(session, 'sidebar-session-pin');
  const deleteButton = `<button class="session-delete" type="button" data-delete-session="${escapeHtml(session.id)}" title="${escapeHtml(TEXT.deleteSessionTitle)}" aria-label="${escapeHtml(TEXT.deleteSessionTitle)}">${iconSvg('trash')}</button>`;
  return `<div class="card ${session.id === state.scope ? 'sel' : ''}${isNow ? ' now' : ''}" data-id="${escapeHtml(session.id)}">
        <div class="row1"><span class="${dotClass}" role="img" aria-label="${status}" title="${status}"></span>${session.pinned ? pin : ''}${compared ? sessionCompareHtml(session) : ''}<a class="name" ${sessionLinkAttributes(session.id)}>${name}</a>${leftRunningBadgeHtml(session, true)}${agentTag}<span class="sacts"><span class="sacts-pill">${sessionFocusHtml(session, 'sidebar-session-focus')}${session.pinned ? '' : pin}${compared ? '' : sessionCompareHtml(session)}</span>${deleteButton}</span></div>${isNow ? sessionNowHtml(session, status) : ''}${focusFailureHtml(session, 'list')}
        <template class="sdet"><div class="row1"><span class="name">${name}</span><span class="state"><span class="${dotClass}"></span>${status}</span></div>
        ${firstPrompt}<div class="meta">${meta}</div>${lastTool}
        <div class="chips">${sessionChipsHtml(session)}</div></template>
      </div>`;
}

// older day folders stay on disk until asked for
function olderSessionsHtml() {
  const { loadedFrom, olderDays } = state.history;
  if (!loadedFrom || !olderDays) return '';
  return `<button class="load-older" type="button" data-load-older title="${escapeHtml(TEXT.loadOlderTitle)}">${escapeHtml(TEXT.loadOlderSessions(loadedFrom))}</button>`;
}

// the Focus button with its name on it, where the session's window can come to the front. attributes: more of them, as
// HTML; after: what stands after the name
/**
 * @param {DashboardSession} session
 * @param {string} className
 * @param {{ attributes?: string, after?: string }} [more]
 */
const focusButtonHtml = (session, className, { attributes = '', after = '' } = {}) => (canFocusHere(session)
  ? `<button class="${className}" type="button" data-focus-session="${escapeHtml(session.id)}" title="${escapeHtml(TEXT.home.focusTitle)}"${attributes}>${iconSvg('focus')}${escapeHtml(TEXT.home.focus)}${after}</button>` : '');

// one group of the list: its heading, its cards and, for a folder that folds some, "+5 more"
/**
 * @param {string} className
 * @param {string} title
 * @param {string} hint
 * @param {DashboardSession[]} members
 * @param {SessionRowParts} show
 * @param {string | null} [folder]
 */
function listGroupHtml(className, title, hint, members, show, folder = null) {
  const cards = members.filter(session => !foldedBySession.has(session.id)), folded = members.length - cards.length;
  const isWhole = folder !== null && foldersShownWhole.has(folder) && members.length > FOLDER_SESSIONS_SHOWN + 1;
  return `<div class="sgrp${className}" title="${escapeHtml(hint)}">${escapeHtml(title)} <span>${members.length}</span></div>`
    + cards.map(session => sessionCardHtml(session, show)).join('')
    + (folded || isWhole ? `<button class="smore" type="button" data-more-sessions="${escapeHtml(folder)}" aria-expanded="${isWhole}">${escapeHtml(isWhole ? TEXT.collapse : TEXT.home.more(folded))}</button>` : '');
}

// what needs you, what runs, then the rest under a heading per folder, also when there is only one: a folder that comes
// or goes adds or removes its own heading and nothing else (visibleSessions keeps each group together)
/**
 * @param {DashboardSession[]} sessions
 * @param {SessionRowParts} show
 */
function sessionListHtml(sessions, show) {
  foldSessions(sessions);
  /** @param {number} group */
  const inGroup = group => sessions.filter(session => listGroupOf(session) === group);
  const waiting = inGroup(LIST_GROUP.needsYou), running = inGroup(LIST_GROUP.running);
  /** @type {Map<string, DashboardSession[]>} */
  const folders = new Map();
  for (const session of inGroup(LIST_GROUP.folder)) {
    const key = projectOf(session);
    if (!folders.has(key)) folders.set(key, []);
    folders.get(key)?.push(session);
  }
  return (waiting.length ? listGroupHtml(' sgrp-need', TEXT.home.needsYou, '', waiting, show) : '')
    + (running.length ? listGroupHtml(' sgrp-run', TEXT.missionControl.running, '', running, show) : '')
    + [...folders].map(([cwd, members]) => listGroupHtml('', baseName(cwd) || TEXT.noProject, cwd, members, show, cwd)).join('');
}

// what can hold the keyboard focus in a session's row, so it is found again when the list is drawn anew
const ROW_CONTROLS = ['a.name', '.all-name', '[data-focus-session]', '[data-pin-session]', '[data-compare-session]', '[data-delete-session]'];
/** @param {HTMLElement} panel */
function focusedRowControl(panel) {
  const focused = document.activeElement;
  if (!(focused instanceof HTMLElement) || !panel.contains(focused)) return null;
  if (focused.dataset.moreSessions != null) return `[data-more-sessions="${CSS.escape(focused.dataset.moreSessions)}"]`;
  if (focused.matches('[data-list-toggle]')) return '[data-list-toggle]';
  const row = focused.closest('.card[data-id]');
  const control = row instanceof HTMLElement && ROW_CONTROLS.find(selector => focused.matches(selector));
  return control ? `.card[data-id="${CSS.escape(dataOf(row, 'id'))}"] ${control}` : null;
}

// In a narrow window Home shows the list as one line until you open it (dashboard.css): the timeline has the same sessions.
let narrowListOpen = false;

function renderSessions() {
  // the agent filter shows once there is more than one agent to choose from (or one is chosen)
  elementById('agentFilter').style.display = seesSeveralAgents() || state.agent ? '' : 'none';
  renderProjectFilter();
  const sessions = visibleSessions();
  const show = { agent: new Set(sessions.map(session => session.agent || DEFAULT_AGENT)).size > 1 };
  const panel = elementById('sessions'), scrollTop = panel.scrollTop;
  const focusedControl = focusedRowControl(panel);
  panel.dataset.list = narrowListOpen ? 'open' : 'shut';
  panel.innerHTML = `
    <div class="card ${state.scope === ALL_SESSIONS ? 'sel' : ''}" data-id="all">
      <div class="row1"><button class="name all-name" type="button"${state.scope === ALL_SESSIONS ? ' aria-current="true"' : ''}>${escapeHtml(TEXT.allActivity)}</button></div>
      <div class="meta">${escapeHtml(TEXT.everySession)}</div>
    </div>
    <div class="sect"><span class="sect-name">${escapeHtml(TEXT.sessions)} · ${escapeHtml(selectedRangeLabel())}</span><button class="sect-toggle" type="button" data-list-toggle aria-expanded="${narrowListOpen}">${escapeHtml(TEXT.sessions)} · ${escapeHtml(selectedRangeLabel())}</button> <span class="sect-end">${tagFilterHtml()}<span>${sessions.length}</span></span></div>
    <div class="sess-list">${sessionListHtml(sessions, show) || `<div class="empty">${escapeHtml(whyNoSessions([...state.sessions.values()].some(isInList)) || TEXT.noSessions)}</div>`}</div>${olderSessionsHtml()}`;
  panel.scrollTop = scrollTop;
  if (focusedControl) panel.querySelector(focusedControl)?.focus({ preventScroll: true });
  renderSessionHoverCard(); // the list was rebuilt: refresh (or hide) the hover card
}

// The hover card: one floating box beside the list (a box inside the list would be clipped by its scrolling).
/** @type {string | null} */
let hoveredSessionId = null;

function sessionHoverCard() {
  return elementById('sesstip') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'sesstip' }));
}

function renderSessionHoverCard() {
  const hoverCard = sessionHoverCard();
  const card = hoveredSessionId ? elementById('sessions').querySelector(`.card[data-id="${CSS.escape(hoveredSessionId)}"]`) : null;
  const details = card?.querySelector('template.sdet');
  if (!card || !details) {
    hoverCard.style.display = 'none';
    return;
  }
  hoverCard.innerHTML = details.innerHTML;
  hoverCard.style.display = 'block';
  const cardBox = card.getBoundingClientRect(), hoverBox = hoverCard.getBoundingClientRect();
  hoverCard.style.left = Math.min(innerWidth - hoverBox.width - 8, cardBox.right + 8) + 'px';
  hoverCard.style.top = Math.max(8, Math.min(innerHeight - hoverBox.height - 8, cardBox.top)) + 'px';
}

/** @param {string | null} sessionId */
function hoverSession(sessionId) {
  if (sessionId === hoveredSessionId) return;
  hoveredSessionId = sessionId;
  renderSessionHoverCard();
}

