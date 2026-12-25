'use strict';
// Session Observer dashboard — Sessions panel, the controls: a click picks the scope, hovering shows the hover card.
const pendingSessionPins = new Set();

// a pin button's click, or * for the selected session (features/shortcuts), which has no button to press
/** @param {HTMLButtonElement} button */
const toggleSessionPin = button => setSessionPin(/** @type {string} */ (button.dataset.pinSession), button.getAttribute('aria-pressed') !== 'true', button);

function toggleSelectedSessionPin() {
  const session = state.sessions.get(state.scope);
  if (session) void setSessionPin(session.id, !session.pinned);
}

/** @param {string} id @param {boolean} pin @param {HTMLButtonElement} [button] */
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
      scheduleRender('sessions', 'mid');
    }
  } catch (error) {
    alert(TEXT.home.pinFailed(/** @type {Error} */ (error).message));
  } finally {
    pendingSessionPins.delete(id);
    button?.removeAttribute('aria-disabled');
  }
}

// Focus: the server brings the window the session's agent runs in to the front; a refusal says why
/** @param {HTMLButtonElement} button */
async function focusSessionWindow(button) {
  if (button.disabled) return;
  button.disabled = true;
  let failure;
  try {
    const { answer, error, status } = await askServer('POST /api/sessions/<id>/focus', { id: /** @type {string} */ (button.dataset.focusSession) });
    if (answer?.ok) return;
    const reason = answer?.reason === 'ended' ? 'gone' : answer?.reason || (status === 403 ? 'remote' : null);
    failure = /** @type {Record<string, string>} */ (/** @type {unknown} */ (TEXT.home.focusFailed))[/** @type {string} */ (reason)] || TEXT.home.focusFailed.other(reason || error || `HTTP ${status}`);
  } catch (error) {
    failure = TEXT.home.focusFailed.other(/** @type {Error} */ (error).message);
  } finally {
    button.disabled = false;
  }
  alert(failure);
}

/** @param {HTMLButtonElement} button */
async function deleteSessionFromDashboard(button) {
  const id = /** @type {string} */ (button.dataset.deleteSession);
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
  if (id === state.scope) return;
  openSessionViews(id); // from Home, Usage or Compare, on to the session's views (app/views.js)
  void selectScope(id);
  revealSelectedSession();
}

// the next (+1) or previous (-1) entry of the sessions panel
/** @param {number} direction */
function selectAdjacentSession(direction) {
  const ids = [ALL_SESSIONS, ...visibleSessions().map(session => session.id)];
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

function initSessionsControls() {
  elementById('sessions').onclick = event => {
    const pinButton = /** @type {Element} */ (event.target).closest('[data-pin-session]');
    if (pinButton) return toggleSessionPin(/** @type {HTMLButtonElement} */ (pinButton));
    const focusButton = /** @type {Element} */ (event.target).closest('[data-focus-session]');
    if (focusButton) return void focusSessionWindow(/** @type {HTMLButtonElement} */ (focusButton));
    const compareButton = /** @type {Element} */ (event.target).closest('[data-compare-session]');
    if (compareButton) return toggleCompared(/** @type {string} */ (compareButton.dataset.compareSession));
    const deleteButton = /** @type {Element} */ (event.target).closest('[data-delete-session]');
    if (deleteButton) {
      event.preventDefault();
      event.stopPropagation();
      return deleteSessionFromDashboard(/** @type {HTMLButtonElement} */ (deleteButton));
    }
    const olderButton = /** @type {Element} */ (event.target).closest('[data-load-older]');
    if (olderButton) return loadOlderSessions(/** @type {HTMLButtonElement} */ (olderButton));
    const card = /** @type {Element} */ (event.target).closest('.card');
    if (!card) return;
    // with Linked on, the linked tab beside this one opens it too; from Home or Usage, this tab then stays (features/linked)
    if (!sendLinkedSession(/** @type {string} */ (card.dataset.id))) {
      openSessionViews(/** @type {string} */ (card.dataset.id)); // from Home, Usage or Compare, on to the session's views (app/views.js)
      void selectScope(/** @type {string} */ (card.dataset.id));
    }
    if (isSessionsOverlay()) setSessionsHidden(true); // over the view (size.js): picked, it gives the view back
  };
  initSessionsSizeControls();
  elementById('sessions').addEventListener('mouseover', event => hoverSession(/** @type {Element} */ (event.target).closest('.sess-list .card')?.dataset.id ?? null));
  elementById('sessions').addEventListener('mouseleave', () => hoverSession(null));
  elementById('sessions').addEventListener('scroll', () => { if (hoveredSessionId) hoverSession(null); });
  // a link to a session started by, or starting, another (links.js) opens that session on its Route, wherever it is
  document.addEventListener('click', event => {
    const link = /** @type {Element} */ (event.target).closest('[data-open-session]');
    if (!link) return;
    event.preventDefault();
    event.stopPropagation();
    if (sendLinkedSession(/** @type {string} */ (link.dataset.openSession))) return; // a linked tab beside this one opens it (features/linked)
    openSessionView('route', link.dataset.openSession);
    void selectScope(/** @type {string} */ (link.dataset.openSession));
  }, true);
}
