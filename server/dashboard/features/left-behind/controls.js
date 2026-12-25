'use strict';
// Session Observer dashboard — Left behind, the controls of its page and of a package's row on the Overview: Copy the
// uninstall command, Keep a package (it leaves the list), open a session, show all the rows of a section, Check again, and
// the way to the page from Storage. Nothing here removes or stops anything.
/** @param {HTMLElement} button */
async function copyUninstallCommand(button) {
  try {
    await navigator.clipboard.writeText(/** @type {string} */ (button.dataset.leftCopy));
    button.textContent = TEXT.storage.copied;
  } catch { /* the browser refused: the command is on screen to select */ }
}

// Opens a session of the log. When its day is not loaded yet, the older days are loaded first, as "Load sessions before" does.
/** @param {HTMLButtonElement} button @param {string} sessionId */
async function openLeftSession(button, sessionId) {
  button.disabled = true;
  try {
    while (!(/** @type {DashboardSession[]} */ (await readJson('/api/sessions'))).some(session => session.id === sessionId)) {
      if (!(/** @type {OlderDays} */ (await readJson('/api/history'))).olderDays) return; // its log is gone
      const response = await fetch('/api/history/older', { method: 'POST' });
      if (!response.ok) return;
      state.history = /** @type {OlderDays} */ (await response.json());
    }
    if (!state.sessions.has(sessionId)) await loadSessions();
    openSessionView('overview', sessionId);
    await selectScope(sessionId);
  } catch { /* server down */ } finally { button.disabled = false; }
}

function openLeftBehindPage() {
  elementById('storage').close();
  setViewVisible('left-behind', true); // it can be hidden in Settings → Views
  setView('left-behind');
}

function initLeftBehindControls() {
  document.addEventListener('click', async event => {
    const button = /** @type {Element} */ (event.target).closest('[data-left-copy], [data-left-keep], [data-left-session], [data-left-more], [data-left-check], [data-left-page]');
    if (!button) return;
    const { leftCopy, leftKeep, kept, leftSession, leftMore: section } = button.dataset, { opened } = allLeftBehindView;
    if (leftCopy) return void copyUninstallCommand(button);
    if (leftSession) return void openLeftSession(/** @type {HTMLButtonElement} */ (button), leftSession);
    if ('leftCheck' in button.dataset) return void loadLeftBehindPage();
    if ('leftPage' in button.dataset) return openLeftBehindPage();
    if (leftKeep) await keepLeftPackage(leftKeep, !kept);
    else if (!opened.delete(/** @type {string} */ (section))) opened.add(/** @type {string} */ (section));
    markViewDirty();
    scheduleRender('mid');
  });
}
