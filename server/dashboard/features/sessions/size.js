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

// the button in the list's heading that hides it
const sessionsHideButtonHtml = () =>
  `<button class="shide" id="sessionsHide" type="button" title="${escapeHtml(TEXT.sessionsHideTitle)}" aria-label="${escapeHtml(TEXT.sessionsHideTitle)}">«</button>`;

function setSessionsHidden(hidden) {
  storage.set(SETTING_KEYS.sessionsHidden, hidden ? '1' : '');
  if (hidden) elementById('panels').dataset.sessions = 'hidden';
  else delete elementById('panels').dataset.sessions;
  hoverSession(null);
  relayoutViews();
  (hidden ? elementById('sessionsShow') : elementById('sessionsHide'))?.focus({ preventScroll: true });
}

// s (features/shortcuts): hide or show the list
const toggleSessionsHidden = () => setSessionsHidden(elementById('panels').dataset.sessions !== 'hidden');

function initSessionsSizeControls() {
  // the handle on the list's right edge: dragging right widens it
  initPanelWidth({
    split: elementById('sessionsSplit'), panel: elementById('sessionsWrap'), cssVar: '--sessions-w', settingKey: SETTING_KEYS.sessionsWidth,
    defaultWidth: SESSIONS_WIDTH_DEFAULT, step: SESSIONS_WIDTH_STEP, grows: 1, clamp: clampSessionsWidth, onDragStart: () => hoverSession(null),
  });
  if (storage.get(SETTING_KEYS.sessionsHidden)) elementById('panels').dataset.sessions = 'hidden';
  elementById('sessionsWrap').addEventListener('click', event => {
    if (event.target.closest('#sessionsShow')) setSessionsHidden(false);
    else if (event.target.closest('#sessionsHide')) setSessionsHidden(true);
  });
}
