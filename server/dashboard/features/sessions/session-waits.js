'use strict';
// Session Observer dashboard — what the session you look at waits for: one amber banner over each of its views, with the
// whole command or question and a button to its window, as on Home. It stays in place while the view under it scrolls.

// the session the banner is of: the one the session views show, never on Home, Usage, Compare and Left behind
function bannerSession() {
  if (isWorkspaceView(state.view) || !hasOneSession()) return null;
  return state.sessions.get(state.scope) || [...state.sessions.values()][0] || null;
}

/** @param {DashboardSession | null} session */
function sessionWaitsHtml(session) {
  const waits = session ? waitsOf(session) : [];
  if (!session || !waits.length) return '';
  return `<section class="swaits" aria-label="${escapeHtml(TEXT.home.needsYou)}"><div class="swaits-asks">${waits.map(bigWaitHtml).join('')}</div>`
    + (canFocusHere(session) ? `<button class="hot-btn" type="button" data-focus-session="${escapeHtml(session.id)}" title="${escapeHtml(TEXT.home.focusTitle)}">${iconSvg('focus')}${escapeHtml(TEXT.home.focus)}</button>` : '') + focusFailureHtml(session, 'view') + '</section>';
}

let lastSessionWaitsHtml = '';
function renderSessionWaits() {
  const html = sessionWaitsHtml(bannerSession());
  if (html === lastSessionWaitsHtml) return;
  lastSessionWaitsHtml = html;
  elementById('sessionWaits').innerHTML = html;
}

function initSessionWaitsControls() {
  elementById('sessionWaits').addEventListener('click', event => {
    const focusButton = closestTo(event, '[data-focus-session]');
    if (focusButton) void focusSessionWindow(focusButton);
  });
}
