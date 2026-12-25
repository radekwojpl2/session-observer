'use strict';
// Session Observer dashboard — Home, the controls: a session or a wait opens that session on its Route; Focus brings its
// agent's window to the front; a report opens in the Analyze view; a section's chevron or a
// project's heading collapses or expands it; the timeline's span switch zooms it (home/timeline.js).
/** @param {string} section */
function toggleHomeSection(section) {
  if (!homeCollapsed.delete(section)) homeCollapsed.add(section);
  storage.set(SETTING_KEYS.homeCollapsed, [...homeCollapsed].join(','));
  markViewDirty();
}

/** @param {string} section @param {string} path */
function toggleHomeProject(section, path) {
  const key = homeProjectKey(section, path);
  if (!homeProjectsCollapsed.delete(key)) homeProjectsCollapsed.add(key);
  storage.set(SETTING_KEYS.homeProjectsCollapsed, JSON.stringify([...homeProjectsCollapsed]));
  markViewDirty();
}

function initHomeControls() {
  viewBox().addEventListener('click', event => {
    const collapseButton = /** @type {Element} */ (event.target).closest('[data-home-collapse]');
    if (collapseButton) return toggleHomeSection(/** @type {string} */ (collapseButton.dataset.homeCollapse));
    const projectHeading = /** @type {Element} */ (event.target).closest('[data-home-project]');
    if (projectHeading) return toggleHomeProject(/** @type {string} */ (projectHeading.dataset.projectSection), /** @type {string} */ (projectHeading.dataset.homeProject));
    const pinButton = /** @type {Element} */ (event.target).closest('[data-pin-session]');
    if (pinButton) return toggleSessionPin(/** @type {HTMLButtonElement} */ (pinButton));
    const focusButton = /** @type {Element} */ (event.target).closest('[data-focus-session]');
    if (focusButton) return void focusSessionWindow(/** @type {HTMLButtonElement} */ (focusButton));
    const deleteButton = /** @type {Element} */ (event.target).closest('[data-delete-session]');
    if (deleteButton) {
      event.preventDefault();
      event.stopPropagation();
      return deleteSessionFromDashboard(/** @type {HTMLButtonElement} */ (deleteButton));
    }
    const spanButton = /** @type {Element} */ (event.target).closest('[data-home-span]');
    if (spanButton) return setHomeSpan(spanButton.dataset.homeSpan);
    if (/** @type {Element} */ (event.target).closest('details[data-home-reports] > summary')) {
      homeAllReportsShown = !/** @type {HTMLDetailsElement} */ (/** @type {Element} */ (event.target).closest('details')).open; // (the click toggles it after this)
      return;
    }
    const removeButton = /** @type {Element} */ (event.target).closest('[data-remove-report]');
    if (removeButton) return removeReport(removeButton.dataset.removeReport, removeButton.dataset.reportKind, /** @type {HTMLButtonElement} */ (removeButton));
    // a report opens in the Analyze view, in place of its prompts
    const report = /** @type {Element} */ (event.target).closest('[data-home-report]');
    if (report) {
      openSessionView('analyze', report.dataset.homeReport);
      openReport = { sessionId: /** @type {string} */ (report.dataset.homeReport), kind: /** @type {string} */ (report.dataset.reportKind) };
      return void selectScope(/** @type {string} */ (report.dataset.homeReport));
    }
    const row = /** @type {Element} */ (event.target).closest('[data-home-session]');
    if (!row) return;
    if (sendLinkedSession(/** @type {string} */ (row.dataset.homeSession))) return; // a linked tab beside this one opens it (features/linked)
    // the Route gets a history entry of its own first, so Back returns to Home as it was, without the session
    openSessionView('route', row.dataset.homeSession);
    void selectScope(/** @type {string} */ (row.dataset.homeSession));
  });
}
