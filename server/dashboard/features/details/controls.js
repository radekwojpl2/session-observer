'use strict';
// Session Observer dashboard — Details, the controls: opening rows, hover links, remembered sections, Prev / Next /
// Close. (Their keys are in features/shortcuts/controls.js.)
/**
 * @param {number} seq
 * @param {number | undefined} callSeq
 */
function toggleEventRow(seq, callSeq) {
  if (state.openEventSeqs.has(seq) || state.openEventSeqs.has(callSeq)) {
    state.openEventSeqs.delete(seq);
    state.openEventSeqs.delete(/** @type {number} */ (callSeq));
  } else {
    state.openEventSeqs.add(seq);
  }
  renderDetails();
}

function initDetailsPanel() {
  const panel = elementById('detail');
  panel.addEventListener('mouseover', event => {
    const row = closestTo(event, '.frow[data-seq]'), seq = row ? Number(row.dataset.seq) : null;
    if (seq === hoveredDetailSeq) return;
    hoveredDetailSeq = seq;
    applyHoverHighlights();
    revealHighlighted();
  });
  panel.addEventListener('mouseleave', () => {
    if (hoveredDetailSeq == null) return;
    hoveredDetailSeq = null;
    applyHoverHighlights();
  });
  // remember which Details sections are open ('toggle' does not bubble, so listen in the capture phase)
  panel.addEventListener('toggle', event => {
    const section = targetOf(event, HTMLDetailsElement), id = section?.dataset.dsec;
    if (!section || !id) return;
    detailSectionOpen[id] = section.open;
    storage.set(SETTING_KEYS.detailSections, JSON.stringify(detailSectionOpen));
  }, true);
  panel.onclick = event => {
    if (closestTo(event, '#closeTurn')) return closeSelectedTurn();
    if (closestTo(event, '#prevTurn')) return selectAdjacentTurn(-1);
    if (closestTo(event, '#nextTurn')) return selectAdjacentTurn(1);
    const turnRow = event.target.closest('[data-dturn]');
    if (turnRow) { viewNeedsDrawing = true; return selectTurn(turnRow.dataset.dturn); }
    if (closestTo(event, 'pre.raw, .evx')) return; // inside an open card
    const row = closestTo(event, '.erow');
    if (!row) return;
    const seq = Number(row.id.slice(3)), callSeq = Number(row.dataset.pre);
    // beside the Context view a row click brings up its message there, and only the arrow opens or closes the row
    if (state.view === 'context' && !closestTo(event, '.etog')) {
      if (!closestTo(event, '.erh')) return;
      return focusContextMessage([callSeq, seq], state.events.find(other => other.seq === callSeq)?.ts);
    }
    toggleEventRow(seq, callSeq);
  };
}

function initDetailsControls() {
  initDetailsPanel();
  initDetailSizeControls();
}
