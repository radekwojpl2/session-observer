'use strict';
// Session Observer dashboard — Compare, the controls: clear them all, a session's column (remove it, make it the baseline, open it),
// the turns (open one to every step, open or close them all, show them all, open one on the Route) and the menu that
// adds a session. The sessions list's compare buttons are in features/sessions/controls.js.

// a turn opens on the Route, in its session (the turn keys are the same there)
/** @param {HTMLElement} button */
async function openComparedTurn(button) {
  const key = dataOf(button, 'compareTurn'), sessionId = dataOf(button, 'compareTurnSession');
  openSessionView('route', sessionId);
  if (state.scope !== sessionId) await selectScope(sessionId);
  if (findTurn(key)) selectTurn(key);
  viewNeedsDrawing = true;
}

/** @param {HTMLElement} cell */
function toggleComparedTurn(cell) {
  const turnIndex = Number(cell.dataset.compareToggleTurn);
  if (!compareOpenTurns.delete(turnIndex)) compareOpenTurns.add(turnIndex);
  markViewDirty();
}

// data-compare-open-all: how many turns to open from the first, or 0 to close them all
/** @param {HTMLElement} button */
function openAllComparedTurns(button) {
  const count = Number(button.dataset.compareOpenAll);
  compareOpenTurns.clear();
  for (let turnIndex = 0; turnIndex < count; turnIndex++) compareOpenTurns.add(turnIndex);
  markViewDirty();
}

// every session out of the comparison (A, B and C at once), and what was opened in it, so the next one starts fresh
function clearComparison() {
  compareOpenTurns.clear();
  compareOpenFiles.clear();
  compareAllTurnsShown = false;
  compareAllFilesShown = false;
  clearCompared();
}

// Compare over the whole window, or back beside the sessions list (its button, or f while Compare shows)
function toggleCompareWide() {
  setCompareWide(!compareWide);
  setView('compare', 'none');
}

// a step's details, under the comparison; the same step again closes them
/**
 * @param {string} sessionId
 * @param {number} seq
 */
function openCompareDrill(sessionId, seq) {
  compareDrill = compareDrill?.sessionId === sessionId && compareDrill.seq === seq ? null : { sessionId, seq };
  markViewDirty();
  // once drawn, the step stays in view above the details (its scroll-margin keeps it clear of them)
  if (compareDrill) setTimeout(() => viewBox().querySelector(`.cmp [data-seq="${seq}"]`)?.scrollIntoView({ block: 'nearest' }), 80);
}

// The header stays at the top as Compare scrolls, showing only the sessions' cards: its top sits that far above the
// view's top (the cards' place in it, which changes with the window's width)
function keepCompareCardsPinned() {
  const pinned = viewBox().querySelector('.cmp-head .cmp-pinned');
  if (pinned) viewBox().style.setProperty('--cmp-stick', Math.max(0, pinned.offsetTop - 12) + 'px');
}

function initCompareControls() {
  viewBox().addEventListener('scroll', event => { if (targetOf(event, Element)?.classList.contains('cmp')) keepCompareCardsPinned(); }, true);
  loadCompareSelection();
  viewBox().addEventListener('click', event => {
    if (closestTo(event, '[data-compare-full-prompts]')) {
      compareFullPrompts = !compareFullPrompts;
      return markViewDirty();
    }
    const drill = closestTo(event, '[data-drill]');
    if (drill) return openCompareDrill(dataOf(drill, 'drill'), Number(drill.dataset.seq));
    if (closestTo(event, '[data-compare-drill-close]')) {
      compareDrill = null;
      return markViewDirty();
    }
    const file = closestTo(event, '[data-compare-file]');
    if (file) {
      if (!compareOpenFiles.delete(dataOf(file, 'compareFile'))) compareOpenFiles.add(dataOf(file, 'compareFile'));
      return markViewDirty();
    }
    if (closestTo(event, '[data-compare-clear]')) return clearComparison();
    const remove = closestTo(event, '[data-compare-remove]');
    if (remove) return uncompareSession(dataOf(remove, 'compareRemove'));
    const retry = closestTo(event, '[data-compare-retry]');
    if (retry) return retryCompareLoads(dataOf(retry, 'compareRetry'));
    const older = closestOfKind(event, '[data-compare-load-older]', HTMLButtonElement);
    if (older) return void loadOlderSessions(older);
    const baseline = closestTo(event, '[data-compare-baseline]');
    if (baseline) return makeCompareBaseline(dataOf(baseline, 'compareBaseline'));
    const turn = closestTo(event, '[data-compare-turn]');
    if (turn) return openComparedTurn(turn);
    const toggle = closestTo(event, '[data-compare-toggle-turn]');
    if (toggle) return toggleComparedTurn(toggle);
    const openAll = closestTo(event, '[data-compare-open-all]');
    if (openAll) return openAllComparedTurns(openAll);
    if (closestTo(event, '[data-compare-diff-only]')) {
      setCompareDifferencesOnly(!compareDifferencesOnly);
      return markViewDirty();
    }
    if (closestTo(event, '[data-compare-all-files]')) {
      compareAllFilesShown = true;
      return markViewDirty();
    }
    if (closestTo(event, '[data-compare-all-turns]')) {
      compareAllTurnsShown = true;
      return markViewDirty();
    }
    const tab = closestTo(event, '[data-compare-tab]');
    if (tab) {
      setCompareTab(dataOf(tab, 'compareTab'));
      return markViewDirty();
    }
    const context = closestTo(event, '[data-compare-context]');
    if (context) {
      openSessionView('context', context.dataset.compareContext);
      return void selectScope(dataOf(context, 'compareContext'));
    }
    if (closestTo(event, '[data-compare-wide]')) return toggleCompareWide();
    const open = closestTo(event, '[data-compare-open]');
    if (!open) return;
    openSessionView('overview', open.dataset.compareOpen);
    void selectScope(dataOf(open, 'compareOpen'));
  });
  viewBox().addEventListener('keydown', event => {
    const toggle = event.key === 'Enter' && closestTo(event, '[data-compare-toggle-turn]');
    if (toggle) toggleComparedTurn(toggle);
    const drill = event.key === 'Enter' && closestTo(event, '[data-drill]');
    if (drill) openCompareDrill(dataOf(drill, 'drill'), Number(drill.dataset.seq));
    if (event.key === 'Escape' && compareDrill && closestTo(event, '.cmp')) {
      compareDrill = null;
      markViewDirty();
    }
  });
  viewBox().addEventListener('change', event => {
    const filter = closestOfKind(event, '[data-compare-filter]', HTMLSelectElement);
    if (filter) {
      comparePickerFilter[dataOf(filter, 'compareFilter')] = filter.value;
      filter.blur(); // the view is not redrawn while its menu has the focus (app/views.js)
      return markViewDirty();
    }
    const picker = closestOfKind(event, '[data-compare-add]', HTMLSelectElement);
    if (!picker?.value) return;
    toggleCompared(picker.value);
    picker.blur(); // the view is not redrawn while its menu has the focus (app/views.js)
  });
}
