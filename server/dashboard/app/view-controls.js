'use strict';
// Session Observer dashboard — the views' controls: view tabs, clicks in the Route / Chat / Context box, and hover
// links to Details.
function initViewHover() {
  const box = viewBox();
  box.addEventListener('mouseover', event => {
    const line = closestTo(event, '[data-ln]'), lineKey = line ? dataOf(line, 'ln').split(' ')[0] : null;
    // a chat item, route stop or model-step diamond under the mouse lights up its rows in Details
    const item = closestTo(event, '[data-seqs]');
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

// Views… in the Settings menu opens the dialog with a switch for each view
function initViewsDialog() {
  const dialog = elementById('viewsDialog'), close = elementById('viewsClose');
  close.innerHTML = iconSvg('close');
  close.title = `${TEXT.storage.close} (Esc)`;
  close.setAttribute('aria-label', TEXT.storage.close);
  elementById('viewsOpen').onclick = () => {
    elementById('settings').open = false;
    renderSettingsViews();
    dialog.showModal();
  };
  dialog.addEventListener('click', event => {
    if (event.target === dialog || closestTo(event, '#viewsClose')) dialog.close(); // the backdrop or ×
  });
}

function initViewClicks() {
  initViewsDialog();
  renderSettingsViews();
  const settingsViews = elementById('settingsViews');
  if (settingsViews) {
    settingsViews.addEventListener('change', event => {
      const box = closestOfKind(event, '[data-toggle-view]', HTMLInputElement);
      if (box) setViewVisible(dataOf(box, 'toggleView'), box.checked);
      });
  }
  // the tabs in the header, and the places at the top of the sessions list (views.js)
  elementById('places').onclick = elementById('layouts').onclick = event => {
    const tab = closestTo(event, '[data-layout]');
    if (!tab || tab.getAttribute('aria-disabled') === 'true') return; // Changes, Context or Analyze, with no session to show
    // the views are in the header, so they show while a widened Details covers the view: choosing one brings it back
    if (detailSize === 'wide') setDetailSize('side');
    setView(dataOf(tab, 'layout'));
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
    anchorRouteClick(targetOf(event, Element)); // a click inside the route keeps what it clicked in place (views.js)
    if (closestTo(event, '[data-follow]')) {
      state.selectedTurnKey = null;
      renderDetails();
      renderOverview();
      viewNeedsDrawing = true;
      return;
    }
    const turnToggle = closestTo(event, '[data-tog]');
    if (turnToggle) {
      routeTurnOpen.set(dataOf(turnToggle, 'tog'), turnToggle.dataset.open !== '1');
      viewNeedsDrawing = true;
      return;
    }
    const turnLink = closestTo(event, '[data-key]');
    if (turnLink) {
      selectTurn(dataOf(turnLink, 'key'));
      viewNeedsDrawing = true;
      return;
    }
    const eventLink = closestTo(event, '[data-seq]');
    if (eventLink && selectTurnOfSeq(Number(eventLink.dataset.seq))) viewNeedsDrawing = true;
  });
}
