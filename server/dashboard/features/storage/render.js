'use strict';
// Session Observer dashboard — Storage, the dialog: how much is on disk, where each agent's logs are, the session logs
// by agent and by month, the other files in the data folder, the way to the Left behind page, keeping and deleting old days, and Clear log.
const STORAGE_MONTHS_SHOWN = 12;

/**
 * @param {string} label
 * @param {number} bytes
 * @param {number} most
 * @param {string | undefined} [note]
 */
const storageBarHtml = (label, bytes, most, note) => `<div class="stg-row" title="${escapeHtml(note || '')}">
    <span class="stg-name">${label}</span><span class="stg-bar"><i style="width:${most ? (100 * bytes / most).toFixed(1) : 0}%"></i></span>
    <span class="stg-size">${escapeHtml(formatBytes(bytes))}</span></div>`;

/** @param {string} text */
const copyButtonHtml = text => `<button type="button" class="stg-copy" data-storage-copy="${escapeHtml(text)}">${escapeHtml(TEXT.storage.copy)}</button>`;

/**
 * @param {string} what
 * @param {string} folder
 * @param {string} note
 */
function storageLocationRowHtml(what, folder, note) {
  return `<div class="stg-loc"><span class="stg-what">${what}</span><code class="mono">${escapeHtml(folder)}</code>${copyButtonHtml(folder)}<span class="muted">${escapeHtml(note)}</span></div>`;
}

// where the logs are: Session Observer's own, and each agent's own sessions as the loaded sessions name them
/** @param {StorageUse} answer */
function storageLocationsHtml(answer) {
  const text = TEXT.storage;
  const agents = answer.locations.map(location => storageLocationRowHtml(agentBadgeHtml(location.agent, 'agent-tag'), /** @type {string} */ (location.folder), text.agentSeen(location.sessions))).join('');
  return `<section><h3>${escapeHtml(text.whereTitle)}</h3>
      ${storageLocationRowHtml(escapeHtml(text.observer), answer.logDir, text.observerNote)}
      ${agents || `<p class="muted">${escapeHtml(text.noAgentFiles)}</p>`}
      <p class="muted stg-note">${escapeHtml(text.agentNote)}</p></section>`;
}

/** @param {StorageUse} answer */
function storageLogsHtml(answer) {
  const text = TEXT.storage;
  if (!answer.days.length) return `<section><h3>${escapeHtml(text.logsTitle)}</h3><p class="muted">${escapeHtml(text.noLogs)}</p></section>`;
  const mostByAgent = Math.max(...answer.agents.map(agent => agent.bytes));
  const byAgent = answer.agents.map(agent => storageBarHtml(agentBadgeHtml(agent.agent, 'agent-tag'), agent.bytes, mostByAgent, text.sessionsCount(agent.sessions))).join('');
  const months = storageMonths(answer).slice(0, STORAGE_MONTHS_SHOWN);
  const mostByMonth = Math.max(...months.map(month => month.bytes));
  const byMonth = months.map(month => {
    const [year, number] = month.month.split('-').map(Number);
    const label = new Date(year, number - 1, 15).toLocaleDateString(TIME_LOCALE, { month: 'short', year: 'numeric' });
    return storageBarHtml(escapeHtml(label), month.bytes, mostByMonth, text.sessionsCount(month.sessions));
  }).join('');
  return `<section><h3>${escapeHtml(text.logsTitle)} <span class="muted">${escapeHtml(formatBytes(storageLogBytes(answer)))}</span></h3>
      <div class="stg-cols"><div><h4>${escapeHtml(text.byAgent)}</h4>${byAgent}</div><div><h4>${escapeHtml(text.byMonth)}</h4>${byMonth}</div></div></section>`;
}

/** @param {StorageUse} answer */
function storageOtherHtml(answer) {
  const text = TEXT.storage;
  const entries = [{ label: escapeHtml(text.reports), bytes: answer.reports.bytes }, ...answer.other.map(entry => ({ label: `<code class="mono">${escapeHtml(entry.name)}</code>`, bytes: entry.bytes }))]
    .sort((a, b) => b.bytes - a.bytes);
  const most = Math.max(...entries.map(entry => entry.bytes));
  return `<section><h3>${escapeHtml(text.otherTitle)}</h3>${entries.map(entry => storageBarHtml(entry.label, entry.bytes, most)).join('')}
      <p class="muted stg-note">${escapeHtml(text.otherNote)}</p></section>`;
}

/**
 * @param {StorageUse | null} answer
 * @param {string | null} day
 */
function storagePreviewText(answer, day) {
  const preview = deletePreview(answer, day), text = TEXT.storage;
  if (!preview.sessions) return text.deleteNothing;
  return text.deletePreview(preview.days, preview.sessions, formatBytes(preview.bytes)) + (preview.pinned ? ' ' + text.pinnedKept(preview.pinned) : '');
}

/** @param {StorageUse} answer */
function storageDeleteHtml(answer) {
  const text = TEXT.storage, day = storageView.deleteBefore;
  const keep = answer.keepDays ? text.keepDays(answer.keepDays, answer.keptFrom) : text.keepAll;
  const nothing = !deletePreview(answer, day).sessions;
  const result = storageView.result ? `<p class="stg-result ${storageView.result.ok ? 'ok' : 'bad'}" role="status">${escapeHtml(storageView.result.text)}</p>` : '';
  return `<section><h3>${escapeHtml(text.deleteTitle)}</h3><p class="stg-note">${escapeHtml(keep)}</p>
      <div class="stg-delete"><label>${escapeHtml(text.deleteLabel)} <input type="date" id="storageDay" value="${escapeHtml(day)}" max="${escapeHtml(answer.today)}"></label>
        <button type="button" class="stg-danger-button" data-storage-delete${nothing || storageView.deleting ? ' disabled' : ''}>${escapeHtml(text.deleteButton)}</button></div>
      <p class="muted stg-note" id="storagePreview">${escapeHtml(storagePreviewText(answer, day))}</p>
      <p class="muted stg-note">${escapeHtml(text.utcNote)}</p>${result}</section>`;
}

function renderStorageDialog() {
  const dialog = elementById('storage');
  if (!dialog.open) return;
  const text = TEXT.storage, answer = storageView.answer;
  const head = `<div class="khead"><h2>${escapeHtml(text.title)}</h2><button type="button" class="kclose" data-close-storage aria-label="${escapeHtml(text.close)}" title="${escapeHtml(text.close)} (Esc)">${iconSvg('close')}</button></div>`;
  let body;
  if (!answer) body = `<p class="muted">${escapeHtml(storageView.error ? text.cantLoad(storageView.error) : text.loading)}</p>`;
  else {
    const oldest = answer.days[0]?.day;
    body = `<p class="stg-total"><b>${escapeHtml(formatBytes(storageTotalBytes(answer)))}</b> ${escapeHtml(text.onDisk)}`
      + (oldest ? ` · ${escapeHtml(text.summary(answer.days.length, oldest))}` : '') + `<br><code class="mono">${escapeHtml(answer.dataDir)}</code> ${copyButtonHtml(answer.dataDir)}</p>`
      + storageLocationsHtml(answer) + storageLogsHtml(answer) + storageOtherHtml(answer) + storageLeftBehindHtml() + storageDeleteHtml(answer)
      + `<section class="stg-clear"><button type="button" class="stg-danger-button" data-storage-clear title="${escapeHtml(TEXT.clearLogTitle)}">${escapeHtml(TEXT.clearLog)}</button><span class="muted">${escapeHtml(text.clearNote)}</span></section>`;
  }
  const scrollTop = dialog.scrollTop;
  dialog.innerHTML = `<div class="kbody stg">${head}${body}</div>`;
  dialog.scrollTop = scrollTop;
}
