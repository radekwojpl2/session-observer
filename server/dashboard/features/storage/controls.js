'use strict';
// Session Observer dashboard — Storage, the controls: Storage… in the Settings menu opens the dialog; in it, copying a
// folder's path, picking a day and deleting the days before it, and Clear log. Each delete asks first.
function openStorageDialog() {
  const dialog = elementById('storage');
  storageView.result = null;
  dialog.showModal();
  renderStorageDialog();
  void loadStorage();
  void loadAllLeftBehind().then(renderStorageDialog);
  void loadAllLeftPackages().then(renderStorageDialog);
}

async function copyStoragePath(button) {
  try {
    await navigator.clipboard.writeText(button.dataset.storageCopy);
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
    if (event.target === dialog || event.target.closest('[data-close-storage]')) return dialog.close(); // the backdrop or ×
    const copy = event.target.closest('[data-storage-copy]');
    if (copy) return void copyStoragePath(copy);
    if (event.target.closest('[data-storage-delete]')) {
      const day = storageView.deleteBefore, preview = deletePreview(storageView.answer, day);
      if (!preview.sessions || !confirm(TEXT.storage.deleteConfirm(day, preview.sessions))) return;
      return void deleteDaysBefore(day);
    }
    if (event.target.closest('[data-storage-clear]')) {
      if (!confirm(TEXT.clearConfirm)) return;
      await fetch('/api/clear', { method: 'POST' });
      return void loadStorage();
    }
  });
  // a new day: the preview and the button follow, without drawing the field again (it keeps the focus). A field
  // cleared, or a day half typed, picks no day: nothing to preview, nothing to delete. While a delete runs, the button
  // stays off.
  dialog.addEventListener('input', event => {
    if (event.target.id !== 'storageDay') return;
    const day = /^\d{4}-\d{2}-\d{2}$/.test(event.target.value) ? event.target.value : '';
    storageView.deleteBefore = day;
    storageView.result = null;
    elementById('storagePreview').textContent = day ? storagePreviewText(storageView.answer, day) : '';
    dialog.querySelector('[data-storage-delete]').disabled = storageView.deleting || !day || !deletePreview(storageView.answer, day).sessions;
  });
}
