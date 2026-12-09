'use strict';
// Session Observer dashboard — Screens, the controls: while the view shows and the page is in sight, the text of each
// tile's terminal is fetched again every SCREEN_REFRESH_MS, one tile at a time (GET /api/sessions/<id>/text). It is
// kept here, by session, so a redraw of the view puts it straight back (showScreenTexts). A click on a tile is Focus
// (features/home/controls.js handles [data-focus-session] in every view).
const SCREEN_REFRESH_MS = 1500;
// session id → { screen?: the newest text, reason?: why there is no newer one }
const screenTexts = new Map();
let screenRefreshing = false;

// puts the text already fetched in the view's tiles, after a redraw (app/views.js)
function showScreenTexts(box) {
  const tiles = [...box.querySelectorAll('[data-screen-text]')];
  for (const tile of tiles) showScreenText(tile.dataset.screenText, box);
  // a tile with nothing yet (the view just opened, or a session just started) gets it now
  if (tiles.some(tile => !screenTexts.has(tile.dataset.screenText))) void refreshScreenTexts();
}

function showScreenText(sessionId, box = viewBox()) {
  const fetched = screenTexts.get(sessionId);
  const text = box.querySelector(`[data-screen-text="${CSS.escape(sessionId)}"]`);
  const note = box.querySelector(`[data-screen-note="${CSS.escape(sessionId)}"]`);
  if (!text || !note || !fetched) return;
  if (fetched.screen) {
    const html = screenTextHtml(fetched.screen);
    if (text.dataset.html !== html) { text.innerHTML = html; text.dataset.html = html; }
    text.style.setProperty('--cols', fetched.screen.cols);
  }
  text.hidden = !fetched.screen;
  // the text stays while a newer one can't be had; the note says why, over it
  note.hidden = !fetched.reason;
  if (fetched.reason) note.textContent = TEXT.screens.reason[fetched.reason] || TEXT.screens.reason.failed;
}

async function fetchScreenText(sessionId) {
  const next = { ...(screenTexts.get(sessionId) || {}) };
  try {
    const answer = await (await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/text`)).json();
    if (answer.ok) Object.assign(next, { screen: answer, reason: null });
    else next.reason = answer.reason || 'failed';
  } catch {
    next.reason = 'failed';
  }
  screenTexts.set(sessionId, next);
  showScreenText(sessionId);
}

// every tile in the view, one after the other
async function refreshScreenTexts() {
  if (screenRefreshing || state.view !== 'screens' || document.hidden || state.frozen) return;
  screenRefreshing = true;
  try {
    for (const tile of [...viewBox().querySelectorAll('[data-screen-text]')]) {
      if (state.view !== 'screens') break;
      await fetchScreenText(tile.dataset.screenText);
    }
  } finally {
    screenRefreshing = false;
  }
  // the text of sessions no longer shown goes
  const shown = new Set([...viewBox().querySelectorAll('[data-screen-text]')].map(tile => tile.dataset.screenText));
  for (const sessionId of screenTexts.keys()) if (!shown.has(sessionId) && state.view === 'screens') screenTexts.delete(sessionId);
}

function initScreensControls() {
  setInterval(() => void refreshScreenTexts(), SCREEN_REFRESH_MS);
  document.addEventListener('visibilitychange', () => void refreshScreenTexts());
}
