'use strict';
// Session Observer dashboard — Compare, the controls: clear them all, a session's column (remove it, make it the baseline, open it),
// the turns (open one to every step, open or close them all, show them all, open one on the Route) and the menu that
// adds a session. The sessions list's compare buttons are in features/sessions/controls.js.

// a turn opens on the Route, in its session (the turn keys are the same there)
async function openComparedTurn(button) {
  const { compareTurn: key, compareTurnSession: sessionId } = button.dataset;
  openSessionView('route', sessionId);
  if (state.scope !== sessionId) await selectScope(sessionId);
  if (findTurn(key)) selectTurn(key);
  viewNeedsDrawing = true;
}

function toggleComparedTurn(cell) {
  const turnIndex = Number(cell.dataset.compareToggleTurn);
  if (!compareOpenTurns.delete(turnIndex)) compareOpenTurns.add(turnIndex);
  markViewDirty();
}

// data-compare-open-all: how many turns to open from the first, or 0 to close them all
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
  viewBox().addEventListener('scroll', event => { if (event.target.classList?.contains('cmp')) keepCompareCardsPinned(); }, true);
  loadCompareSelection();
  viewBox().addEventListener('click', event => {
    if (event.target.closest('[data-compare-full-prompts]')) {
      compareFullPrompts = !compareFullPrompts;
      return markViewDirty();
    }
    const drill = event.target.closest('[data-drill]');
    if (drill) return openCompareDrill(drill.dataset.drill, Number(drill.dataset.seq));
    if (event.target.closest('[data-compare-drill-close]')) {
      compareDrill = null;
      return markViewDirty();
    }
    const file = event.target.closest('[data-compare-file]');
    if (file) {
      if (!compareOpenFiles.delete(file.dataset.compareFile)) compareOpenFiles.add(file.dataset.compareFile);
      return markViewDirty();
    }
    if (event.target.closest('[data-compare-clear]')) return clearComparison();
    const remove = event.target.closest('[data-compare-remove]');
    if (remove) return uncompareSession(remove.dataset.compareRemove);
    const baseline = event.target.closest('[data-compare-baseline]');
    if (baseline) return makeCompareBaseline(baseline.dataset.compareBaseline);
    const turn = event.target.closest('[data-compare-turn]');
    if (turn) return openComparedTurn(turn);
    const toggle = event.target.closest('[data-compare-toggle-turn]');
    if (toggle) return toggleComparedTurn(toggle);
    const openAll = event.target.closest('[data-compare-open-all]');
    if (openAll) return openAllComparedTurns(openAll);
    if (event.target.closest('[data-compare-diff-only]')) {
      setCompareDifferencesOnly(!compareDifferencesOnly);
      return markViewDirty();
    }
    if (event.target.closest('[data-compare-all-files]')) {
      compareAllFilesShown = true;
      return markViewDirty();
    }
    if (event.target.closest('[data-compare-all-turns]')) {
      compareAllTurnsShown = true;
      return markViewDirty();
    }
    const tab = event.target.closest('[data-compare-tab]');
    if (tab) {
      setCompareTab(tab.dataset.compareTab);
      return markViewDirty();
    }
    const context = event.target.closest('[data-compare-context]');
    if (context) {
      openSessionView('context', context.dataset.compareContext);
      return void selectScope(context.dataset.compareContext);
    }
    if (event.target.closest('[data-compare-wide]')) return toggleCompareWide();
    const open = event.target.closest('[data-compare-open]');
    if (!open) return;
    openSessionView('overview', open.dataset.compareOpen);
    void selectScope(open.dataset.compareOpen);
  });
  viewBox().addEventListener('keydown', event => {
    const toggle = event.key === 'Enter' && event.target.closest('[data-compare-toggle-turn]');
    if (toggle) toggleComparedTurn(toggle);
    const drill = event.key === 'Enter' && event.target.closest('[data-drill]');
    if (drill) openCompareDrill(drill.dataset.drill, Number(drill.dataset.seq));
    if (event.key === 'Escape' && compareDrill && event.target.closest('.cmp')) {
      compareDrill = null;
      markViewDirty();
    }
  });
  viewBox().addEventListener('change', event => {
    const filter = event.target.closest('[data-compare-filter]');
    if (filter) {
      comparePickerFilter[filter.dataset.compareFilter] = filter.value;
      filter.blur(); // the view is not redrawn while its menu has the focus (app/views.js)
      return markViewDirty();
    }
    const picker = event.target.closest('[data-compare-add]');
    if (!picker?.value) return;
    toggleCompared(picker.value);
    picker.blur(); // the view is not redrawn while its menu has the focus (app/views.js)
  });
}
