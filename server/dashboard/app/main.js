'use strict';
// Session Observer dashboard — start-up: wires every feature's controls, loads the data and starts the render loop.
const AGO_REFRESH_MS = 15000;
const RESIZE_SETTLE_MS = 120; // re-layout once the window has stopped resizing for this long

function initControls() {
  initContextControls(); // first: its turn-arrow handler stops the click before the other handlers see it
  applyPageText();
  initLanguageMenu();
  initFilterControls();
  applyTheme();
  applyGlass();
  initHeaderButtons();
  initViewClicks();
  initViewHover();
  initDetailsControls();
  initLinkedControls(); // before the views' and sessions' handlers: it decides which clicks on a link they see
  initSessionsControls();
  initSessionWaitsControls();
  initOverviewControls();
  initProcessesControls();
  initHomeControls();
  initChangesControls();
  initAnalyzeControls();
  initAnalyzePreferenceControls();
  initCompareControls();
  initUsageControls();
  initLimitsControls();
  initStorageControls();
  initLeftBehindControls();
  initModelControls();
  initExplanationControls();
  initTagControls();
  initMissionControlControls();
  initAlertControls();
  initShortcutControls();
  initUpdateControls();
  initPointerHold();
  setInterval(() => { if (!state.frozen) scheduleRender('header', 'sessions', 'mid'); }, AGO_REFRESH_MS); // refresh "ago" labels
}

// the route and the overview are sized from their container, which follows the window height
function fitPanelsToWindow() {
  document.documentElement.style.setProperty('--ptop', Math.round(elementById('panels').getBoundingClientRect().top + scrollY) + 'px');
}

// the render loop starts once everything is loaded; Home does not wait for it
function drawHomeEarly() {
  if (state.view !== 'home') return;
  viewNeedsDrawing = true;
  drawView(performance.now());
}

async function boot() {
  initControls();
  fitPanelsToWindow();
  /** @type {number | undefined} */
  let resizeTimer;
  addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      fitPanelsToWindow();
      measuredChartWidths = {};
      markViewDirty();
      scheduleRender('map', 'mid');
    }, RESIZE_SETTLE_MS);
  });
  setView(new URLSearchParams(location.search).get('layout') || storage.get(SETTING_KEYS.layout, 'home'), 'replace');
  drawHomeEarly(); // "Loading the sessions…"
  await loadSessions();
  state.scope = sessionFromAddress() || state.scope;
  leaveUnavailableView(); // a saved Changes, Context or Analyze, opened with no session to show
  drawHomeEarly(); // Home needs the sessions only, not their events
  await loadScope();
  selectTarget(targetFromAddress());
  connectLiveUpdates();
  requestAnimationFrame(animationLoop);
}
void boot();
