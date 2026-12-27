'use strict';
// Session Observer dashboard — Sessions panel, the controls: a click picks the scope, hovering shows the hover card.
/** @type {Set<string>} */
const pendingSessionPins = new Set();

// a pin button's click, or * for the selected session (features/shortcuts), which has no button to press
/** @param {HTMLButtonElement} button */
const toggleSessionPin = button => setSessionPin(dataOf(button, 'pinSession'), button.getAttribute('aria-pressed') !== 'true', button);

function toggleSelectedSessionPin() {
  const session = state.sessions.get(state.scope);
  if (session) void setSessionPin(session.id, !session.pinned);
}

/**
 * @param {string} id
 * @param {boolean} pin
 * @param {HTMLButtonElement} [button]
 */
async function setSessionPin(id, pin, button) {
  if (pendingSessionPins.has(id)) return;
  pendingSessionPins.add(id);
  button?.setAttribute('aria-disabled', 'true');
  try {
    const { error } = await askServer(pin ? 'PUT /api/sessions/<id>/pin' : 'DELETE /api/sessions/<id>/pin', { id });
    if (error !== null) {
      alert(TEXT.home.pinFailed(error));
      return;
    }
    if (!state.connected || state.frozen) {
      await loadSessions();
      const held = state.frozenSessions?.get(id); // a frozen Home shows the pin too
      if (held) state.frozenSessions?.set(id, { ...held, pinned: pin });
      scheduleRender('sessions', 'mid');
    }
  } catch (error) {
    alert(TEXT.home.pinFailed(/** @type {Error} */ (error).message));
  } finally {
    pendingSessionPins.delete(id);
    button?.removeAttribute('aria-disabled');
  }
}

// why the last Focus failed, beside its button until the next one or FOCUS_FAILURE_MS: { id, place, text }. place: where
// the button was ('list', 'pin' or 'view'), as a session can have one in each.
const FOCUS_FAILURE_MS = 30000;
/** @type {FocusFailure | null} */
let focusFailure = null;
/** @param {FocusFailure | null} failure */
function showFocusFailure(failure) {
  focusFailure = failure;
  scheduleRender('sessions', 'header');
  if (failure) setTimeout(() => { if (focusFailure === failure) showFocusFailure(null); }, FOCUS_FAILURE_MS);
}
/**
 * @param {DashboardSession} session
 * @param {FocusPlace} place
 */
const focusFailureHtml = (session, place) => (focusFailure && focusFailure.id === session.id && focusFailure.place === place
  ? `<p class="focus-failed" role="alert">${escapeHtml(focusFailure.text)}</p>` : '');

/** @type {Set<string>} */
const sessionsBeingFocused = new Set();
// Focus: the server brings the window the session's agent runs in to the front; a refusal says why
/** @param {HTMLElement} pressed a button, or a whole card of Mission control */
async function focusSessionWindow(pressed) {
  const button = pressed instanceof HTMLButtonElement ? pressed : null;
  if (button) button.disabled = true;
  try {
    await focusWindowOf(dataOf(pressed, 'focusSession'), pressed.closest('#sessions') ? 'list' : pressed.closest('.hpins') ? 'pin' : 'view');
  } finally {
    if (button) button.disabled = false;
  }
}

/**
 * @param {string} id
 * @param {FocusPlace} place
 */
async function focusWindowOf(id, place) {
  if (sessionsBeingFocused.has(id)) return;
  sessionsBeingFocused.add(id);
  if (focusFailure) showFocusFailure(null);
  let failure;
  try {
    const { answer, error, status } = await askServer('POST /api/sessions/<id>/focus', { id });
    if (answer?.ok) return;
    const reason = answer?.reason === 'ended' ? 'gone' : answer?.reason || (status === 403 ? 'remote' : null);
    failure = /** @type {Record<string, string>} */ (/** @type {unknown} */ (TEXT.home.focusFailed))[/** @type {string} */ (reason)] || TEXT.home.focusFailed.other(reason || error || `HTTP ${status}`);
  } catch (error) {
    failure = TEXT.home.focusFailed.other(/** @type {Error} */ (error).message);
  } finally {
    sessionsBeingFocused.delete(id);
  }
  showFocusFailure({ id, place, text: failure });
}

/** @param {HTMLButtonElement} button */
async function deleteSessionFromDashboard(button) {
  const id = dataOf(button, 'deleteSession');
  const session = state.sessions.get(id);
  if (!confirm(TEXT.deleteSessionConfirm(session ? sessionName(session) : id))) return;
  button.disabled = true;
  let failure;
  try {
    const { error } = await askServer('DELETE /api/sessions/<id>', { id });
    if (error === null) return;
    failure = error;
  } catch (error) {
    failure = /** @type {Error} */ (error).message;
  }
  button.disabled = false;
  alert(TEXT.deleteSessionFailed(failure)); // the session stays: say so, or the click looks ignored
}

/** @param {HTMLButtonElement} button */
async function loadOlderSessions(button) {
  button.disabled = true;
  try {
    const { answer } = await askServer('POST /api/history/older', {});
    if (answer) state.history = answer; // the server also sends history, which reloads the page's data
  } catch { /* server down */ }
  button.disabled = false;
}

// ---- switching sessions from the keyboard (features/shortcuts): the list's order, All activity first

// the sessions panel scrolls just enough to show the selected card
function revealSelectedSession() {
  renderSessions();
  const panel = elementById('sessions');
  const card = panel.querySelector('.card.sel');
  if (!card) return;
  const cardBox = card.getBoundingClientRect(), panelBox = panel.getBoundingClientRect();
  if (cardBox.top < panelBox.top) panel.scrollTop -= panelBox.top - cardBox.top;
  else if (cardBox.bottom > panelBox.bottom) panel.scrollTop += cardBox.bottom - panelBox.bottom;
}

/** @param {string} id */
function selectSessionFromKeyboard(id) {
  openSessionViews(id); // from Home, Usage or Compare, on to the session's views (app/views.js)
  if (id === state.scope) return;
  void selectScope(id);
  revealSelectedSession();
}

// the next (+1) or previous (-1) entry of the sessions panel
/** @param {number} direction */
function selectAdjacentSession(direction) {
  const ids = [ALL_SESSIONS, ...listedSessions().map(session => session.id)];
  const index = ids.indexOf(state.scope);
  const next = index < 0 ? 0 : Math.max(0, Math.min(ids.length - 1, index + direction));
  selectSessionFromKeyboard(ids[next]);
}

// the next session waiting on you, longest-waiting first, round and round
function selectNextSessionNeedingYou() {
  const ids = sessionsNeedingYou([...state.sessions.values()]).map(session => session.id);
  if (!ids.length) return;
  selectSessionFromKeyboard(ids[(ids.indexOf(state.scope) + 1) % ids.length]);
}

// the window that waits on you the longest, of those Focus can bring to the front
const longestWaitingWindow = () => sessionsNeedingYou([...state.sessions.values()]).find(canFocusHere);
// a failure shows on its row in the list; on Home, or when that row is not in sight, on its tile on Home
async function focusLongestWaiting() {
  const session = longestWaitingWindow();
  if (!session) return;
  const row = elementById('sessions').querySelector(`.card[data-id="${CSS.escape(session.id)}"]`);
  const inList = state.view !== 'home' && !!row?.getClientRects().length; // (none when the list is hidden)
  await focusWindowOf(session.id, inList ? 'list' : 'view');
  if (!inList && focusFailure?.id === session.id) goToWaits(session.id);
}

function initSessionsControls() {
  elementById('sessions').onclick = event => {
    const pinButton = closestOfKind(event, '[data-pin-session]', HTMLButtonElement);
    if (pinButton) return toggleSessionPin(pinButton);
    const focusButton = closestTo(event, '[data-focus-session]');
    if (focusButton) return void focusSessionWindow(focusButton);
    const compareButton = closestTo(event, '[data-compare-session]');
    if (compareButton) return toggleCompared(dataOf(compareButton, 'compareSession'));
    const deleteButton = closestOfKind(event, '[data-delete-session]', HTMLButtonElement);
    if (deleteButton) {
      event.preventDefault();
      event.stopPropagation();
      return deleteSessionFromDashboard(deleteButton);
    }
    const olderButton = closestOfKind(event, '[data-load-older]', HTMLButtonElement);
    if (olderButton) return loadOlderSessions(olderButton);
    if (closestTo(event, '[data-list-toggle]')) {
      narrowListOpen = !narrowListOpen;
      return renderSessions();
    }
    const moreButton = closestTo(event, '[data-more-sessions]');
    if (moreButton) {
      const folder = dataOf(moreButton, 'moreSessions');
      if (!foldersShownWhole.delete(folder)) foldersShownWhole.add(folder);
      return renderSessions();
    }
    const card = closestTo(event, '.card');
    if (!card) return;
    // with Linked on, the linked tab beside this one opens it too; from Home or Usage, this tab then stays (features/linked)
    if (!sendLinkedSession(dataOf(card, 'id'))) {
      openSessionViews(dataOf(card, 'id')); // from Home, Usage or Compare, on to the session's views (app/views.js)
      void selectScope(dataOf(card, 'id'));
    }
    if (isSessionsOverlay()) setSessionsHidden(true); // over the view (size.js): picked, it gives the view back
  };
  initSessionsSizeControls();
  elementById('sessions').addEventListener('mouseover', event => hoverSession(closestTo(event, '.sess-list .card')?.dataset.id ?? null));
  elementById('sessions').addEventListener('mouseleave', () => hoverSession(null));
  elementById('sessions').addEventListener('scroll', () => { if (hoveredSessionId) hoverSession(null); });
  // a link to a session started by, or starting, another (links.js) opens that session on its Route, wherever it is
  document.addEventListener('click', event => {
    const link = closestTo(event, '[data-open-session]');
    if (!link) return;
    event.preventDefault();
    event.stopPropagation();
    if (sendLinkedSession(dataOf(link, 'openSession'))) return; // a linked tab beside this one opens it (features/linked)
    openSessionView('route', link.dataset.openSession);
    void selectScope(dataOf(link, 'openSession'));
  }, true);
}
