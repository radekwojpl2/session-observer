'use strict';
// Session Observer dashboard — Details, its size: drag its left edge to resize it, or hide it to a slim rail, or
// widen it over the view. Both are remembered.
const DETAIL_WIDTH_DEFAULT = 380, DETAIL_WIDTH_MIN = 240, VIEW_WIDTH_MIN = 320, DETAIL_WIDTH_STEP = 24;
const DETAIL_SIZES = ['side', 'hidden', 'wide'];
let detailSize = 'side';

// the widest Details can be beside the view: the view keeps at least VIEW_WIDTH_MIN
/** @param {number} width */
function clampDetailWidth(width) {
  const panels = elementById('panels'), sessions = elementById('sessionsWrap');
  const max = panels.clientWidth - sessions.offsetWidth - VIEW_WIDTH_MIN - 2 * parseFloat(getComputedStyle(panels).columnGap || '0');
  return Math.round(Math.max(DETAIL_WIDTH_MIN, Math.min(width, max)));
}

const savedDetailWidth = () => Number(storage.get(SETTING_KEYS.detailWidth, DETAIL_WIDTH_DEFAULT)) || DETAIL_WIDTH_DEFAULT;

/** @param {number} width */
function setDetailWidth(width, remember = true) {
  const clamped = clampDetailWidth(width);
  elementById('panels').style.setProperty('--detail-w', clamped + 'px');
  elementById('detailSplit').setAttribute('aria-valuenow', String(clamped));
  if (remember) storage.set(SETTING_KEYS.detailWidth, String(clamped));
}

// the route and the overview are sized from their box: the page's resize handler redraws them
const relayoutView = () => dispatchEvent(new Event('resize'));

// the buttons in the Details header: hide it, and widen it over the view (or put it back at the side)
const DETAIL_ICON = {
  wide: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 2.5v11M14 8H5M8.5 4.5 5 8l3.5 3.5"/></svg>',
  narrow: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M14 2.5v11M2 8h9M7.5 4.5 11 8l-3.5 3.5"/></svg>',
  hide: '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="1.5" y="2.5" width="13" height="11" rx="2.5"/><path d="M10 2.5v11M11.6 5.5h1M11.6 7.5h1"/></svg>',
};
function detailSizeButtonsHtml() {
  const wide = detailSize === 'wide';
  return `<span class="dsize"><button id="detailWide" title="${escapeHtml(wide ? TEXT.detailNarrowTitle : TEXT.detailWideTitle)}" aria-pressed="${wide}">${wide ? DETAIL_ICON.narrow : DETAIL_ICON.wide}</button>`
    + ` <button id="detailHide" title="${escapeHtml(TEXT.detailHideTitle)}" aria-label="${escapeHtml(TEXT.detailHideTitle)}">${DETAIL_ICON.hide}</button></span>`;
}

// a click that opens a turn from a view that does not show it (the Overview's rows): a hidden Details comes back
function showHiddenDetails() {
  if (detailSize === 'hidden') setDetailSize('side');
}

// d and w (features/shortcuts): hide or show Details, widen it over the view or put it back
/** @param {string} size */
const toggleDetailSize = size => setDetailSize(detailSize === size ? 'side' : size);

/** @param {string} size */
function setDetailSize(size) {
  detailSize = DETAIL_SIZES.includes(size) ? size : 'side';
  storage.set(SETTING_KEYS.detailSize, detailSize);
  elementById('panels').dataset.detail = detailSize;
  renderDetails();
  relayoutView();
}

// drag the handle on Details' left edge; double-click puts the width back; ← / → step it from the keyboard
function initDetailSplitter() {
  const split = elementById('detailSplit');
  split.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    split.setPointerCapture(event.pointerId);
    const startX = event.clientX, startWidth = elementById('detailWrap').offsetWidth;
    document.body.classList.add('resizing');
    /** @param {PointerEvent} moveEvent */
    const move = moveEvent => setDetailWidth(startWidth + startX - moveEvent.clientX, false);
    const stop = () => {
      split.removeEventListener('pointermove', move);
      document.body.classList.remove('resizing');
      storage.set(SETTING_KEYS.detailWidth, String(elementById('detailWrap').offsetWidth));
      relayoutView();
    };
    split.addEventListener('pointermove', move);
    split.addEventListener('pointerup', stop, { once: true });
    split.addEventListener('pointercancel', stop, { once: true });
  });
  split.addEventListener('dblclick', () => { setDetailWidth(DETAIL_WIDTH_DEFAULT); relayoutView(); });
  split.addEventListener('keydown', event => {
    const step = event.key === 'ArrowLeft' ? DETAIL_WIDTH_STEP : event.key === 'ArrowRight' ? -DETAIL_WIDTH_STEP : 0;
    if (!step) return;
    event.preventDefault();
    setDetailWidth(elementById('detailWrap').offsetWidth + step);
    relayoutView();
  });
}

function initDetailSizeControls() {
  setDetailWidth(savedDetailWidth(), false);
  detailSize = DETAIL_SIZES.includes(storage.get(SETTING_KEYS.detailSize)) ? storage.get(SETTING_KEYS.detailSize) : 'side';
  elementById('panels').dataset.detail = detailSize;
  initDetailSplitter();
  elementById('detailWrap').addEventListener('click', event => {
    if (/** @type {Element} */ (event.target).closest('#detailShow')) setDetailSize('side');
    else if (/** @type {Element} */ (event.target).closest('#detailHide')) setDetailSize('hidden');
    else if (/** @type {Element} */ (event.target).closest('#detailWide')) setDetailSize(detailSize === 'wide' ? 'side' : 'wide');
  });
  // the saved width may not fit a narrower window: fit it, and grow back to it when the window does
  addEventListener('resize', () => {
    const current = parseFloat(elementById('panels').style.getPropertyValue('--detail-w'));
    if (clampDetailWidth(savedDetailWidth()) !== current) setDetailWidth(savedDetailWidth(), false);
  });
}
