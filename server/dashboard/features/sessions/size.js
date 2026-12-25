'use strict';
// Session Observer dashboard — the sessions list, its size: drag its right edge to resize it, or hide it to a slim
// rail (the button at the column's top, in dashboard.html). Both are remembered. The width is set on the page, so the
// header beside the column follows it too.
const SESSIONS_WIDTH_DEFAULT = 290, SESSIONS_WIDTH_MIN = 220, SESSIONS_WIDTH_MAX = 640, SESSIONS_VIEW_MIN = 320, SESSIONS_WIDTH_STEP = 24;

// the widest the list can be: the view beside it keeps at least SESSIONS_VIEW_MIN, and so does Details when it is
// beside the view too
/** @param {number} width */
function clampSessionsWidth(width) {
  const panels = elementById('panels'), gap = parseFloat(getComputedStyle(panels).columnGap || '0');
  const detail = elementById('detailWrap');
  const detailBeside = detail.offsetWidth && detail.offsetTop === elementById('sessionsWrap').offsetTop ? detail.offsetWidth + gap : 0;
  const max = Math.min(SESSIONS_WIDTH_MAX, panels.clientWidth - SESSIONS_VIEW_MIN - detailBeside - gap);
  return Math.round(Math.max(SESSIONS_WIDTH_MIN, Math.min(width, max)));
}

const savedSessionsWidth = () => Number(storage.get(SETTING_KEYS.sessionsWidth, SESSIONS_WIDTH_DEFAULT)) || SESSIONS_WIDTH_DEFAULT;

/** @param {number} width */
function setSessionsWidth(width, remember = true) {
  const clamped = clampSessionsWidth(width);
  document.documentElement.style.setProperty('--sessions-w', clamped + 'px');
  elementById('sessionsSplit').setAttribute('aria-valuenow', String(clamped));
  if (remember) storage.set(SETTING_KEYS.sessionsWidth, String(clamped));
}

// the views are sized from their box: the page's resize handler redraws them
const relayoutAfterSessions = () => dispatchEvent(new Event('resize'));

// a compact window (half a screen, as in the browser's split view): the list is a rail, and opens over the view
// ("overlay") until a session is picked. Its choice is not remembered: the wide window keeps its own.
const COMPACT_QUERY = '(min-width: 761px) and (max-width: 1200px)';
const isCompactWindow = () => matchMedia(COMPACT_QUERY).matches;

function applySessionsState() {
  const panels = elementById('panels');
  if (isCompactWindow()) panels.dataset.sessions = panels.dataset.sessions === 'overlay' ? 'overlay' : 'hidden';
  else if (storage.get(SETTING_KEYS.sessionsHidden)) panels.dataset.sessions = 'hidden';
  else delete panels.dataset.sessions;
}

const isSessionsOverlay = () => elementById('panels').dataset.sessions === 'overlay';

/** @param {boolean} hidden */
function setSessionsHidden(hidden) {
  if (isCompactWindow()) elementById('panels').dataset.sessions = hidden ? 'hidden' : 'overlay';
  else {
    storage.set(SETTING_KEYS.sessionsHidden, hidden ? '1' : '');
    if (hidden) elementById('panels').dataset.sessions = 'hidden';
    else delete elementById('panels').dataset.sessions;
  }
  hoverSession(null);
  relayoutAfterSessions();
  (hidden ? elementById('sessionsShow') : elementById('sessionsHide'))?.focus({ preventScroll: true });
}

// s (features/shortcuts): hide or show the list
const toggleSessionsHidden = () => setSessionsHidden(elementById('panels').dataset.sessions !== 'hidden');

// drag the handle on the list's right edge; double-click puts the width back; ← / → step it from the keyboard
function initSessionsSplitter() {
  const split = elementById('sessionsSplit');
  split.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    split.setPointerCapture(event.pointerId);
    const startX = event.clientX, startWidth = elementById('sessionsWrap').offsetWidth;
    document.body.classList.add('resizing');
    hoverSession(null);
    /** @param {PointerEvent} moveEvent */
    const move = moveEvent => setSessionsWidth(startWidth + moveEvent.clientX - startX, false);
    const stop = () => {
      split.removeEventListener('pointermove', move);
      document.body.classList.remove('resizing');
      storage.set(SETTING_KEYS.sessionsWidth, String(elementById('sessionsWrap').offsetWidth));
      relayoutAfterSessions();
    };
    split.addEventListener('pointermove', move);
    split.addEventListener('pointerup', stop, { once: true });
    split.addEventListener('pointercancel', stop, { once: true });
  });
  split.addEventListener('dblclick', () => { setSessionsWidth(SESSIONS_WIDTH_DEFAULT); relayoutAfterSessions(); });
  split.addEventListener('keydown', event => {
    const step = event.key === 'ArrowRight' ? SESSIONS_WIDTH_STEP : event.key === 'ArrowLeft' ? -SESSIONS_WIDTH_STEP : 0;
    if (!step) return;
    event.preventDefault();
    setSessionsWidth(elementById('sessionsWrap').offsetWidth + step);
    relayoutAfterSessions();
  });
}

function initSessionsSizeControls() {
  setSessionsWidth(savedSessionsWidth(), false);
  applySessionsState();
  matchMedia(COMPACT_QUERY).addEventListener('change', () => { applySessionsState(); relayoutAfterSessions(); });
  initSessionsSplitter();
  elementById('sessionsWrap').addEventListener('click', event => {
    if (/** @type {Element} */ (event.target).closest('#sessionsShow')) setSessionsHidden(false);
    else if (/** @type {Element} */ (event.target).closest('#sessionsHide')) setSessionsHidden(true);
  });
  // the list over the view closes on a click outside it, or on Esc
  document.addEventListener('pointerdown', event => {
    if (isSessionsOverlay() && !elementById('sessionsWrap').contains(/** @type {Element} */ (event.target))) setSessionsHidden(true);
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !isSessionsOverlay() || document.querySelector('dialog[open]')) return;
    event.stopImmediatePropagation(); // Esc closes the list, not the turn
    setSessionsHidden(true);
  }, true);
  // the saved width may not fit a narrower window: fit it, and grow back to it when the window does
  addEventListener('resize', () => {
    const current = parseFloat(document.documentElement.style.getPropertyValue('--sessions-w'));
    if (clampSessionsWidth(savedSessionsWidth()) !== current) setSessionsWidth(savedSessionsWidth(), false);
  });
}
