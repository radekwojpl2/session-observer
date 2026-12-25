'use strict';
// Session Observer dashboard — Sessions panel, the controls: a click picks the scope, hovering shows the hover card.
const pendingSessionPins = new Set();

// a pin button's click, or * for the selected session (features/shortcuts), which has no button to press
const toggleSessionPin = button => setSessionPin(button.dataset.pinSession, button.getAttribute('aria-pressed') !== 'true', button);

function toggleSelectedSessionPin() {
  const session = state.sessions.get(state.scope);
  if (session) void setSessionPin(session.id, !session.pinned);
}

async function setSessionPin(id, pin, button) {
  if (pendingSessionPins.has(id)) return;
  pendingSessionPins.add(id);
  button?.setAttribute('aria-disabled', 'true');
  const method = pin ? 'PUT' : 'DELETE';
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(id)}/pin`, { method });
    if (!response.ok) {
      alert(TEXT.home.pinFailed(await failureOfResponse(response)));
      return;
    }
    if (!state.connected || state.frozen) {
      await loadSessions();
      scheduleRender('sessions', 'mid');
    }
  } catch (error) {
    alert(TEXT.home.pinFailed(error.message));
  } finally {
    pendingSessionPins.delete(id);
    button?.removeAttribute('aria-disabled');
  }
}

// why the last Focus failed, beside its button until the next one or FOCUS_FAILURE_MS: { id, place, text }. place: where
// the button was ('list', 'pin' or 'view'), as a session can have one in each.
const FOCUS_FAILURE_MS = 30000;
let focusFailure = null;
function showFocusFailure(failure) {
  focusFailure = failure;
  scheduleRender('sessions', 'header');
  if (failure) setTimeout(() => { if (focusFailure === failure) showFocusFailure(null); }, FOCUS_FAILURE_MS);
}
const focusFailureHtml = (session, place) => (focusFailure && focusFailure.id === session.id && focusFailure.place === place
  ? `<p class="focus-failed" role="alert">${escapeHtml(focusFailure.text)}</p>` : '');

// Focus: the server brings the window the session's agent runs in to the front; a refusal says why
async function focusSessionWindow(button) {
  if (button.disabled) return;
  button.disabled = true;
  try {
    await focusWindowOf(button.dataset.focusSession, button.closest('#sessions') ? 'list' : button.closest('.hpins') ? 'pin' : 'view');
  } finally {
    button.disabled = false;
  }
}

async function focusWindowOf(id, place) {
  if (focusFailure) showFocusFailure(null);
  let failure;
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(id)}/focus`, { method: 'POST' });
    const result = await response.json().catch(() => ({}));
    if (result.ok) return;
    const reason = result.reason === 'ended' ? 'gone' : result.reason || (response.status === 403 ? 'remote' : null);
    failure = TEXT.home.focusFailed[reason] || TEXT.home.focusFailed.other(reason || result.error || `HTTP ${response.status}`);
  } catch (error) {
    failure = TEXT.home.focusFailed.other(error.message);
  }
  showFocusFailure({ id, place, text: failure });
}

async function deleteSessionFromDashboard(button) {
  const id = button.dataset.deleteSession;
  const session = state.sessions.get(id);
  if (!confirm(TEXT.deleteSessionConfirm(session ? sessionName(session) : id))) return;
  button.disabled = true;
  let failure;
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (response.ok) return;
    failure = await failureOfResponse(response);
  } catch (error) {
    failure = error.message;
  }
  button.disabled = false;
  alert(TEXT.deleteSessionFailed(failure)); // the session stays: say so, or the click looks ignored
}

async function loadOlderSessions(button) {
  button.disabled = true;
  try {
    const response = await fetch('/api/history/older', { method: 'POST' });
    if (response.ok) state.history = await response.json(); // the server also sends history, which reloads the page's data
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

function selectSessionFromKeyboard(id) {
  openSessionViews(id); // from Home, Usage or Compare, on to the session's views (app/views.js)
  if (id === state.scope) return;
  void selectScope(id);
  revealSelectedSession();
}

// the next (+1) or previous (-1) entry of the sessions panel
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
function focusLongestWaiting() {
  const session = longestWaitingWindow();
  if (session) void focusWindowOf(session.id, state.view === 'home' ? 'view' : 'list'); // where a failure is seen
}

function initSessionsControls() {
  elementById('sessions').onclick = event => {
    const pinButton = event.target.closest('[data-pin-session]');
    if (pinButton) return toggleSessionPin(pinButton);
    const focusButton = event.target.closest('[data-focus-session]');
    if (focusButton) return void focusSessionWindow(focusButton);
    const compareButton = event.target.closest('[data-compare-session]');
    if (compareButton) return toggleCompared(compareButton.dataset.compareSession);
    const deleteButton = event.target.closest('[data-delete-session]');
    if (deleteButton) {
      event.preventDefault();
      event.stopPropagation();
      return deleteSessionFromDashboard(deleteButton);
    }
    const olderButton = event.target.closest('[data-load-older]');
    if (olderButton) return loadOlderSessions(olderButton);
    if (event.target.closest('[data-list-toggle]')) {
      narrowListOpen = !narrowListOpen;
      return renderSessions();
    }
    const moreButton = event.target.closest('[data-more-sessions]');
    if (moreButton) {
      const folder = moreButton.dataset.moreSessions;
      if (!foldersShownWhole.delete(folder)) foldersShownWhole.add(folder);
      return renderSessions();
    }
    const card = event.target.closest('.card');
    if (!card) return;
    // with Linked on, the linked tab beside this one opens it too; from Home or Usage, this tab then stays (features/linked)
    if (!sendLinkedSession(card.dataset.id)) {
      openSessionViews(card.dataset.id); // from Home, Usage or Compare, on to the session's views (app/views.js)
      void selectScope(card.dataset.id);
    }
    if (isSessionsOverlay()) setSessionsHidden(true); // over the view (size.js): picked, it gives the view back
  };
  initSessionsSizeControls();
  elementById('sessions').addEventListener('mouseover', event => hoverSession(event.target.closest('.sess-list .card')?.dataset.id ?? null));
  elementById('sessions').addEventListener('mouseleave', () => hoverSession(null));
  elementById('sessions').addEventListener('scroll', () => { if (hoveredSessionId) hoverSession(null); });
  // a link to a session started by, or starting, another (links.js) opens that session on its Route, wherever it is
  document.addEventListener('click', event => {
    const link = event.target.closest('[data-open-session]');
    if (!link) return;
    event.preventDefault();
    event.stopPropagation();
    if (sendLinkedSession(link.dataset.openSession)) return; // a linked tab beside this one opens it (features/linked)
    openSessionView('route', link.dataset.openSession);
    void selectScope(link.dataset.openSession);
  }, true);
}
