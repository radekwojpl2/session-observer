'use strict';
// Session Observer dashboard — the sessions list, its size: drag its right edge to resize it, or hide it to a slim
// rail. Both are remembered.
const SESSIONS_WIDTH_DEFAULT = 330, SESSIONS_WIDTH_MIN = 220, SESSIONS_WIDTH_MAX = 640, SESSIONS_VIEW_MIN = 320, SESSIONS_WIDTH_STEP = 24;

// the widest the list can be: the view beside it keeps at least SESSIONS_VIEW_MIN, and so does Details when it is
// beside the view too
function clampSessionsWidth(width) {
  const panels = elementById('panels'), gap = parseFloat(getComputedStyle(panels).columnGap || 0);
  const detail = elementById('detailWrap');
  const detailBeside = detail.offsetWidth && detail.offsetTop === elementById('sessionsWrap').offsetTop ? detail.offsetWidth + gap : 0;
  const max = Math.min(SESSIONS_WIDTH_MAX, panels.clientWidth - SESSIONS_VIEW_MIN - detailBeside - gap);
  return Math.round(Math.max(SESSIONS_WIDTH_MIN, Math.min(width, max)));
}

const savedSessionsWidth = () => Number(storage.get(SETTING_KEYS.sessionsWidth, SESSIONS_WIDTH_DEFAULT)) || SESSIONS_WIDTH_DEFAULT;

function setSessionsWidth(width, remember = true) {
  const clamped = clampSessionsWidth(width);
  elementById('panels').style.setProperty('--sessions-w', clamped + 'px');
  elementById('sessionsSplit').setAttribute('aria-valuenow', clamped);
  if (remember) storage.set(SETTING_KEYS.sessionsWidth, String(clamped));
}

// the views are sized from their box: the page's resize handler redraws them
const relayoutAfterSessions = () => dispatchEvent(new Event('resize'));

// the button in the list's heading that hides it
const sessionsHideButtonHtml = () =>
  `<button class="shide" id="sessionsHide" type="button" title="${escapeHtml(TEXT.sessionsHideTitle)}" aria-label="${escapeHtml(TEXT.sessionsHideTitle)}">«</button>`;

function setSessionsHidden(hidden) {
  storage.set(SETTING_KEYS.sessionsHidden, hidden ? '1' : '');
  if (hidden) elementById('panels').dataset.sessions = 'hidden';
  else delete elementById('panels').dataset.sessions;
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
  if (storage.get(SETTING_KEYS.sessionsHidden)) elementById('panels').dataset.sessions = 'hidden';
  initSessionsSplitter();
  elementById('sessionsWrap').addEventListener('click', event => {
    if (event.target.closest('#sessionsShow')) setSessionsHidden(false);
    else if (event.target.closest('#sessionsHide')) setSessionsHidden(true);
  });
  // the saved width may not fit a narrower window: fit it, and grow back to it when the window does
  addEventListener('resize', () => {
    const current = parseFloat(elementById('panels').style.getPropertyValue('--sessions-w'));
    if (clampSessionsWidth(savedSessionsWidth()) !== current) setSessionsWidth(savedSessionsWidth(), false);
  });
}
