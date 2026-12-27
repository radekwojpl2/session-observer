'use strict';
// Session Observer dashboard — Home → Running in Summary: each running agent as a card of what the optional model made of
// its turn (features/summaries), in place of its window. First what it waits on you for, then what it does now with the
// task and the steps, or the result once the turn ended. A turn with no summary yet shows its prompt and its last tool
// call, from the events. Nothing is asked of the server or the model for it: it is all in the session.
const LAST_CALL_MAX = 120;

// a permission or a question, with its command or text
/** @param {SessionWait} wait */
function cardWaitHtml(wait) {
  return `<div class="mc-wait"><b>${escapeHtml(waitTitle(wait))}</b>${waitPlaceHtml(wait)}${wait.text ? `<div class="mono">${escapeHtml(shorten(wait.text, WAIT_TEXT_MAX))}</div>` : ''}</div>`;
}

// a turn the model did not sum up yet: its prompt and its last tool call, then an older result, dimmed
/**
 * @param {DashboardSession} session
 * @param {TurnResult | null} older
 */
function unsummedTurnHtml(session, older) {
  const text = TEXT.summaries, prompt = stripTags(session.lastPrompt);
  const call = session.lastTool && session.lastTool.ts >= (session.promptAt || '') ? session.lastTool : null; // (not an earlier turn's)
  return (prompt ? `<p class="sum-task mc-prompt"><span>${escapeHtml(text.prompt)}:</span> ${escapeHtml(prompt)}</p>` : '')
    + (call ? `<p class="mc-call">${escapeHtml(text.lastCall)}: <span class="mono">${escapeHtml(`${toolDisplayName(call.name)} ${shorten(call.arg, LAST_CALL_MAX)}`)}</span></p>` : '')
    + (older ? `<div class="mc-older"><p class="sum-before">${escapeHtml(text.before)}</p><p>${resultLineHtml(older)}</p></div>` : '');
}

// a click on the card, or its Focus button, brings the agent's window to the front, where it has one to bring
/** @param {DashboardSession} session */
function summaryTileHtml(session) {
  const progress = currentProgress(session), result = latestResult(session);
  const ended = !session.busy && result && result.turn >= (session.turns || 0) ? result : null;
  const summed = progress || ended;
  const note = summed ? summaryNote(session, summed)
    : session.turns && !session.parent ? TEXT.summaries.waiting : ''; // (the model sums up no session that another one started)
  const id = escapeHtml(session.id), focusable = canFocusHere(session);
  return `<div class="mc-card sum-card"${focusable ? ` data-focus-session="${id}" title="${escapeHtml(TEXT.home.focusTitle)}"` : ''}>`
    + waitsOf(session).map(cardWaitHtml).join('')
    + `<div class="mc-card-body">${progress ? progressHtml(progress, isLive(session) && !isQuietSession(session)) : ended ? resultHtml(ended) : unsummedTurnHtml(session, result)}</div>`
    + (note ? `<p class="mc-card-note"><span class="sum-mark" aria-hidden="true">✦</span>${escapeHtml(note)}</p>` : '')
    + (focusable ? `<button class="mc-focus" type="button" data-focus-session="${id}" aria-label="${escapeHtml(TEXT.missionControl.focus(homeSessionName(session)))}">${iconSvg('focus')}${escapeHtml(TEXT.home.focus)}</button>` : '') + '</div>';
}
