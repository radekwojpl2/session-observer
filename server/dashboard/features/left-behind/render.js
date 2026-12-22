'use strict';
// Session Observer dashboard — the Left behind card of a session's Overview: its scratchpad folder, with the number of
// files, their size, the last change and the largest entries. It only shows them.

// "312 files · 8.5 MB · last change 7d ago"; past the most the server counts, "more than 100,000 files · more than …"
function leftBehindNote({ files, moreFiles, bytes, lastChange }) {
  const text = TEXT.leftBehind;
  const amounts = [TEXT.count(files.toLocaleString(TIME_LOCALE), TEXT.nouns.file(files)), formatBytes(bytes)];
  return [...(moreFiles ? amounts.map(text.moreThan) : amounts), text.lastChange(formatAgo(lastChange))].join(' · ');
}

// the card, or '' when the session has no such folder, or an empty one: it left nothing
function leftBehindCardHtml(session) {
  if (!session.scratchpad || leftBehindView.sessionId !== session.id) return '';
  const { data, error } = leftBehindView, text = TEXT.leftBehind;
  if (error) return overviewCardHtml(escapeHtml(text.title), '', noneHtml(text.cantMeasure(error)), true);
  if (!data?.files) return '';
  const rows = data.largest.map(entry => `<div class="vrow" ${tooltipAttribute(entry.name)}>
    <span class="a mono">${escapeHtml(entry.name)}</span><span class="b">${escapeHtml(formatBytes(entry.bytes))}</span></div>`);
  const folder = `<div class="left-path"><span class="muted">${escapeHtml(text.scratchpad)}</span> <span class="mono">${escapeHtml(data.path)}</span></div>`;
  return overviewCardHtml(escapeHtml(text.title), `<span title="${escapeHtml(new Date(data.lastChange).toLocaleString(TIME_LOCALE))}">${escapeHtml(leftBehindNote(data))}</span>`, folder + (rows.length ? listHtml(rows) : ''), true);
}
