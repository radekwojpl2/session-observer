'use strict';
// Session Observer dashboard — Left behind, the controls of a package's row, on the Overview and in Storage: Copy its
// uninstall command, Keep it (it leaves the list), open its session, and Show all. Nothing here removes a package.
async function copyUninstallCommand(button) {
  try {
    await navigator.clipboard.writeText(button.dataset.leftCopy);
    button.textContent = TEXT.storage.copied;
  } catch { /* the browser refused: the command is on screen to select */ }
}

// Opens a session of the log. When its day is not loaded yet, the older days are loaded first, as "Load sessions before" does.
async function openLeftSession(button, sessionId) {
  button.disabled = true;
  try {
    while (!(await readJson('/api/sessions')).some(session => session.id === sessionId)) {
      if (!(await readJson('/api/history')).olderDays) return; // its log is gone
      const response = await fetch('/api/history/older', { method: 'POST' });
      if (!response.ok) return;
      state.history = await response.json();
    }
    if (!state.sessions.has(sessionId)) await loadSessions();
    elementById('storage').close();
    openSessionView('overview', sessionId);
    await selectScope(sessionId);
  } catch { /* server down */ } finally { button.disabled = false; }
}

function initLeftBehindControls() {
  document.addEventListener('click', async event => {
    const button = event.target.closest('[data-left-copy], [data-left-keep], [data-left-session], [data-left-all]');
    if (!button) return;
    const { leftCopy, leftKeep, kept, leftSession } = button.dataset;
    if (leftCopy) return void copyUninstallCommand(button);
    if (leftSession) return void openLeftSession(button, leftSession);
    if (leftKeep) await keepLeftPackage(leftKeep, !kept);
    else allLeftBehindView.showsAll = !allLeftBehindView.showsAll;
    renderStorageDialog();
    scheduleRender('mid');
  });
}
