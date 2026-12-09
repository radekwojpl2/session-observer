'use strict';
// Session Observer dashboard — Details, its size: drag its left edge to resize it, or hide it to a slim rail, or
// widen it over the view. Both are remembered.
const DETAIL_WIDTH_DEFAULT = 380, DETAIL_WIDTH_MIN = 240, VIEW_WIDTH_MIN = 320, DETAIL_WIDTH_STEP = 24;
const DETAIL_SIZES = ['side', 'hidden', 'wide'];
let detailSize = 'side';

// the widest Details can be beside the view: the view keeps at least VIEW_WIDTH_MIN
function clampDetailWidth(width) {
  const panels = elementById('panels'), sessions = elementById('sessionsWrap');
  const max = panels.clientWidth - sessions.offsetWidth - VIEW_WIDTH_MIN - 2 * parseFloat(getComputedStyle(panels).columnGap || 0);
  return Math.round(Math.max(DETAIL_WIDTH_MIN, Math.min(width, max)));
}

// the buttons in the Details header: hide it, and widen it over the view (or put it back at the side)
function detailSizeButtonsHtml() {
  const wide = detailSize === 'wide';
  return `<span class="dsize"><button id="detailWide" title="${escapeHtml(wide ? TEXT.detailNarrowTitle : TEXT.detailWideTitle)}" aria-pressed="${wide}">${wide ? '⇥' : '⇤'}</button>`
    + ` <button id="detailHide" title="${escapeHtml(TEXT.detailHideTitle)}">»</button></span>`;
}

// d and w (features/shortcuts): hide or show Details, widen it over the view or put it back
const toggleDetailSize = size => setDetailSize(detailSize === size ? 'side' : size);

function setDetailSize(size) {
  detailSize = DETAIL_SIZES.includes(size) ? size : 'side';
  storage.set(SETTING_KEYS.detailSize, detailSize);
  elementById('panels').dataset.detail = detailSize;
  renderDetails();
  relayoutViews();
}

function initDetailSizeControls() {
  // the handle on Details' left edge: dragging left widens it
  initPanelWidth({
    split: elementById('detailSplit'), panel: elementById('detailWrap'), cssVar: '--detail-w', settingKey: SETTING_KEYS.detailWidth,
    defaultWidth: DETAIL_WIDTH_DEFAULT, step: DETAIL_WIDTH_STEP, grows: -1, clamp: clampDetailWidth,
  });
  detailSize = DETAIL_SIZES.includes(storage.get(SETTING_KEYS.detailSize)) ? storage.get(SETTING_KEYS.detailSize) : 'side';
  elementById('panels').dataset.detail = detailSize;
  elementById('detailWrap').addEventListener('click', event => {
    if (event.target.closest('#detailShow')) setDetailSize('side');
    else if (event.target.closest('#detailHide')) setDetailSize('hidden');
    else if (event.target.closest('#detailWide')) toggleDetailSize('wide');
  });
}
