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

// Each folder's sessions together under its heading, the folders A–Z, and in each folder the pins first, then the
// chosen order. Pins bypass the date range. J / K step through the list in the order it shows.
function visibleSessions() {
  const cutoff = rangeCutoffIso();
  /** @param {DashboardSession} session */
  const matchesSearch = session => sessionMatchesSearch(session) || state.scope === session.id; // (the open session stays)
  const order = SESSION_ORDERS[state.sessionOrder] || byStarted;
  return [...state.sessions.values()]
    .filter(session => session.pinned || !cutoff || (session.last || '') >= cutoff)
    .filter(session => isAgentShown(session.agent || DEFAULT_AGENT) || state.scope === session.id)
    .filter(session => isProjectShown(session) || state.scope === session.id)
    .filter(matchesSearch)
    .filter(session => sessionMatchesTag(session) || state.scope === session.id) // a topic clicked in Usage (features/tags)
    .sort((a, b) => byFolder(a, b) || byPinned(a, b) || order(a, b));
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

// The list shows one line: the state dot, the title and the agent; the rest (when, turns, tools, folder…) is in a card
// that floats beside it on hover. The agent badge shows only when the list has sessions of more than one agent; the
// folder is never on the row: the heading over its folder's sessions names it. A pin or a Compare letter sits before the title
// only while the session has one, and Focus while its agent's window can be brought to the front; the buttons only hover
// shows (pin, add to Compare, delete) float over the row's end.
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
  const agentTag = show.agent ? agentBadgeHtml(session.agent, 'agent-tag') : '';
  const meta = `${session.last ? escapeHtml(formatAgo(session.last)) : ''} · ${escapeHtml(countOf(session.turns || 0, 'turn'))} · ${escapeHtml(countOf(session.toolCalls || 0, 'tool'))}`
    + (outputTokens ? ` · ${escapeHtml(TEXT.outX(formatCompactNumber(outputTokens)))}` : '');
  const compared = compareSlotOf(session.id) >= 0, pin = sessionPinHtml(session, 'sidebar-session-pin');
  const deleteButton = `<button class="session-delete" type="button" data-delete-session="${escapeHtml(session.id)}" title="${escapeHtml(TEXT.deleteSessionTitle)}" aria-label="${escapeHtml(TEXT.deleteSessionTitle)}">${iconSvg('trash')}</button>`;
  return `<div class="card ${session.id === state.scope ? 'sel' : ''}" data-id="${escapeHtml(session.id)}">
        <div class="row1"><span class="${dotClass}" role="img" aria-label="${status}" title="${status}"></span>${sessionFocusHtml(session, 'sidebar-session-focus')}${session.pinned ? pin : ''}${compared ? sessionCompareHtml(session) : ''}<a class="name" ${sessionLinkAttributes(session.id)}>${name}</a>${leftRunningBadgeHtml(session, true)}${agentTag}<span class="sacts"><span class="sacts-pill">${session.pinned ? '' : pin}${compared ? '' : sessionCompareHtml(session)}</span>${deleteButton}</span></div>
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

// the cards under a heading per folder, also when there is only one: a folder that comes or goes adds or removes its
// own heading and nothing else (visibleSessions keeps each folder together)
/**
 * @param {DashboardSession[]} sessions
 * @param {SessionRowParts} show
 */
function sessionListHtml(sessions, show) {
  /** @type {Map<string, DashboardSession[]>} */
  const groups = new Map();
  for (const session of sessions) {
    const key = projectOf(session);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)?.push(session);
  }
  return [...groups].map(([cwd, members]) => `<div class="sgrp" title="${escapeHtml(cwd)}">${escapeHtml(baseName(cwd) || TEXT.noProject)} <span>${members.length}</span></div>`
    + members.map(session => sessionCardHtml(session, show)).join('')).join('');
}

// what can hold the keyboard focus in a session's row, so it is found again when the list is drawn anew
const ROW_CONTROLS = ['a.name', '[data-focus-session]', '[data-pin-session]', '[data-compare-session]', '[data-delete-session]'];
function focusedRowControl(panel) {
  const focused = document.activeElement, row = panel.contains(focused) && focused.closest('.card[data-id]');
  const control = row && ROW_CONTROLS.find(selector => focused.matches(selector));
  return control ? `.card[data-id="${CSS.escape(row.dataset.id)}"] ${control}` : null;
}

function renderSessions() {
  // the agent filter shows once there is more than one agent to choose from (or one is chosen)
  elementById('agentFilter').style.display = seesSeveralAgents() || state.agent ? '' : 'none';
  renderProjectFilter();
  const sessions = visibleSessions();
  const show = { agent: new Set(sessions.map(session => session.agent || DEFAULT_AGENT)).size > 1 };
  const panel = elementById('sessions'), scrollTop = panel.scrollTop;
  const focusedControl = focusedRowControl(panel);
  panel.innerHTML = `
    <div class="card ${state.scope === ALL_SESSIONS ? 'sel' : ''}" data-id="all">
      <div class="row1"><span class="name">${escapeHtml(TEXT.allActivity)}</span></div>
      <div class="meta">${escapeHtml(TEXT.everySession)}</div>
    </div>
    <div class="sect"><span class="sect-name">${escapeHtml(TEXT.sessions)}</span> <span class="sect-end">${tagFilterHtml()}<span>${sessions.length}</span></span></div>
    <div class="sess-list">${sessionListHtml(sessions, show) || `<div class="empty">${escapeHtml(TEXT.noSessions)}</div>`}</div>${olderSessionsHtml()}`;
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

