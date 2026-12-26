'use strict';
// Session Observer dashboard — Home → Running as Cards: each running agent as a card of what it does now, for how long
// and what went wrong, from its events. It needs no window and no model, so every running agent has one. What waits on
// you is not here: it stands in full at the top of Home (home/render.js).
const CARD_CALL_MAX = 160;
const QUIET_SHOWN_MS = 3 * 60000; // a working agent with no event for this long says so
const QUIET_LONG_MS = 10 * 60000; // and in amber from here: it may be stuck

// how long it is in its state: working since your prompt, else since its last event; by the minute, so a card does not
// change every second
/**
 * @param {DashboardSession} session
 * @param {SessionActivity} activity
 */
function cardStateText(session, activity) {
  const since = activity === 'working' ? session.promptAt || session.last : session.last;
  // its turn ended, and only its subagents work on
  if (activity === 'working' && !session.busy) return `${TEXT.sessionState.working} · ${TEXT.home.subagentsRunning(runningSubagentsOf(session))}`;
  const text = TEXT.sessionState[activity];
  const ms = since ? Date.now() - Date.parse(since) : 0;
  return ms >= 60000 ? `${text} · ${formatAge(ms)}` : text;
}

// how long a working agent gave no sign of life. Not while the page is frozen or has lost its connection: its silence
// is the page's then.
/**
 * @param {DashboardSession} session
 * @param {SessionActivity} activity
 */
function cardQuietHtml(session, activity) {
  if (activity !== 'working' || !session.last || state.frozen || state.connectionLostAt) return '';
  const ms = Date.now() - Date.parse(session.last);
  if (ms < QUIET_SHOWN_MS) return '';
  return `<p class="ac-quiet${ms >= QUIET_LONG_MS ? ' long' : ''}" title="${escapeHtml(TEXT.home.quietTitle)}">${escapeHtml(TEXT.home.quietFor(formatAge(ms)))}</p>`;
}

// its newest tool call; none from an earlier turn
/** @param {DashboardSession} session */
function cardCallHtml(session) {
  const call = session.lastTool && session.lastTool.ts >= (session.promptAt || '') ? session.lastTool : null;
  return call ? `<p class="ac-call"><b>${escapeHtml(toolDisplayName(call.name))}</b> <span class="mono">${escapeHtml(shorten(call.arg, CARD_CALL_MAX))}</span></p>` : '';
}

// a click anywhere on the card opens its session; Focus brings its window to the front
/** @param {DashboardSession} session */
function activityCardHtml(session) {
  const activity = sessionActivity(session), name = homeSessionName(session), id = escapeHtml(session.id);
  const prompt = stripTags(session.lastPrompt || '').trim(), folder = baseName(session.cwd) || session.cwd || '';
  const reply = !session.busy && activity !== 'working' && session.lastReply ? session.lastReply : ''; // what its turn ended with
  return `<li class="ac act-${activity}" data-item="${id}">
      <p class="ac-state"><span class="${HOME_DOT[activity]}"></span>${escapeHtml(cardStateText(session, activity))}<span class="ac-agent">${escapeHtml(agentShortName(session.agent))}</span></p>${cardQuietHtml(session, activity)}
      <button class="ac-name" type="button" ${openAttributes(session)}>${escapeHtml(name)}</button>
      ${session.turns ? '' : `<p class="ac-prompt">${escapeHtml(TEXT.home.noPrompt)}${session.started ? ` · ${escapeHtml(TEXT.startedAt(cardTime(Date.parse(session.started))))}` : ''}</p>`}${prompt && prompt !== name ? `<p class="ac-prompt">${escapeHtml(prompt)}</p>` : ''}${summaryLineHtml(session)}${reply ? `<p class="ac-reply">${escapeHtml(reply)}</p>` : cardCallHtml(session)}
      <div class="ac-foot">${folder === name ? '' : waitProjectHtml(session)}${tileFactsHtml(session, 'idle')}${canFocusHere(session)
    ? `<button class="ac-focus" type="button" data-focus-session="${id}" title="${escapeHtml(TEXT.home.focusTitle)}" aria-label="${escapeHtml(TEXT.missionControl.focus(name))}">${iconSvg('focus')}${escapeHtml(TEXT.home.focus)}</button>` : ''}</div>${focusFailureHtml(session, 'view')}</li>`;
}
