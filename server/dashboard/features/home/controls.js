'use strict';
// Session Observer dashboard — Home, the controls: a session or a wait opens that session on its Route; Focus brings its
// agent's window to the front; a report opens in the Analyze view; a section's chevron collapses or expands it.
function toggleHomeSection(section) {
  if (!homeCollapsed.delete(section)) homeCollapsed.add(section);
  storage.set(SETTING_KEYS.homeCollapsed, [...homeCollapsed].join(','));
  markViewDirty();
}

function initHomeControls() {
  viewBox().addEventListener('click', event => {
    const collapseButton = event.target.closest('[data-home-collapse]');
    if (collapseButton) return toggleHomeSection(collapseButton.dataset.homeCollapse);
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
    // only a click on its summary is your choice: a past-sessions list opened by a search or a selection is not
    const summary = event.target.closest('.harchive details[data-home-project] > summary');
    if (summary) {
      const disclosure = summary.parentElement;
      homePastShown.set(disclosure.dataset.homeProject, !disclosure.open); // (the click toggles it after this)
      return;
    }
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
    // the Route gets a history entry of its own first, so Back returns to Home as it was, without the session
    openSessionView('route', row.dataset.homeSession);
    void selectScope(row.dataset.homeSession);
  });
}
