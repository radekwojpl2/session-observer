'use strict';
// Session Observer dashboard — Home → Running as Cards: each running agent as a card of what it does now, for how long
// and what went wrong, from its events. It needs no window and no model, so every running agent has one. What waits on
// you is not here: it stands in full at the top of Home (home/render.js).
const CARD_CALL_MAX = 160;

// how long it is in its state: working since your prompt, else since its last event; by the minute, so a card does not
// change every second
function cardStateText(session, activity) {
  const since = activity === 'working' ? session.promptAt || session.last : session.last;
  const text = TEXT.sessionState[activity];
  const ms = since ? Date.now() - Date.parse(since) : 0;
  return ms >= 60000 ? `${text} · ${formatAge(ms)}` : text;
}

// its newest tool call; none from an earlier turn
function cardCallHtml(session) {
  const call = session.lastTool && session.lastTool.ts >= (session.promptAt || '') ? session.lastTool : null;
  return call ? `<p class="ac-call"><b>${escapeHtml(toolDisplayName(call.name))}</b> <span class="mono">${escapeHtml(shorten(call.arg, CARD_CALL_MAX))}</span></p>` : '';
}

// a click anywhere on the card opens its session; Focus brings its window to the front
function activityCardHtml(session) {
  const activity = sessionActivity(session), name = homeSessionName(session), id = escapeHtml(session.id);
  const prompt = stripTags(session.lastPrompt || '').trim();
  return `<li class="ac act-${activity}" data-item="${id}">
      <p class="ac-state"><span class="${HOME_DOT[activity]}"></span>${escapeHtml(cardStateText(session, activity))}<span class="ac-agent">${escapeHtml(agentShortName(session.agent))}</span></p>
      <button class="ac-name" type="button" ${openAttributes(session)}>${escapeHtml(name)}</button>
      ${prompt && prompt !== name ? `<p class="ac-prompt">${escapeHtml(prompt)}</p>` : ''}${summaryLineHtml(session)}${cardCallHtml(session)}
      <div class="ac-foot">${waitProjectHtml(session)}${tileFactsHtml(session, 'idle')}${canFocusHere(session)
    ? `<button class="ac-focus" type="button" data-focus-session="${id}" title="${escapeHtml(TEXT.home.focusTitle)}" aria-label="${escapeHtml(TEXT.missionControl.focus(name))}">${iconSvg('focus')}${escapeHtml(TEXT.home.focus)}</button>` : ''}</div></li>`;
}
