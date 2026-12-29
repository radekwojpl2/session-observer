'use strict';
// Session Observer dashboard — Compare, the controls: clear them all, a session's column (remove it, make it the baseline, open it),
// the turns (open one to every step, open or close them all, show them all, open one on the Route) and the menu that
// adds a session. The sessions list's compare buttons are in features/sessions/controls.js.

// ---- Compare is left for a session's own view: where it was, so it comes back to the same place (its tab is kept)
/** @type {{ top: number, focusKey: string | undefined } | null} */
let comparePlace = null;
function rememberComparePlace() {
  const { activeElement } = document;
  comparePlace = { top: viewBox().querySelector('.cmp')?.scrollTop ?? 0, focusKey: activeElement instanceof HTMLElement ? activeElement.dataset.focusKey : undefined };
}

// the first time Compare is drawn again (app/views.js)
/** @param {HTMLElement} box */
function returnToComparePlace(box) {
  const place = comparePlace, view = box.querySelector('.cmp');
  if (!place || !view) return;
  comparePlace = null;
  view.scrollTop = place.top;
  if (place.focusKey) box.querySelector(`[data-focus-key="${CSS.escape(place.focusKey)}"]`)?.focus({ preventScroll: true });
}

/**
 * @param {string} view
 * @param {string} sessionId
 */
function openComparedSession(view, sessionId) {
  rememberComparePlace();
  openSessionView(view, sessionId);
  void selectScope(sessionId);
}

// a turn opens on the Route, in its session (the turn keys are the same there)
/** @param {HTMLElement} button */
async function openComparedTurn(button) {
  const key = dataOf(button, 'compareTurn'), sessionId = dataOf(button, 'compareTurnSession');
  rememberComparePlace();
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
  closeComparedChanges();
  clearCompared();
}

// Compare over the whole window, or back beside the sessions list (its button, or f while Compare shows)
function toggleCompareWide() {
  setCompareWide(!compareWide);
  setView('compare', 'none');
}

// a line of Differences goes to its row, which gets the focus (its scroll-margin keeps it below the cards)
/** @param {string} key */
function goToCompareRow(key) {
  const row = viewBox().querySelector(`[data-focus-key="row:${CSS.escape(key)}"]`);
  row?.focus({ preventScroll: true });
  row?.scrollIntoView({ block: 'center' });
}

// Retry and Refresh of what is read beside the events (compare/sources)
/** @param {string} sessionId */
function readSourcesAgain(sessionId) {
  const session = state.sessions.get(sessionId);
  if (session) readCompareSourcesAgain(session);
  markViewDirty();
}

// a step's details, under the comparison; the same step again closes them
/**
 * @param {string} sessionId
 * @param {number} seq
 */
function openCompareDrill(sessionId, seq) {
  compareDrill = compareDrill?.sessionId === sessionId && compareDrill.seq === seq ? null : { sessionId, seq };
  markViewDirty();
  if (compareDrill) setTimeout(() => stepOfOpenDrill()?.scrollIntoView({ block: 'nearest' }), 80);
}

// the row of the step whose details are open. Once drawn it can be scrolled into view: its scroll-margin keeps it above
// the details and below the cards
function stepOfOpenDrill() {
  return compareDrill && viewBox().querySelector(`[data-focus-key="${CSS.escape(compareStepKey(compareDrill.sessionId, compareDrill.seq))}"]`);
}

// the next failed step of any session: its turn opens, and its details. The focus goes to the details' own button, to
// go on from there (or to the step, when no other failed)
function openNextFailure() {
  const sessions = comparedSessions();
  const { next } = comparedFailures(sessions, sessions.map(session => compareMeasureOf(session.id)));
  if (next) showComparedStep(next, '[data-focus-key="next-failure-details"]');
}

/**
 * @param {string} sessionId
 * @param {number} turnIndex
 */
function turnOfColumn(sessionId, turnIndex) {
  const index = comparedSessions().findIndex(session => session.id === sessionId);
  return viewBox().querySelector(`[data-focus-key="turn:${turnIndex}:${index}"]`);
}

// a step in sight in Steps: its turn opens, and its details. The focus goes to it, or to the control given. Without a
// seq it is the turn itself
/**
 * @param {{ sessionId: string, seq: number | null, turnIndex: number }} step
 * @param {string} [focusSelector]
 */
function showComparedStep({ sessionId, seq, turnIndex }, focusSelector) {
  if (turnIndex >= COMPARE_TURNS_MAX) compareAllTurnsShown = true;
  compareOpenTurns.add(turnIndex);
  compareDrill = seq === null ? null : { sessionId, seq };
  markViewDirty();
  setTimeout(() => {
    const step = stepOfOpenDrill() || turnOfColumn(sessionId, turnIndex);
    step?.scrollIntoView({ block: 'nearest' });
    ((focusSelector && viewBox().querySelector(focusSelector)) || step)?.focus({ preventScroll: true });
  }, 80);
}

// closed, the focus goes back to the step it was opened from, or to the open tab when that step is not drawn (another
// tab, or its turn is closed). From the keyboard the step comes into view too; a click
// with the mouse leaves the page where it is
/** @param {boolean} isKeyboard */
function closeCompareDrill(isKeyboard) {
  if (!compareDrill) return;
  const back = stepOfOpenDrill() || viewBox().querySelector('[data-compare-tab][aria-selected="true"]');
  back?.focus({ preventScroll: !isKeyboard });
  compareDrill = null;
  markViewDirty();
}

// the arrows, Home and End change the tab from the one with the focus; false for any other key
/**
 * @param {HTMLElement} tab
 * @param {string} key
 */
function moveCompareTab(tab, key) {
  const tabs = [...viewBox().querySelectorAll('[data-compare-tab]')], index = tabs.indexOf(tab);
  const next = key === 'ArrowRight' ? tabs[(index + 1) % tabs.length] : key === 'ArrowLeft' ? tabs.at(index - 1)
    : key === 'Home' ? tabs[0] : key === 'End' ? tabs.at(-1) : null;
  if (!next) return false;
  next.focus();
  setCompareTab(dataOf(next, 'compareTab'));
  markViewDirty();
  return true;
}

/** @param {KeyboardEvent} event */
function handleCompareKey(event) {
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  const tab = closestTo(event, '[data-compare-tab]');
  if (tab && moveCompareTab(tab, event.key)) return event.preventDefault();
  if (event.key === 'Enter' || event.key === ' ') {
    // a turn and a step are not <button>s (they hold blocks): Enter and Space press them, and Space does not scroll
    const toggle = closestTo(event, '[data-compare-toggle-turn]'), drill = closestTo(event, '[data-drill]');
    if (!toggle && !drill) return;
    event.preventDefault();
    if (event.repeat) return;
    if (toggle) toggleComparedTurn(toggle);
    if (drill) openCompareDrill(dataOf(drill, 'drill'), Number(drill.dataset.seq));
  }
  if (event.key === 'Escape' && closestTo(event, '.cmp')) closeCompareDrill(true);
}

// The header stays at the top as Compare scrolls, showing only the sessions' cards: its top sits that far above the
// view's top (the cards' place in it, which changes with the window's width). A control that gets the focus stops below
// the cards, not behind them: that takes their height.
// Once the page has scrolled past them the cards are one line each. The header keeps its place in the page (a margin
// makes up for the lines gone), so nothing below it jumps
function keepCompareCardsPinned() {
  const head = viewBox().querySelector('.cmp-head'), pinned = head?.querySelector('.cmp-pinned'), scroller = head?.closest('.cmp');
  if (!head || !pinned || !scroller) return;
  const stick = Math.max(0, pinned.offsetTop - 12);
  if (measuredCards.head !== head || measuredCards.width !== head.clientWidth) measureCompareCards(head, pinned);
  viewBox().style.setProperty('--cmp-stick', stick + 'px');
  viewBox().style.setProperty('--cmp-cards', measuredCards.height + 'px');
  // a button that a one-line card leaves out keeps the cards whole while it has the focus
  const isInUse = !!document.activeElement?.closest('.cmp-pinned .cmp-mini');
  setCompactCards(head, !isInUse && measuredCards.saved > 0 && scroller.scrollTop >= stick + measuredCards.saved);
}

/** @type {{ head: HTMLElement | null, width: number, height: number, saved: number }} */
let measuredCards = { head: null, width: 0, height: 0, saved: 0 }; // the cards' height, and how much less the header takes with one line each

/**
 * @param {HTMLElement} head
 * @param {HTMLElement} pinned
 */
function measureCompareCards(head, pinned) {
  head.style.marginBottom = '100vh'; // the page gets no shorter while it is measured, which would move its scroll
  head.classList.remove('compact');
  const height = pinned.offsetHeight, headHeight = head.offsetHeight;
  head.classList.add('compact');
  const saved = Math.max(0, headHeight - head.offsetHeight);
  measuredCards = { head, width: head.clientWidth, height, saved };
  setCompactCards(head, false);
}

/**
 * @param {HTMLElement} head
 * @param {boolean} isCompact
 */
function setCompactCards(head, isCompact) {
  head.classList.toggle('compact', isCompact);
  head.style.marginBottom = isCompact ? measuredCards.saved + 'px' : '';
}

// the Changes tab: a file opens to its diffs, a commit's diff folds, and the two sessions shown; false for another click
/** @param {MouseEvent} event */
function handleComparedChangesClick(event) {
  const file = closestTo(event, '[data-compare-change]'), diff = closestTo(event, '[data-compare-diff]'), pair = closestTo(event, '[data-compare-pair]');
  if (file) {
    const path = dataOf(file, 'compareChange');
    if (!compareOpenChanges.delete(path)) compareOpenChanges.add(path);
  } else if (diff) compareDiffsOpen.set(dataOf(diff, 'compareDiff'), diff.getAttribute('aria-expanded') !== 'true');
  else if (pair) compareDiffPair = dataOf(pair, 'comparePair').split(' ');
  else if (closestTo(event, '[data-compare-all-commits]')) compareAllCommitsShown = true;
  else return false;
  return true;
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
    if (closestTo(event, '[data-compare-drill-close]')) return closeCompareDrill(event.detail === 0); // (0: pressed with a key)
    if (closestTo(event, '[data-compare-next-failure]')) return openNextFailure();
    const file = closestTo(event, '[data-compare-file]');
    if (file) {
      if (!compareOpenFiles.delete(dataOf(file, 'compareFile'))) compareOpenFiles.add(dataOf(file, 'compareFile'));
      return markViewDirty();
    }
    if (handleComparedChangesClick(event)) return markViewDirty();
    if (closestTo(event, '[data-compare-clear]')) return clearComparison();
    const remove = closestTo(event, '[data-compare-remove]');
    if (remove) return uncompareSession(dataOf(remove, 'compareRemove'));
    const retry = closestTo(event, '[data-compare-retry]');
    if (retry) return retryCompareLoads(dataOf(retry, 'compareRetry'));
    const read = closestTo(event, '[data-compare-read]');
    if (read) return readSourcesAgain(dataOf(read, 'compareRead'));
    const line = closestTo(event, '[data-compare-to-row]');
    if (line) return goToCompareRow(dataOf(line, 'compareToRow'));
    const step = closestTo(event, '[data-compare-step]');
    if (step) {
      setCompareTab('steps');
      return showComparedStep({ sessionId: dataOf(step, 'compareStepSession'), seq: Number(step.dataset.compareStep) || null, turnIndex: Number(step.dataset.compareStepTurn) });
    }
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
    if (context) return openComparedSession('context', dataOf(context, 'compareContext'));
    const value = closestTo(event, '[data-compare-view]');
    if (value) return openComparedSession(dataOf(value, 'compareView'), dataOf(value, 'compareViewSession'));
    if (closestTo(event, '[data-compare-wide]')) return toggleCompareWide();
    const open = closestTo(event, '[data-compare-open]');
    if (open) openComparedSession('overview', dataOf(open, 'compareOpen'));
  });
  viewBox().addEventListener('keydown', handleCompareKey);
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
