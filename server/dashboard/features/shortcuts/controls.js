'use strict';
// Session Observer dashboard — keyboard shortcuts, as listed in features/shortcuts/model.js: the turns, the sessions,
// the views and panels, and ? for the list itself.
// Keys typed into a field, or held with Ctrl, Alt or Cmd, are left alone.
const isTypingIn = target => !!target.closest?.('input, select, textarea, [contenteditable=""], [contenteditable="true"]');

function toggleShortcutsDialog() {
  const dialog = elementById('shortcuts');
  if (dialog.open) return dialog.close();
  renderShortcutsDialog();
  dialog.showModal();
}

function handleShortcutKey(event) {
  if (event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
  if (event.key === '?' && !isTypingIn(event.target)) {
    event.preventDefault();
    return toggleShortcutsDialog();
  }
  if (document.querySelector('dialog[open]')) return; // the shortcuts, or another dialog
  if (isTypingIn(event.target)) {
    if (event.key === 'Escape' && event.target.id === 'q') event.target.blur(); // Esc leaves the search
    return;
  }
  const viewIndex = /^[1-9]$/.test(event.key) ? Number(event.key) - 1 : -1; // the views, in the order of their tabs
  if (event.key === 'j' || event.key === ']') selectAdjacentTurn(1);
  else if (event.key === 'k' || event.key === '[') selectAdjacentTurn(-1);
  else if (event.key === 'g') selectEdgeTurn(-1);
  else if (event.key === 'G') selectEdgeTurn(1);
  else if (event.key === 'Escape') closeSelectedTurn();
  else if (event.key === 'J') selectAdjacentSession(1);
  else if (event.key === 'K') selectAdjacentSession(-1);
  else if (event.key === '0') selectSessionFromKeyboard(ALL_SESSIONS);
  else if (event.key === 'u') selectNextSessionNeedingYou();
  else if (event.key === '*') toggleSelectedSessionPin();
  else if (event.key === 'c' && isViewShown('compare') && state.sessions.has(state.scope)) toggleCompared(state.scope);
  else if (event.key === 's') toggleSessionsHidden();
  // Details: not in a view that has none (Home, Compare), where it would change nothing but the setting
  else if ((event.key === 'd' || event.key === 'w') && elementById('panels').hasAttribute('data-no-details')) return;
  else if (event.key === 'd') toggleDetailSize('hidden');
  else if (event.key === 'w') toggleDetailSize('wide');
  else if (event.key === 'f' && state.view === 'compare') toggleCompareWide();
  else if (event.key === 'p') toggleFrozen();
    else if (viewIndex >= 0) { const shown = visibleViews(); if (shown[viewIndex] && isViewAvailable(shown[viewIndex].id)) setView(shown[viewIndex].id); }
  else if (event.key === '/') {
    if (elementById('panels').dataset.sessions === 'hidden') setSessionsHidden(false); // the search is at the top of the list
    elementById('q').focus();
    elementById('q').select();
  } else return;
  event.preventDefault();
}

function initShortcutControls() {
  document.addEventListener('keydown', handleShortcutKey);
  const button = elementById('keysHelp');
  button.title = TEXT.shortcuts.buttonTitle;
  button.setAttribute('aria-label', TEXT.shortcuts.buttonTitle);
  button.onclick = toggleShortcutsDialog;
  const dialog = elementById('shortcuts');
  dialog.addEventListener('click', event => {
    if (event.target === dialog || event.target.closest('[data-close-shortcuts]')) return dialog.close(); // the backdrop or ×
    const tab = event.target.closest('[data-shortcut-section]');
    if (!tab) return;
    shortcutSection = tab.dataset.shortcutSection;
    renderShortcutsDialog();
  });
}
