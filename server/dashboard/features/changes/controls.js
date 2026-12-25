'use strict';
// Session Observer dashboard — Changes view, the controls: collapsing the list, opening and closing a commit, picking a file, going to the
// next one, and opening the turn a file comes from.
let changesPickJustMade = false; // with ‹ or ›: the next draw brings the file into sight (render.js); one you click is in sight

/** @param {string} sessionId @param {string} group @param {string} path */
function pickChange(sessionId, group, path) {
  // the group of the file shown until now was open because of that file: it stays open, so the list does not move
  const shown = shownChange(sessionId, changesGroups(/** @type {SessionChanges} */ (changesView.data)));
  if (shown && isChangesGroupOpen(sessionId, shown.group, shown)) setChangesGroupOpen(sessionId, shown.group.id, true);
  changesPicked = { sessionId, group, path };
}

// ‹ and ›: the file before or after the one shown, in its group
/** @param {string} sessionId @param {number} by */
function stepChange(sessionId, by) {
  const shown = shownChange(sessionId, changesGroups(/** @type {SessionChanges} */ (changesView.data)));
  const next = shown?.group.files[shown.index + by];
  if (!next) return;
  pickChange(sessionId, /** @type {ShownChange} */ (shown).group.id, next.path);
  changesPickJustMade = true;
}

// the turn on Route, with the call that changed the file open in Details; Back in the browser returns to the file
/** @param {number} seq */
function openTurnOfChange(seq) {
  const turn = turnOfCall(seq);
  if (!turn) return;
  if (detailSize !== 'side') setDetailSize('side');
  openSessionView('route');
  selectTurn(turn.key, seq);
}

// the file shown now: its turn goes to the linked tabs, so one of them can show it in Chat beside this one
/** @param {string} sessionId */
function announceShownChange(sessionId) {
  const shown = shownChange(sessionId, changesGroups(/** @type {SessionChanges} */ (changesView.data)));
  const seq = shown?.group.files[shown.index]?.turn?.seq, turn = seq && turnOfCall(seq);
  if (turn) announceLinkedTurn(turn.key, seq);
}

function initChangesControls() {
  viewBox().addEventListener('click', event => {
    const target = state.view === 'changes' && /** @type {Element} */ (event.target).closest('[data-chg-list], [data-chg-toggle], [data-chg-file], [data-chg-step], [data-chg-turn]');
    const { sessionId, data } = changesView;
    if (!target || !data || !sessionId) return;
    if (target.dataset.chgTurn) return openTurnOfChange(Number(target.dataset.chgTurn));
    if (target.dataset.chgList !== undefined) setChangesListCollapsed(!isChangesListCollapsed);
    else if (target.dataset.chgFile !== undefined) {
      pickChange(sessionId, /** @type {string} */ (target.dataset.chgGroup), target.dataset.chgFile);
      announceShownChange(sessionId);
    } else if (target.dataset.chgStep) {
      stepChange(sessionId, Number(target.dataset.chgStep));
      announceShownChange(sessionId);
    }
    else setChangesGroupOpen(sessionId, /** @type {string} */ (target.dataset.chgToggle), target.getAttribute('aria-expanded') !== 'true');
    viewNeedsDrawing = true;
  });
}
