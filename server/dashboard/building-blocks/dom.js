'use strict';
// Session Observer dashboard — page helpers: elements, the stage box, storage, and animations kept in phase.
const elementById = id => document.getElementById(id);
// the box the Route, Chat and Context views draw into
const viewBox = () => elementById('alt');

// localStorage that never throws (private windows, blocked storage)
const storage = {
  get(key, fallback) { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* ignore */ } },
};
// the keys the page's settings are saved under; each is read in one file and written in another. (The language's key
// is LANGUAGE_STORAGE_KEY in i18n.js, which loads before this file.)
const SETTING_KEYS = {
  theme: 'so.theme', layout: 'so.layout', range: 'so.range', detailSections: 'so.dsec',
  agent: 'so.agent', contextRange: 'so.ctxMode', contextOrder: 'so.ctxOrder', contextBookkeeping: 'so.ctxMeta',
  alerts: 'so.notify', sessionOrder: 'so.sessOrder', detailWidth: 'so.detailW', detailSize: 'so.detailSize',
  sessionsWidth: 'so.sessionsW', sessionsHidden: 'so.sessionsHidden',
  compare: 'so.compare', compareWide: 'so.compareWide', compareTab: 'so.compareTab', compareDiffOnly: 'so.compareDiffOnly',
  reportsSeen: 'so.reportsSeen', analyzeProfiles: 'so.anProfiles', analyzeProfile: 'so.anProfile',
  sessionView: 'so.sessionView', usagePeriod: 'so.usagePeriod', usageGrouping: 'so.usageGroup', usageMeasure: 'so.usageMeasure',
};

// CSS animations restart when their element is re-rendered: this placeholder becomes a negative delay that keeps
// them in phase across renders
const ANIMATION_PHASE = '__D__';
const ANIMATION_PERIOD_MS = 1400;
const withAnimationPhase = (html, now) => html.replaceAll(ANIMATION_PHASE, `-${Math.round(now % ANIMATION_PERIOD_MS)}ms`);

// the views are sized from their box: the page's resize handler redraws them
const relayoutViews = () => dispatchEvent(new Event('resize'));

// A panel whose width the handle `split` on its edge sets, kept in the CSS variable `cssVar` of #panels and remembered
// under `settingKey`. Drag the handle; double-click puts the default width back; ← / → step it from the keyboard.
// `grows` is 1 when dragging right widens the panel (a handle on its right edge), -1 when dragging left does.
// `clamp` fits a width to the window. Returns setWidth(width, remember = true).
function initPanelWidth({ split, panel, cssVar, settingKey, defaultWidth, step, grows, clamp, onDragStart }) {
  const saved = () => Number(storage.get(settingKey, defaultWidth)) || defaultWidth;
  const setWidth = (width, remember = true) => {
    const clamped = clamp(width);
    elementById('panels').style.setProperty(cssVar, clamped + 'px');
    split.setAttribute('aria-valuenow', clamped);
    if (remember) storage.set(settingKey, String(clamped));
  };
  setWidth(saved(), false);
  split.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    event.preventDefault();
    split.setPointerCapture(event.pointerId);
    const startX = event.clientX, startWidth = panel.offsetWidth;
    document.body.classList.add('resizing');
    onDragStart?.();
    const move = moveEvent => setWidth(startWidth + grows * (moveEvent.clientX - startX), false);
    const stop = () => {
      split.removeEventListener('pointermove', move);
      document.body.classList.remove('resizing');
      storage.set(settingKey, String(panel.offsetWidth));
      relayoutViews();
    };
    split.addEventListener('pointermove', move);
    split.addEventListener('pointerup', stop, { once: true });
    split.addEventListener('pointercancel', stop, { once: true });
  });
  split.addEventListener('dblclick', () => { setWidth(defaultWidth); relayoutViews(); });
  split.addEventListener('keydown', event => {
    const direction = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!direction) return;
    event.preventDefault();
    setWidth(panel.offsetWidth + grows * direction * step);
    relayoutViews();
  });
  // the saved width may not fit a narrower window: fit it, and grow back to it when the window does
  addEventListener('resize', () => {
    const current = parseFloat(elementById('panels').style.getPropertyValue(cssVar));
    if (clamp(saved()) !== current) setWidth(saved(), false);
  });
  return setWidth;
}

// a select keeps a stored value only when it is one of its options
function setSelectValue(id, value, fallback) {
  const select = elementById(id);
  select.value = String(value);
  if (select.value) return value;
  select.value = String(fallback);
  return fallback;
}
