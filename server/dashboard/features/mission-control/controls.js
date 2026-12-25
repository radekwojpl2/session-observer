'use strict';
// Session Observer dashboard — Home's Running section (features/mission-control), the controls: while Home shows and the page is in sight, each tile is
// fetched again every SCREEN_REFRESH_MS, one at a time, as a picture (GET /api/sessions/<id>/picture) or as the text
// its console shows (GET /api/sessions/<id>/text). In Summary the tiles have no window, so nothing is fetched. What was fetched is kept here, by session, so a redraw of the view
// puts it straight back (showScreenPictures). A click on a tile is Focus (features/home/controls.js handles
// [data-focus-session] in every view).
//   Picture mode shows the text instead where a picture can't show the agent: a window pictures only its tab in front,
// so an agent in a tab behind gets its text (the server tells, for Windows Terminal); where the server can't tell (an
// editor's terminals), agents that share a window (it names the window of each answer) get text; a minimized window
// has no picture. Text mode shows every tile as text. An agent with no console (a desktop app's) has
// only its picture.
const SCREEN_REFRESH_MS = 1500;
const SCREEN_WIDTH_STEP = 160; // the width asked for, rounded up to this, so one picture serves tiles of near sizes
let screenMode = SCREEN_MODES.includes(storage.get(SETTING_KEYS.missionControlMode)) ? storage.get(SETTING_KEYS.missionControlMode) : 'picture';
// session id → { url?: object URL of the newest picture, window?: which window it is, reason?: why there is no
// picture, minimized?: the window is, inFront?: its tab is (null: can't tell), screen?: the newest text, textReason?: why there is no text, noConsoleAt?: when the server said it has no console }
/** @type {Map<string, ScreenShot>} */
const screenPictures = new Map();
let screenRefreshing = false;

// puts what was already fetched in the view's tiles, after a redraw (app/views.js)
/** @param {HTMLElement} box */
function showScreenPictures(box) {
  const images = [...box.querySelectorAll('[data-screen-picture]')];
  for (const image of images) showScreenPicture(/** @type {string} */ (image.dataset.screenPicture), box);
  // a tile with nothing yet (the view just opened, or a session just started) gets it now
  if (images.some(image => !screenPictures.has(image.dataset.screenPicture))) void refreshScreenPictures();
}

// the names of the other sessions shown whose agent is in the same window as this session's
/** @param {string} sessionId @param {HTMLElement} box */
function sessionsSharingWindow(sessionId, box) {
  const own = screenPictures.get(sessionId);
  if (!own || !own.window) return [];
  return [...box.querySelectorAll('[data-screen-picture]')].map(image => image.dataset.screenPicture)
    .filter(id => id !== sessionId && screenPictures.get(id)?.window === own.window)
    .flatMap(id => state.sessions.get(/** @type {string} */ (id)) || []).map(homeSessionName);
}

// why a tile shows text: 'mode' (text mode), and in picture mode 'behind' | 'shared' | 'minimized' | 'noPicture' (macOS did
// not let the server record the screen); null when it shows its picture
/** @param {string} sessionId @param {HTMLElement} box */
function screenTextReason(sessionId, box) {
  const shot = screenPictures.get(sessionId);
  if (hasNoConsole(shot)) return null;
  if (shownScreenMode() === 'text') return 'mode';
  if (!shot) return null;
  if (shot.minimized) return 'minimized';
  if (shot.reason === 'screenRecording') return 'noPicture';
  if (shot.inFront === false) return 'behind';
  if (shot.inFront == null && sessionsSharingWindow(sessionId, box).length) return 'shared';
  return null;
}

// an agent the server found no console for (a desktop app's) is asked again only after a while: it may have one by then
const NO_CONSOLE_RETRY_MS = 30000;
/** @param {ScreenShot | undefined} shot */
const hasNoConsole = shot => !!shot?.noConsoleAt && Date.now() - shot.noConsoleAt < NO_CONSOLE_RETRY_MS;

/** @param {string} sessionId */
function showScreenPicture(sessionId, box = /** @type {HTMLElement} */ (viewBox())) {
  const shot = screenPictures.get(sessionId);
  /** @param {string} attribute */
  const at = attribute => box.querySelector(`[${attribute}="${CSS.escape(sessionId)}"]`);
  const image = /** @type {HTMLImageElement | null} */ (at('data-screen-picture')), text = at('data-screen-text'), note = at('data-screen-note'), shared = at('data-screen-shared');
  if (!image || !text || !note || !shot) return;
  const textReason = screenTextReason(sessionId, box);
  const showText = !!textReason && !!shot.screen;
  if (showText && shot.screen) {
    const html = screenTextHtml(shot.screen);
    if (text.dataset.html !== html) { text.innerHTML = html; text.dataset.html = html; }
    text.style.setProperty('--cols', String(shot.screen.cols));
    text.style.setProperty('--rows', String(shot.screen.rows));
  } else if (shot.url && image.getAttribute('src') !== shot.url) image.src = shot.url;
  text.hidden = !showText;
  image.hidden = showText || !shot.url;
  // what is shown stays while a newer one can't be had; the note says why, over it
  const textProblem = shot.textReason === 'failed' ? 'textFailed' : shot.textReason;
  const reason = textReason ? textProblem || (!shot.screen && shot.reason) : shot.reason;
  note.hidden = !reason;
  if (reason) note.textContent = /** @type {Record<string, string>} */ (TEXT.missionControl.reason)[reason] || TEXT.missionControl.reason.failed;
  // in picture mode, why this tile is text; a tile that has no text yet shows the window's tab in front, and says so
  const others = textReason === 'shared' ? sessionsSharingWindow(sessionId, box) : [];
  const why = others.length ? (showText ? TEXT.missionControl.shared : TEXT.missionControl.sharedPicture)(others.join(', '))
    : showText && textReason === 'noPicture' ? TEXT.missionControl.noPictureText : showText && textReason === 'minimized' ? TEXT.missionControl.minimizedText : showText && textReason === 'behind' ? TEXT.missionControl.behindText : '';
  if (shared) { shared.hidden = !why; shared.textContent = why; }
}

/** @param {string} sessionId @param {number} width */
async function fetchScreenPicture(sessionId, width) {
  const previous = screenPictures.get(sessionId) || {};
  const next = { ...previous };
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/picture?width=${width}`);
    if ((response.headers.get('content-type') || '').startsWith('image/')) {
      Object.assign(next, { url: URL.createObjectURL(await response.blob()), window: response.headers.get('x-agent-window') || null, reason: null, minimized: false,
        inFront: /** @type {Record<string, boolean>} */ ({ 1: true, 0: false })[/** @type {string} */ (response.headers.get('x-agent-in-front'))] ?? null });
    } else {
      const answer = /** @type {{ reason?: string }} */ (await response.json().catch(() => ({})));
      // no picture: whether its tab is in front is no longer known
      Object.assign(next, { reason: answer.reason || 'failed', minimized: answer.reason === 'minimized', inFront: null });
    }
  } catch {
    Object.assign(next, { reason: 'failed', inFront: null });
  }
  if (previous.url && previous.url !== next.url) URL.revokeObjectURL(previous.url);
  screenPictures.set(sessionId, next);
}

/** @param {string} sessionId */
async function fetchScreenText(sessionId) {
  const next = { ...(screenPictures.get(sessionId) || {}) };
  try {
    const answer = /** @type {{ ok?: boolean, window?: string, reason?: string }} */ (await (await fetch(`/api/sessions/${encodeURIComponent(sessionId)}/text`)).json());
    if (answer.ok) Object.assign(next, { screen: answer, window: answer.window || next.window || null, textReason: null, noConsoleAt: null });
    else Object.assign(next, { textReason: answer.reason || 'failed', noConsoleAt: answer.reason === 'noconsole' ? Date.now() : null });
  } catch {
    next.textReason = 'failed';
  }
  screenPictures.set(sessionId, next);
}

// every tile in the view, one after the other: its picture, its text, or both (a picture tells whether it is needed)
async function refreshScreenPictures() {
  if (screenRefreshing || state.view !== 'home' || document.hidden || state.frozen) return;
  screenRefreshing = true;
  try {
    for (const image of [...viewBox().querySelectorAll('[data-screen-picture]')]) {
      if (state.view !== 'home') break;
      if (!viewBox().contains(image)) continue; // its tile went meanwhile: another mode, a collapsed project
      const sessionId = /** @type {string} */ (image.dataset.screenPicture);
      if (shownScreenMode() === 'picture' || hasNoConsole(screenPictures.get(sessionId))) {
        const shot = image.closest('.mc-shot');
        const width = Math.ceil(((shot?.clientWidth || 480) * (devicePixelRatio || 1)) / SCREEN_WIDTH_STEP) * SCREEN_WIDTH_STEP;
        await fetchScreenPicture(sessionId, width);
      }
      if (screenTextReason(sessionId, viewBox())) await fetchScreenText(sessionId);
      // every tile: whom one shares its window with changes with another's answer
      const box = viewBox();
      for (const each of box.querySelectorAll('[data-screen-picture]')) showScreenPicture(/** @type {string} */ (each.dataset.screenPicture), box);
    }
  } finally {
    screenRefreshing = false;
  }
  // what was fetched for sessions no longer shown goes
  const shown = new Set([...viewBox().querySelectorAll('[data-screen-picture]')].map(image => image.dataset.screenPicture));
  for (const [sessionId, shot] of screenPictures) {
    if (shown.has(sessionId) || state.view !== 'home') continue;
    if (shot.url) URL.revokeObjectURL(shot.url);
    screenPictures.delete(sessionId);
  }
}

/** @param {string} mode */
function setScreenMode(mode) {
  screenMode = mode;
  storage.set(SETTING_KEYS.missionControlMode, mode);
  markViewDirty();
  void refreshScreenPictures();
}

function initMissionControlControls() {
  setInterval(() => void refreshScreenPictures(), SCREEN_REFRESH_MS);
  document.addEventListener('visibilitychange', () => void refreshScreenPictures());
  viewBox().addEventListener('click', event => {
    const mode = state.view === 'home' && /** @type {Element} */ (event.target).closest('[data-screen-mode]');
    if (mode) setScreenMode(/** @type {string} */ (mode.dataset.screenMode));
  });
}
