'use strict';
// Session Observer dashboard — Storage, the controls: Storage… in the Settings menu opens the dialog; in it, copying a
// folder's path, picking a day and deleting the days before it, and Clear log. Each delete asks first.
function openStorageDialog() {
  const dialog = elementById('storage');
  storageView.result = null;
  dialog.showModal();
  renderStorageDialog();
  void loadStorage();
}

/** @param {HTMLElement} button */
async function copyStoragePath(button) {
  try {
    await navigator.clipboard.writeText(/** @type {string} */ (button.dataset.storageCopy));
    button.textContent = TEXT.storage.copied;
  } catch { /* the browser refused: the path is on screen to select */ }
}

function initStorageControls() {
  elementById('storageOpen').onclick = () => {
    elementById('settings').open = false;
    openStorageDialog();
  };
  const dialog = elementById('storage');
  dialog.addEventListener('click', async event => {
    if (event.target === dialog || /** @type {Element} */ (event.target).closest('[data-close-storage]')) return dialog.close(); // the backdrop or ×
    const copy = /** @type {Element} */ (event.target).closest('[data-storage-copy]');
    if (copy) return void copyStoragePath(copy);
    if (/** @type {Element} */ (event.target).closest('[data-storage-delete]')) {
      const day = storageView.deleteBefore, preview = deletePreview(storageView.answer, day);
      if (!preview.sessions || !confirm(TEXT.storage.deleteConfirm(/** @type {string} */ (day), preview.sessions))) return;
      return void deleteDaysBefore(/** @type {string} */ (day));
    }
    if (/** @type {Element} */ (event.target).closest('[data-storage-clear]')) {
      if (!confirm(TEXT.clearConfirm)) return;
      await fetch('/api/clear', { method: 'POST' });
      return void loadStorage();
    }
  });
  // a new day: the preview and the button follow, without drawing the field again (it keeps the focus). A field
  // cleared, or a day half typed, picks no day: nothing to preview, nothing to delete. While a delete runs, the button
  // stays off.
  dialog.addEventListener('input', event => {
    if (/** @type {Element} */ (event.target).id !== 'storageDay') return;
    const day = /^\d{4}-\d{2}-\d{2}$/.test(/** @type {HTMLInputElement} */ (event.target).value) ? /** @type {HTMLInputElement} */ (event.target).value : '';
    storageView.deleteBefore = day;
    storageView.result = null;
    /** @type {HTMLElement} */ (elementById('storagePreview')).textContent = day ? storagePreviewText(storageView.answer, day) : '';
    /** @type {HTMLButtonElement} */ (dialog.querySelector('[data-storage-delete]')).disabled = storageView.deleting || !day || !deletePreview(storageView.answer, day).sessions;
  });
}
