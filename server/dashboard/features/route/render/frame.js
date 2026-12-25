'use strict';
// Session Observer dashboard — Route view, around the drawing: the turn's header, the scroll box and the turn navigator.

// What a running turn is doing right now: running tools on the main line, subagents still working, a permission
// prompt waiting on you, or — with nothing else in flight — the model generating its next step.
/**
 * @param {RouteModel | undefined} model
 * @param {number} now
 */
function describeRouteActivity(model, now) {
  if (!model) return '';
  const parts = [];
  const runningBranches = model.branches.filter(branch => !branch.closed && branch.running);
  for (const stop of model.stops) {
    if (!stop.running || stop.onBranch) continue;
    const what = `${stop.label}${stop.detail ? ' ' + truncateToColumns(baseName(String(stop.detail)), 40) : ''}`;
    parts.push(TEXT.runningX(what, formatDuration(now - /** @type {number} */ (stop.startedAt))));
  }
  if (runningBranches.length) parts.push(TEXT.subagentsWorking(runningBranches.length));
  const lastMainStop = model.lastMainStopIndex != null ? model.stops[model.lastMainStopIndex] : null;
  if (!parts.length) {
    parts.push(lastMainStop?.label === TEXT.event.permission ? TEXT.waitingPermission : TEXT.modelGenerating(formatDuration(Math.max(0, now - model.lastEventTime))));
  }
  return parts.join(' · ');
}

// a prelude that holds only a compaction (a /compact after the last turn) says so, not that it is unfinished; one whose
// compaction never ended, in a session that went quiet, is unfinished
/**
 * @param {boolean} isLive
 * @param {DashboardEvent | null} endEvent
 * @param {DashboardTurn} turn
 */
function routeStateHtml(isLive, endEvent, turn, isWaiting) {
  if (isWaiting) return `<span class="dot need"></span>${escapeHtml(TEXT.sessionState.needsYou)}`;
  if (!endEvent && isBetweenTurns(turn)) {
    if (!turn.compacting) return `<span style="color:var(--ok)">✓</span> ${escapeHtml(TEXT.event.compacted)}`;
    if (isCompactionRunning(turn)) return `<span class="dot busy"></span>${escapeHtml(TEXT.event.compacting)}`;
  }
  if (isLive) return `<span class="dot busy"></span>${escapeHtml(TEXT.running)}`;
  if (!endEvent) return `<span class="dot"></span>${escapeHtml(TEXT.unfinished)}`;
  if (endEvent.event === 'StopFailure') return `<span class="err">✕</span> ${escapeHtml(TEXT.failedLc)}`;
  if (endEvent.event === 'Interrupt') return `<span class="muted">■</span> ${escapeHtml(TEXT.interrupted)}`;
  return `<span style="color:var(--ok)">✓</span> ${escapeHtml(TEXT.event.done)}`;
}

// live: what it is doing now, and the latest thing the model wrote in this turn
/** @param {RouteModel} model */
function routeNowHtml(model) {
  const now = Date.now();
  const written = model.lastText
    ? ` · “${escapeHtml(shorten(model.lastText.text, 220))}” <span class="muted">${escapeHtml(TEXT.ago(formatAge(now - model.lastText.ts)))}</span>` : '';
  return `<div class="la"><b>${escapeHtml(TEXT.nowLbl)}</b> <span class="act">${escapeHtml(describeRouteActivity(model, now))}</span>${written}</div>`;
}

// what the session waits for you to answer, in full, with Focus where its window can come to the front
function routeWaitsHtml(session, waits) {
  return `<div class="rwait"><div class="rwait-asks">${waits.map(waitHtml).join('')}</div>`
    + (canFocusHere(session) ? `<button class="session-focus vbtn-primary" type="button" data-focus-session="${escapeHtml(session.id)}" title="${escapeHtml(TEXT.home.focusTitle)}">${escapeHtml(TEXT.home.bringToFront)}</button>` : '') + '</div>';
}

// The view's header, on the band: a meta line (agent, project, model, thinking level, state), the session's title, and
// the focused turn as chips (steps, tools, subagents, context, problems); while the turn runs, what it is doing now, or
// what it asks you.
/**
 * @param {DashboardTurn} turn
 * @param {RouteModel} model
 * @param {boolean} isLive
 * @param {DashboardTurn[]} sessionTurns
 */
function routeHeaderHtml(turn, model, isLive, sessionTurns) {
  const session = state.sessions.get(turn.sessionId);
  const waits = isLive && session ? waitsOf(session) : [];
  const modelName = String(turnModel(turn) || session?.model || '').replace(/^claude-/, '');
  const effort = turnEffort(turn);
  const meta = [agentName(agentOfSession(turn.sessionId)), baseName(session?.cwd), modelName, effort ? effortLevelName(effort) : '']
    .filter(Boolean).map(escapeHtml).join(' · ');
  const title = session ? stripTags(sessionName(session)) : '';
  /**
   * @param {string} text
   * @param {string} [extra]
   */
  const chip = (text, extra = '') => `<span class="vchip${extra}">${text}</span>`;
  const context = contextBadgeHtml(turnContextInfo(sessionTurns, turn));
  const chips = [
    chip(escapeHtml(countOf(model.stepCount, 'step'))),
    chip(escapeHtml(countOf(model.toolCount, 'tool'))),
    model.branches.length ? chip(escapeHtml(countOf(model.branches.length, 'subagent'))) : '',
    context ? chip(context, ' vchip-ctx') : '',
    model.problemCount ? chip(escapeHtml(countOf(model.problemCount, 'problem')), ' err') : '',
  ].join('');
  return `<header class="vhead rhead${isLive ? ' live' : ''}"><div class="vhead-main">`
    + `<div class="vhead-meta">${meta}${meta ? ' · ' : ''}<span class="state">${routeStateHtml(isLive, model.endEvent, turn, waits.length > 0)}</span></div>`
    + `<h2 class="vhead-title">${escapeHtml(title || shorten(stripTags(turn.prompt ?? preludeTitle(turn)), 120))}</h2>`
    + (waits.length ? routeWaitsHtml(session, waits) : isLive ? `<div class="vhead-sub">${routeNowHtml(model)}</div>` : '')
    + `<div class="vhead-chips">${chips}</div></div></header>`;
}

// previous / next turn, position, and a way back to the live (latest) turn: a glass pill at the view's foot
/**
 * @param {DashboardTurn} turn
 * @param {DashboardTurn | null | undefined} pinned
 * @param {DashboardTurn[]} sessionTurns
 */
function turnNavigatorHtml(turn, pinned, sessionTurns) {
  const index = sessionTurns.indexOf(turn);
  /**
   * @param {DashboardTurn | undefined} target
   * @param {string} label
   * @param {boolean} [primary]
   */
  const navButton = (target, label, primary) => (target
    ? `<button class="seg${primary ? ' primary' : ''}" data-key="${escapeHtml(target.key)}" title="${escapeHtml(formatTime(target.start) + ' · ' + shorten(target.prompt ?? preludeTitle(target), 120))}">${label}</button>`
    : `<button class="seg" disabled>${label}</button>`);
  const position = TEXT.turnOf(index + 1, sessionTurns.length);
  const follow = pinned
    ? `<button class="seg" data-follow>${escapeHtml(TEXT.backToLatest)}</button>`
    : `<span class="rlive"><span class="dot busy"></span> ${escapeHtml(TEXT.showingLatest)}</span>`;
  return `<nav class="vpill lhist">${navButton(sessionTurns[index - 1], escapeHtml(TEXT.prevTurn))}<span class="rpos">${escapeHtml(position)}</span>${navButton(sessionTurns[index + 1], escapeHtml(TEXT.nextTurn), true)}${follow}</nav>`;
}

// header + scroll box (the turns as tiles) + turn navigator around a drawn route
/** @param {Pick<RouteDrawing, 'focused' | 'pinned' | 'sessionTurns' | 'models'> & { boxHeight: number, svg: string, focusedY: number }} options */
function routeFrameHtml({ focused, pinned, sessionTurns, models, svg, focusedY }) {
  const model = models.get(focused.key) || buildRouteModel(focused);
  const isLive = !model.endEvent && isTurnRunning(focused);
  return `<div class="route">${routeHeaderHtml(focused, model, isLive, sessionTurns)}`
    + `<div class="mscroll" data-focus="${escapeHtml(focused.key)}" data-fy="${isFinite(focusedY) ? focusedY : 0}">${svg}</div>`
    + turnNavigatorHtml(focused, pinned, sessionTurns) + '</div>';
}
