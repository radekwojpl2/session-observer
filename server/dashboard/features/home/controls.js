'use strict';
// Session Observer dashboard — Home, the controls: a session or a wait opens that session in the view used last; Focus brings its
// agent's window to the front; a report opens in the Analyze view; a section's chevron or a
// project's heading collapses or expands it; the timeline's span switch zooms it (home/timeline.js).
function toggleHomeSection(section) {
  if (!homeCollapsed.delete(section)) homeCollapsed.add(section);
  if (section === 'needs') waitsWhenCollapsed = waitKeysOf([...state.sessions.values()]);
  storage.set(SETTING_KEYS.homeCollapsed, [...homeCollapsed].join(','));
  markViewDirty();
}

function toggleHomeProject(section, path) {
  const key = homeProjectKey(section, path);
  if (!homeProjectsCollapsed.delete(key)) homeProjectsCollapsed.add(key);
  storage.set(SETTING_KEYS.homeProjectsCollapsed, JSON.stringify([...homeProjectsCollapsed]));
  markViewDirty();
}

// Home, at the first session that waits for you (the header's "Needs you")
function goToWaits() {
  setView('home');
  if (homeCollapsed.delete('needs')) storage.set(SETTING_KEYS.homeCollapsed, [...homeCollapsed].join(','));
  viewNeedsDrawing = true;
  drawView(Date.now());
  const first = viewBox().querySelector('.hneed-open');
  first?.focus();
  first?.scrollIntoView({ block: 'center' });
}

// one of the numbers at the top of Home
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
    const collapseButton = event.target.closest('[data-home-collapse]');
    if (collapseButton) return toggleHomeSection(collapseButton.dataset.homeCollapse);
    const projectHeading = event.target.closest('[data-home-project]');
    if (projectHeading) return toggleHomeProject(projectHeading.dataset.projectSection, projectHeading.dataset.homeProject);
    const pinButton = event.target.closest('[data-pin-session]');
    if (pinButton) return toggleSessionPin(pinButton);
    const focusButton = event.target.closest('[data-focus-session]');
    if (focusButton) return void focusSessionWindow(focusButton);
    const deleteButton = event.target.closest('[data-delete-session]');
    if (deleteButton) {
      event.preventDefault();
      event.stopPropagation();
      return deleteSessionFromDashboard(deleteButton);
    }
    if (event.target.closest('[data-home-range]')) { // every loaded session, whatever its age
      elementById('range').value = '0';
      return elementById('range').onchange({ target: { value: '0' } });
    }
    if (event.target.closest('[data-home-reset]')) return elementById('clearFilters').click();
    const stateButton = event.target.closest('[data-home-state]');
    if (stateButton) return pickHomeState(stateButton.dataset.homeState);
    if (event.target.closest('[data-home-state-all]')) return clearHomeState();
    if (event.target.closest('[data-home-ended]')) {
      homeAllEndedShown = !homeAllEndedShown;
      return markViewDirty();
    }
    const spanButton = event.target.closest('[data-home-span]');
    if (spanButton) return setHomeSpan(spanButton.dataset.homeSpan);
    if (event.target.closest('details[data-home-reports] > summary')) {
      homeAllReportsShown = !event.target.closest('details').open; // (the click toggles it after this)
      return;
    }
    const removeButton = event.target.closest('[data-remove-report]');
    if (removeButton) return removeReport(removeButton.dataset.removeReport, removeButton.dataset.reportKind, removeButton);
    // a report opens in the Analyze view, in place of its prompts
    const report = event.target.closest('[data-home-report]');
    if (report) {
      openSessionView('analyze', report.dataset.homeReport);
      openReport = { sessionId: report.dataset.homeReport, kind: report.dataset.reportKind };
      return void selectScope(report.dataset.homeReport);
    }
    const row = event.target.closest('[data-home-session]');
    if (!row) return;
    if (sendLinkedSession(row.dataset.homeSession)) return; // a linked tab beside this one opens it (features/linked)
    // the view gets a history entry of its own first, so Back returns to Home as it was, without the session
    openSessionViews(row.dataset.homeSession);
    void selectScope(row.dataset.homeSession);
  });
}
