'use strict';
// Session Observer dashboard — Home, the controls: a session or a wait opens that session in the view used last; Focus brings its
// agent's window to the front; a report opens in the Analyze view; a section's chevron or a
// project's heading collapses or expands it; the timeline's span switch zooms it (home/timeline.js).
/** @param {string} section */
function toggleHomeSection(section) {
  if (!homeCollapsed.delete(section)) homeCollapsed.add(section);
  if (section === 'needs') waitsWhenCollapsed = waitKeysOf([...state.sessions.values()]);
  storage.set(SETTING_KEYS.homeCollapsed, [...homeCollapsed].join(','));
  markViewDirty();
}

/**
 * @param {string} section
 * @param {string} path
 */
function toggleHomeProject(section, path) {
  const key = homeProjectKey(section, path);
  if (!homeProjectsCollapsed.delete(key)) homeProjectsCollapsed.add(key);
  storage.set(SETTING_KEYS.homeProjectsCollapsed, JSON.stringify([...homeProjectsCollapsed]));
  markViewDirty();
}

// Home, at the first session that waits for you (the header's "Needs you"), or at the one given
/** @param {string} [sessionId] */
function goToWaits(sessionId) {
  setView('home');
  if (homeCollapsed.delete('needs')) storage.set(SETTING_KEYS.homeCollapsed, [...homeCollapsed].join(','));
  viewNeedsDrawing = true;
  drawView(Date.now());
  const first = viewBox().querySelector(sessionId ? `.hneed[data-item="${CSS.escape(sessionId)}"] .hneed-open` : '.hneed-open');
  first?.focus();
  first?.scrollIntoView({ block: 'center' });
}

// one of the numbers at the top of Home
/** @param {HomeState} activity */
function pickHomeState(activity) {
  if (activity === 'needsYou') return goToWaits();
  homeState = shownHomeState() === activity ? '' : activity;
  markViewDirty();
}

// all states again; whether one was picked (Esc, features/shortcuts)
function clearHomeState() {
  if (state.view !== 'home' || !shownHomeState()) return false;
  homeState = '';
  markViewDirty();
  return true;
}

function initHomeControls() {
  viewBox().addEventListener('click', event => {
    const collapseButton = closestTo(event, '[data-home-collapse]');
    if (collapseButton) return toggleHomeSection(dataOf(collapseButton, 'homeCollapse'));
    const projectHeading = closestTo(event, '[data-home-project]');
    if (projectHeading) return toggleHomeProject(dataOf(projectHeading, 'projectSection'), dataOf(projectHeading, 'homeProject'));
    const pinButton = closestOfKind(event, '[data-pin-session]', HTMLButtonElement);
    if (pinButton) return toggleSessionPin(pinButton);
    const focusButton = closestTo(event, '[data-focus-session]');
    if (focusButton) return void focusSessionWindow(focusButton);
    const deleteButton = closestOfKind(event, '[data-delete-session]', HTMLButtonElement);
    if (deleteButton) {
      event.preventDefault();
      event.stopPropagation();
      return deleteSessionFromDashboard(deleteButton);
    }
    if (closestTo(event, '[data-home-range]')) { // every loaded session, whatever its age
      const range = elementById('range');
      range.value = '0';
      return void range.dispatchEvent(new Event('change'));
    }
    if (closestTo(event, '[data-home-reset]')) return elementById('clearFilters').click();
    const stateButton = closestTo(event, '[data-home-state]');
    const picked = stateButton && HOME_STATES.find(activity => activity === stateButton.dataset.homeState);
    if (picked) return pickHomeState(picked);
    if (closestTo(event, '[data-home-state-all]')) return clearHomeState();
    if (closestTo(event, '[data-home-ended]')) {
      homeAllEndedShown = !homeAllEndedShown;
      return markViewDirty();
    }
    const spanButton = closestTo(event, '[data-home-span]');
    if (spanButton) return setHomeSpan(spanButton.dataset.homeSpan);
    if (closestTo(event, 'details[data-home-reports] > summary')) {
      homeAllReportsShown = !closestOfKind(event, 'details', HTMLDetailsElement)?.open; // (the click toggles it after this)
      return;
    }
    const removeButton = closestOfKind(event, '[data-remove-report]', HTMLButtonElement);
    if (removeButton) return removeReport(removeButton.dataset.removeReport, removeButton.dataset.reportKind, removeButton);
    // a report opens in the Analyze view, in place of its prompts
    const report = closestTo(event, '[data-home-report]');
    if (report) {
      openSessionView('analyze', report.dataset.homeReport);
      openReport = { sessionId: dataOf(report, 'homeReport'), kind: dataOf(report, 'reportKind') };
      return void selectScope(dataOf(report, 'homeReport'));
    }
    const row = closestTo(event, '[data-home-session]');
    if (!row) return;
    if (sendLinkedSession(dataOf(row, 'homeSession'))) return; // a linked tab beside this one opens it (features/linked)
    // the view gets a history entry of its own first, so Back returns to Home as it was, without the session
    openSessionViews(dataOf(row, 'homeSession'));
    void selectScope(dataOf(row, 'homeSession'));
  });
}
