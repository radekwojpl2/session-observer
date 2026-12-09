'use strict';
// Session Observer dashboard — Screens, the controls: while the view shows and the page is in sight, each tile's picture
// is fetched again every SCREEN_REFRESH_MS, one at a time (GET /api/sessions/<id>/picture). The pictures are kept here,
// by session, so a redraw of the view puts them straight back (showScreenPictures). A click on a picture is Focus
// (features/home/controls.js handles [data-focus-session] in every view).
//   Agents in the tabs of one window (Windows Terminal, an editor) share its picture, which shows the tab in front: the
// server names the window of each picture (X-Agent-Window), and those tiles say whom they share it with.
const SCREEN_REFRESH_MS = 1500;
const SCREEN_WIDTH_STEP = 160; // the width asked for, rounded up to this, so one picture serves tiles of near sizes
// session id → { url?: object URL of the newest picture, window?: which window it shows, reason?: why there is none }
const screenPictures = new Map();
let screenRefreshing = false;

// puts the pictures already fetched in the view's tiles, after a redraw (app/views.js)
function showScreenPictures(box) {
  const images = [...box.querySelectorAll('[data-screen-picture]')];
  for (const image of images) showScreenPicture(image.dataset.screenPicture, box);
  // a tile with no picture yet (the view just opened, or a session just started) gets one now
  if (images.some(image => !screenPictures.has(image.dataset.screenPicture))) void refreshScreenPictures();
}

function showScreenPicture(sessionId, box = viewBox()) {
  const picture = screenPictures.get(sessionId);
  const image = box.querySelector(`[data-screen-picture="${CSS.escape(sessionId)}"]`);
  const note = box.querySelector(`[data-screen-note="${CSS.escape(sessionId)}"]`);
  if (!image || !note || !picture) return;
  if (picture.url && image.getAttribute('src') !== picture.url) image.src = picture.url;
  image.hidden = !picture.url;
  // a picture stays while a newer one can't be had; the note says why, over it
  note.hidden = !picture.reason;
  if (picture.reason) note.textContent = TEXT.screens.reason[picture.reason] || TEXT.screens.reason.failed;
  const shared = box.querySelector(`[data-screen-shared="${CSS.escape(sessionId)}"]`);
  const others = sessionsSharingWindow(sessionId, box);
  if (shared) {
    shared.hidden = !others.length;
    if (others.length) shared.textContent = TEXT.screens.shared(others.join(', '));
  }
}

// the names of the other sessions shown whose picture is of the same window as this session's
function sessionsSharingWindow(sessionId, box) {
  const own = screenPictures.get(sessionId);
  if (!own || !own.window || !own.url) return [];
  return [...box.querySelectorAll('[data-screen-picture]')].map(image => image.dataset.screenPicture)
    .filter(id => id !== sessionId && screenPictures.get(id)?.url && screenPictures.get(id).window === own.window)
    .map(id => state.sessions.get(id)).filter(Boolean).map(homeSessionName);
}

async function fetchScreenPicture(sessionId, width) {
  const previous = screenPictures.get(sessionId) || {};
  let next;
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/picture?width=${width}`);
    if ((response.headers.get('content-type') || '').startsWith('image/')) {
      next = { url: URL.createObjectURL(await response.blob()), window: response.headers.get('x-agent-window') || null };
    } else {
      const answer = await response.json().catch(() => ({}));
      next = { url: previous.url, window: previous.window, reason: answer.reason || 'failed' };
    }
  } catch {
    next = { url: previous.url, window: previous.window, reason: 'failed' };
  }
  if (previous.url && previous.url !== next.url) URL.revokeObjectURL(previous.url);
  screenPictures.set(sessionId, next);
  // every tile: whom one shares its window with changes with another's picture
  const box = viewBox();
  for (const image of box.querySelectorAll('[data-screen-picture]')) showScreenPicture(image.dataset.screenPicture, box);
}

// every tile in the view, one after the other
async function refreshScreenPictures() {
  if (screenRefreshing || state.view !== 'screens' || document.hidden || state.frozen) return;
  screenRefreshing = true;
  try {
    for (const image of [...viewBox().querySelectorAll('[data-screen-picture]')]) {
      if (state.view !== 'screens') break;
      const shot = image.closest('.scr-shot');
      const width = Math.ceil(((shot?.clientWidth || 480) * (devicePixelRatio || 1)) / SCREEN_WIDTH_STEP) * SCREEN_WIDTH_STEP;
      await fetchScreenPicture(image.dataset.screenPicture, width);
    }
  } finally {
    screenRefreshing = false;
  }
  // pictures of sessions no longer shown go
  const shown = new Set([...viewBox().querySelectorAll('[data-screen-picture]')].map(image => image.dataset.screenPicture));
  for (const [sessionId, picture] of screenPictures) {
    if (shown.has(sessionId) || state.view !== 'screens') continue;
    if (picture.url) URL.revokeObjectURL(picture.url);
    screenPictures.delete(sessionId);
  }
}

function initScreensControls() {
  setInterval(() => void refreshScreenPictures(), SCREEN_REFRESH_MS);
  document.addEventListener('visibilitychange', () => void refreshScreenPictures());
}
