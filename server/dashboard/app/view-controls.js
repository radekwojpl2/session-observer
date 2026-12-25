'use strict';
// Session Observer dashboard — the views' controls: view tabs, clicks in the Route / Chat / Context box, and hover
// links to Details.
function initViewHover() {
  const box = viewBox();
  box.addEventListener('mouseover', event => {
    const line = /** @type {Element} */ (event.target).closest('[data-ln]'), lineKey = line ? /** @type {string} */ (line.dataset.ln).split(' ')[0] : null;
    // a chat item, route stop or model-step diamond under the mouse lights up its rows in Details
    const item = /** @type {Element} */ (event.target).closest('[data-seqs]');
    const seqs = item?.dataset.seqs?.trim() ? item.dataset.seqs.trim().split(/\s+/) : null;
    const seqsChanged = String(seqs) !== String(hoveredViewSeqs), lineChanged = lineKey !== hoveredLineKey;
    hoveredViewSeqs = seqs;
    hoveredLineKey = lineKey;
    if (!seqsChanged && !lineChanged) return;
    applyHoverHighlights();
    if (seqsChanged && seqs) revealHighlighted();
  });
  box.addEventListener('mouseleave', () => {
    if (!hoveredLineKey && !hoveredViewSeqs) return;
    hoveredLineKey = null;
    hoveredViewSeqs = null;
    applyHoverHighlights();
  });
}

function initViewClicks() {
  renderSettingsViews();
  const settingsViews = elementById('settingsViews');
  if (settingsViews) {
    settingsViews.addEventListener('change', event => {
      const box = /** @type {HTMLInputElement | null} */ (/** @type {Element} */ (event.target).closest('[data-toggle-view]'));
      if (box) setViewVisible(/** @type {string} */ (box.dataset.toggleView), box.checked);
      });
  }
  // the tabs in the header, and the places at the top of the sessions list (views.js)
  elementById('places').onclick = elementById('layouts').onclick = event => {
    const tab = /** @type {Element} */ (event.target).closest('[data-layout]');
    if (!tab || tab.getAttribute('aria-disabled') === 'true') return; // Changes, Context or Analyze, with no session to show
    // the views are in the header, so they show while a widened Details covers the view: choosing one brings it back
    if (detailSize === 'wide') setDetailSize('side');
    setView(/** @type {string} */ (tab.dataset.layout));
  };
  // also on a new #… in the same tab: following a second inspect link opens its turn, a report link its report
  addEventListener('popstate', () => {
    const sessionId = sessionFromAddress();
    const scope = sessionId || ALL_SESSIONS;
    // both read before selectScope, which rewrites the address
    const target = targetFromAddress(), report = reportFromAddress();
    if (scope !== state.scope) void selectScope(scope).then(() => selectTarget(target));
    else selectTarget(target);
    openReportFrom(report);
    setView(new URLSearchParams(location.search).get('layout') || storage.get(SETTING_KEYS.layout, 'home'), 'none');
  });
  viewBox().addEventListener('click', event => {
    anchorRouteClick(/** @type {Element} */ (event.target)); // a click inside the route keeps what it clicked in place (views.js)
    if (/** @type {Element} */ (event.target).closest('[data-follow]')) {
      state.selectedTurnKey = null;
      renderDetails();
      renderOverview();
      viewNeedsDrawing = true;
      return;
    }
    const turnToggle = /** @type {Element} */ (event.target).closest('[data-tog]');
    if (turnToggle) {
      routeTurnOpen.set(/** @type {string} */ (turnToggle.dataset.tog), turnToggle.dataset.open !== '1');
      viewNeedsDrawing = true;
      return;
    }
    const turnLink = /** @type {Element} */ (event.target).closest('[data-key]');
    if (turnLink) {
      selectTurn(/** @type {string} */ (turnLink.dataset.key));
      viewNeedsDrawing = true;
      return;
    }
    const eventLink = /** @type {Element} */ (event.target).closest('[data-seq]');
    if (eventLink && selectTurnOfSeq(Number(eventLink.dataset.seq))) viewNeedsDrawing = true;
  });
}
