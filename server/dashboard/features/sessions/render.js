'use strict';
// Session Observer dashboard — the sessions panel: All activity, and each session in the range with a hover card.
// [state word, dot class] for each activity (session-activity.js)
const SESSION_STATUS = {
  needsYou: () => [TEXT.sessionState.needsYou, 'dot need'],
  working: () => [TEXT.sessionState.working, 'dot busy'],
  yourTurn: () => [TEXT.sessionState.live, 'dot on'],
  inactive: () => [TEXT.sessionState.inactive, 'dot'],
  ended: () => [TEXT.sessionState.ended, 'dot'],
};
const sessionStatus = session => SESSION_STATUS[sessionActivity(session)]();

// the name the model gave it (features/model-connection), else the start of its first prompt
const sessionTitle = session => session.modelName || stripTags(session.title) || baseName(session.cwd) || session.id.slice(0, 8);
// ✦ before a name a model made, so it is never taken for the user's own words; its tooltip names the model
const modelNameMarkHtml = session => (session.modelName
  ? `<span class="ai-mark" role="img" title="${escapeHtml(TEXT.modelNameMark(session.modelNameBy || ''))}" aria-label="${escapeHtml(TEXT.modelNameMark(session.modelNameBy || ''))}">✦</span>` : '');
// the text a search looks in: every name the session goes by
const sessionSearchText = session => [session.agentType, session.modelName, session.title, session.cwd, session.id].join(' ').toLowerCase();
// a session another one started under a name (an omp subagent: "LineCounter"), by that name first: its prompt is the
// task's boilerplate
const sessionName = session => (session.agentType && session.parent ? `${session.agentType} · ${sessionTitle(session)}` : sessionTitle(session));

// The orders of the sessions list. Only "activity" moves a session while it works; the others change only when a
// session starts or is renamed. "project" groups by folder (A–Z), newest started first inside each.
const byStarted = (a, b) => (b.started || b.last || '').localeCompare(a.started || a.last || '');
const byPinned = (a, b) => Number(!!b.pinned) - Number(!!a.pinned);
const projectOf = session => session.cwd || '';
const SESSION_ORDERS = {
  started: byStarted,
  activity: (a, b) => (b.last || '').localeCompare(a.last || ''),
  name: (a, b) => sessionName(a).localeCompare(sessionName(b), undefined, { sensitivity: 'base' }) || byStarted(a, b),
  project: (a, b) => (baseName(projectOf(a)) || '\uffff').localeCompare(baseName(projectOf(b)) || '\uffff', undefined, { sensitivity: 'base' })
    || projectOf(a).localeCompare(projectOf(b)) || byPinned(a, b) || byStarted(a, b),
};

// Pins bypass the date range and sort first within the chosen order or project group.
function visibleSessions() {
  const cutoff = rangeCutoffIso();
  const matchesSearch = session => !state.searchText
    || sessionSearchText(session).includes(state.searchText)
    || state.scope === session.id;
  const order = SESSION_ORDERS[state.sessionOrder] || byStarted;
  return [...state.sessions.values()]
    .filter(session => session.pinned || !cutoff || (session.last || '') >= cutoff)
    .filter(session => isAgentShown(session.agent || DEFAULT_AGENT) || state.scope === session.id)
    .filter(matchesSearch)
    .sort(state.sessionOrder === 'project' ? order : (a, b) => byPinned(a, b) || order(a, b));
}

function selectedRangeLabel() {
  const option = elementById('range').selectedOptions[0];
  return option ? option.textContent : '';
}

// a badge colored by agent, so Claude Code and Codex sessions tell apart at a glance
const agentBadgeHtml = (agent, className) =>
  `<span class="${className} agent-${agentKey(agent)}">${escapeHtml(agentName(agent))}</span>`;

function sessionChipsHtml(session) {
  return agentBadgeHtml(session.agent, 'chip')
    + (session.cwd ? `<span class="chip" title="${escapeHtml(session.cwd)}">${iconSvg('files')}${escapeHtml(baseName(session.cwd) || '?')}</span>` : '')
    + (session.model ? `<span class="chip">${escapeHtml(session.model)}</span>` : '')
    + (session.subagents ? `<span class="chip">${iconSvg('agents')}${session.subagents}</span>` : '')
    + (session.failures ? `<span class="chip"><span class="x">✕ ${session.failures}</span></span>` : '')
    + (session.context ? `<span class="chip" title="${escapeHtml(TEXT.ctxWindow)}">${escapeHtml(TEXT.ctxShort)} ${Math.round(session.context.pct * 100)}%</span>` : '');
}

function sessionPinHtml(session, className) {
  const pinTitle = session.pinned ? TEXT.home.unpinSession : TEXT.home.pinSession;
  return `<button class="session-pin ${className}" type="button" data-pin-session="${escapeHtml(session.id)}" title="${escapeHtml(pinTitle)}" aria-label="${escapeHtml(TEXT.home.pinSession)}" aria-pressed="${!!session.pinned}">${iconSvg('star')}</button>`;
}

// whether Focus can bring the session's window to the front: the server knows it (`canFocus`), and the dashboard runs
// on that machine (the server refuses another one)
const canFocusHere = session => !!session.canFocus && !isRemoteDashboard();

// brings the window the session's agent runs in to the front (features/sessions/controls.js): only while it can
// (canFocusHere). `labelled`: the word beside the icon.
function sessionFocusHtml(session, className, labelled = false) {
  if (!canFocusHere(session)) return '';
  return `<button class="session-focus ${className}" type="button" data-focus-session="${escapeHtml(session.id)}" title="${escapeHtml(TEXT.home.focusTitle)}" aria-label="${escapeHtml(TEXT.home.focusTitle)}">`
    + `${iconSvg('focus')}${labelled ? `<span>${escapeHtml(TEXT.home.focus)}</span>` : ''}</button>`;
}

// in or out of Compare (features/compare): the session's letter there while it is compared
function sessionCompareHtml(session) {
  const slot = compareSlotOf(session.id), full = slot < 0 && isCompareFull();
  const title = slot >= 0 ? TEXT.compare.remove : full ? TEXT.compare.full : TEXT.compare.addThis;
  return `<button class="session-compare ${slot >= 0 ? 'cmp-' + slot : ''}" type="button" data-compare-session="${escapeHtml(session.id)}" title="${escapeHtml(title)}" aria-label="${escapeHtml(TEXT.compare.addThis)}" aria-pressed="${slot >= 0}"${full ? ' aria-disabled="true"' : ''}>${slot >= 0 ? `<span class="cap">${COMPARE_LETTERS[slot]}</span>` : iconSvg('compare')}</button>`;
}

// The list shows the state dot and the title (up to two lines), and under it when, where and the agent; the rest is in a
// card that floats beside it on hover. The agent badge shows only when the list has sessions of more than one
// agent. A pin or a Compare letter sits before the title
// only while the session has one, and Focus while its agent's window can be brought to the front; the buttons only hover
// shows (pin, add to Compare, delete) float over the row's end.
function sessionCardHtml(session, show) {
  const [status, dotClass] = sessionStatus(session);
  const outputTokens = session.usage ? session.usage.output : 0;
  const lastTool = !session.ended && session.lastTool
    ? `<div class="meta">${escapeHtml(TEXT.lastLbl)} <b>${escapeHtml(toolDisplayName(session.lastTool.name))}</b> <span class="mono">${escapeHtml(shorten(session.lastTool.arg, 60))}</span></div>` : '';
  const name = modelNameMarkHtml(session) + escapeHtml(sessionName(session));
  const agentTag = show.agent ? agentBadgeHtml(session.agent, 'agent-tag') : '';
  const where = [session.last ? formatAgo(session.last) : '', baseName(session.cwd || '')].filter(Boolean).join(' · ');
  const meta = `${session.last ? escapeHtml(formatAgo(session.last)) : ''} · ${escapeHtml(countOf(session.turns || 0, 'turn'))} · ${escapeHtml(countOf(session.toolCalls || 0, 'tool'))}`
    + (outputTokens ? ` · ${escapeHtml(TEXT.outX(formatCompactNumber(outputTokens)))}` : '');
  const compared = compareSlotOf(session.id) >= 0, pin = sessionPinHtml(session, 'sidebar-session-pin');
  const deleteButton = `<button class="session-delete" type="button" data-delete-session="${escapeHtml(session.id)}" title="${escapeHtml(TEXT.deleteSessionTitle)}" aria-label="${escapeHtml(TEXT.deleteSessionTitle)}">×</button>`;
  return `<div class="card ${session.id === state.scope ? 'sel' : ''}" data-id="${escapeHtml(session.id)}">
        <div class="row1"><span class="${dotClass}" title="${status}"></span>${sessionFocusHtml(session, 'sidebar-session-focus')}${session.pinned ? pin : ''}${compared ? sessionCompareHtml(session) : ''}<span class="name">${name}</span><span class="sacts">${session.pinned ? '' : pin}${compared ? '' : sessionCompareHtml(session)}${deleteButton}</span></div>
        ${where || agentTag ? `<div class="sline"><span class="where">${escapeHtml(where)}</span>${agentTag}</div>` : ''}
        <template class="sdet"><div class="row1"><span class="name">${name}</span><span class="state"><span class="${dotClass}"></span>${status}</span></div>
        ${session.modelName ? `<div class="meta">${escapeHtml(TEXT.modelNameMark(session.modelNameBy || ''))}</div>` : ''}
        ${session.modelName && session.title ? `<div class="meta sprompt">${escapeHtml(TEXT.firstPromptLbl)} ${escapeHtml(shorten(stripTags(session.title), TITLE_PREVIEW_MAX))}</div>` : ''}
        <div class="meta">${meta}</div>${lastTool}
        <div class="chips">${sessionChipsHtml(session)}</div></template>
      </div>`;
}

// older day folders stay on disk until asked for
function olderSessionsHtml() {
  const { loadedFrom, olderDays } = state.history;
  if (!loadedFrom || !olderDays) return '';
  return `<button class="load-older" type="button" data-load-older title="${escapeHtml(TEXT.loadOlderTitle)}">${escapeHtml(TEXT.loadOlderSessions(loadedFrom))}</button>`;
}

// the cards, under a heading per folder when ordered by project
function sessionListHtml(sessions, show) {
  if (state.sessionOrder !== 'project') return sessions.map(session => sessionCardHtml(session, show)).join('');
  const groups = new Map();
  for (const session of sessions) {
    const key = projectOf(session);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(session);
  }
  return [...groups].map(([cwd, members]) => `<div class="sgrp" title="${escapeHtml(cwd)}">${escapeHtml(baseName(cwd) || TEXT.noProject)} <span>${members.length}</span></div>`
    + members.map(session => sessionCardHtml(session, show)).join('')).join('');
}

function renderSessions() {
  // the agent filter shows once there is more than one agent to choose from (or one is chosen)
  elementById('agentFilter').style.display = seesSeveralAgents() || state.agent ? '' : 'none';
  const sessions = visibleSessions();
  const show = { agent: new Set(sessions.map(session => session.agent || DEFAULT_AGENT)).size > 1 };
  const panel = elementById('sessions'), scrollTop = panel.scrollTop;
  const focusedPin = panel.contains(document.activeElement) && document.activeElement.dataset.pinSession;
  panel.innerHTML = `
    <div class="card ${state.scope === ALL_SESSIONS ? 'sel' : ''}" data-id="all">
      <div class="row1"><span class="name">${escapeHtml(TEXT.allActivity)}</span></div>
      <div class="meta">${escapeHtml(TEXT.everySession)}</div>
    </div>
    <div class="sect">${escapeHtml(TEXT.sessions)} <span class="sect-end"><span>${sessions.length}</span>${sessionsHideButtonHtml()}</span></div>
    <div class="sess-list">${sessionListHtml(sessions, show) || `<div class="empty">${escapeHtml(TEXT.noSessions)}</div>`}</div>${olderSessionsHtml()}`;
  panel.scrollTop = scrollTop;
  if (focusedPin) panel.querySelector(`[data-pin-session="${CSS.escape(focusedPin)}"]`)?.focus({ preventScroll: true });
  renderSessionHoverCard(); // the list was rebuilt: refresh (or hide) the hover card
}

// The hover card: one floating box beside the list (a box inside the list would be clipped by its scrolling).
let hoveredSessionId = null;

function sessionHoverCard() {
  return elementById('sesstip') || document.body.appendChild(Object.assign(document.createElement('div'), { id: 'sesstip' }));
}

function renderSessionHoverCard() {
  const hoverCard = sessionHoverCard();
  const card = hoveredSessionId && elementById('sessions').querySelector(`.card[data-id="${CSS.escape(hoveredSessionId)}"]`);
  const details = card?.querySelector('template.sdet');
  if (!details) {
    hoverCard.style.display = 'none';
    return;
  }
  hoverCard.innerHTML = details.innerHTML;
  hoverCard.style.display = 'block';
  const cardBox = card.getBoundingClientRect(), hoverBox = hoverCard.getBoundingClientRect();
  hoverCard.style.left = Math.min(innerWidth - hoverBox.width - 8, cardBox.right + 8) + 'px';
  hoverCard.style.top = Math.max(8, Math.min(innerHeight - hoverBox.height - 8, cardBox.top)) + 'px';
}

function hoverSession(sessionId) {
  if (sessionId === hoveredSessionId) return;
  hoveredSessionId = sessionId;
  renderSessionHoverCard();
}

