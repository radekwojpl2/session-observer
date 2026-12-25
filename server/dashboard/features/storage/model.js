'use strict';
// Session Observer dashboard — Storage, its data: what the data folder holds (GET /api/storage), what deleting the days
// before a day would take, and the deleting itself (POST /api/storage/delete-before).
const STORAGE_DELETE_DEFAULT_DAYS = 30; // the dialog offers to delete the days older than this, at first

/** @type {StorageView} */
const storageView = {
  answer: null, error: null, loading: false,
  deleteBefore: null,  // the day picked: "YYYY-MM-DD"
  deleting: false,
  result: null,        // { ok, text } of the last delete
};

async function loadStorage() {
  storageView.loading = true;
  renderStorageDialog();
  try {
    const response = await fetch('/api/storage');
    const body = /** @type {StorageUse & { error?: string }} */ (await response.json());
    if (!response.ok) throw new Error(String(body.error || response.status));
    storageView.answer = body;
    storageView.error = null;
    storageView.deleteBefore ||= defaultDeleteBefore(body);
  } catch (error) {
    storageView.error = /** @type {Error} */ (error).message;
  }
  storageView.loading = false;
  renderStorageDialog();
}

// the day folders are UTC days: STORAGE_DELETE_DEFAULT_DAYS before the server's today
/** @param {StorageUse} answer */
function defaultDeleteBefore(answer) {
  const today = Date.parse(answer.today + 'T00:00:00Z');
  return new Date(today - STORAGE_DELETE_DEFAULT_DAYS * DAY).toISOString().slice(0, 10);
}

// what deleting the days before `day` would take: { days, sessions, bytes, pinned } (bytes: at most, as the pinned
// sessions' files stay)
/** @param {StorageUse | null} answer @param {string | null} day */
function deletePreview(answer, day) {
  const before = (answer?.days || []).filter(entry => entry.day < /** @type {string} */ (day));
  return {
    days: before.length,
    sessions: before.reduce((sum, entry) => sum + entry.sessions - entry.pinned, 0),
    pinned: before.reduce((sum, entry) => sum + entry.pinned, 0),
    bytes: before.reduce((sum, entry) => sum + entry.bytes, 0),
  };
}

// the session logs per month, newest first: [{ month: "YYYY-MM", bytes, sessions }]
/** @param {StorageUse} answer */
function storageMonths(answer) {
  /** @type {Map<string, { month: string, bytes: number, sessions: number }>} */
  const months = new Map();
  for (const entry of answer.days) {
    const month = entry.day.slice(0, 7);
    const total = months.get(month) || { month, bytes: 0, sessions: 0 };
    total.bytes += entry.bytes;
    total.sessions += entry.sessions;
    months.set(month, total);
  }
  return [...months.values()].reverse();
}

/** @param {StorageUse} answer */
const storageLogBytes = answer => answer.days.reduce((sum, entry) => sum + entry.bytes, 0);
/** @param {StorageUse} answer */
const storageTotalBytes = answer => storageLogBytes(answer) + answer.reports.bytes + answer.other.reduce((sum, entry) => sum + entry.bytes, 0);

/** @param {string} day */
async function deleteDaysBefore(day) {
  storageView.deleting = true;
  renderStorageDialog();
  try {
    const response = await fetch('/api/storage/delete-before?day=' + encodeURIComponent(day), { method: 'POST' });
    const body = /** @type {{ sessions: number, bytes: number, error?: string }} */ (await response.json());
    if (!response.ok) throw new Error(String(body.error || response.status));
    storageView.result = { ok: true, text: TEXT.storage.deleted(body.sessions, formatBytes(body.bytes)) };
  } catch (error) {
    storageView.result = { ok: false, text: TEXT.storage.deleteFailed(/** @type {Error} */ (error).message) };
  }
  storageView.deleting = false;
  await loadStorage(); // (the pages start again, or reload their history, from the server's own message)
}
