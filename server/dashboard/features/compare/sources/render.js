'use strict';
// Session Observer dashboard — Compare, how a source stands (compare/sources/model.js): it is being read, could not be
// read (with Retry), or the session went on since (with Refresh); '' when its values are all there is to say.

/**
 * @param {CompareSourceName} name
 * @param {DashboardSession} session
 */
function compareSourceNoteHtml(name, session) {
  const words = TEXT.compare, source = compareSourceOf(name, session);
  if (source.loading) return `<span class="muted cmp-reading">${escapeHtml(words.loading)}</span>`;
  if (source.error !== null) return compareFailureHtml(name, session);
  return isCompareSourceOld(source, session) ? readAgainHtml(name, session, words.refresh, words.refreshTitle) : '';
}

// the button reads all that is out of date of the session, whichever tile it is in
/**
 * @param {CompareSourceName} name
 * @param {DashboardSession} session
 * @param {string} label
 * @param {string} [title]
 */
function readAgainHtml(name, session, label, title = '') {
  const id = escapeHtml(session.id);
  return `<button type="button" class="cmp-mini" data-compare-read="${id}" data-focus-key="read:${name}:${id}" data-focus-next="open:${id}"${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(label)}</button>`;
}

/**
 * @param {CompareSourceName} name
 * @param {DashboardSession} session
 */
function compareFailureHtml(name, session) {
  const { error } = compareSourceOf(name, session);
  return error === null ? '' : `<span class="cmp-failed">${escapeHtml(TEXT.compare.sourceFailed(error))}</span> ${readAgainHtml(name, session, TEXT.compare.retry)}`;
}

// the cell of a value that is not there: still being read, or n/a with the reason
/**
 * @param {CompareSource<unknown>} source
 * @param {string} [why]
 */
const compareNoValueHtml = (source, why) => (source.loading && source.data === null ? '<span class="muted">…</span>' : compareNaHtml(source.error ?? why));

// a value that opens the session's own view, where the details are
/**
 * @param {string} view
 * @param {DashboardSession} session
 * @param {string} key
 * @param {string} title
 * @param {string} html
 */
const compareLinkHtml = (view, session, key, title, html) =>
  `<button type="button" class="cmp-link" data-compare-view="${view}" data-compare-view-session="${escapeHtml(session.id)}" data-focus-key="${key}:${escapeHtml(session.id)}" title="${escapeHtml(title)}">${html}</button>`;

// A row of values from a source: each one opens the view that has its details, with its change from A beside it. It is
// the same for every session only once all of them were read
/** @type {<Name extends CompareSourceName>(name: Name, metric: CompareNumber, sessions: DashboardSession[], options: CompareSourceRowOptions<CompareSourceData[Name]>) => { key: string, values: string[], isSame: boolean }} */
function compareSourceRow(name, metric, sessions, { view, title, isScored = false, valueHtml = String, emptyHtml = () => null, why }) {
  const cells = compareCells(metric, sessions, sessions.map(() => null), isScored);
  const values = cells.map((cell, index) => {
    const session = sessions[index], source = compareSourceOf(name, session), { data } = source;
    // a value that leaves something out is at least that much, and says why on hover
    const reason = cell.partial ? why?.(data) : '', least = cell.partial ? '≥ ' : '';
    const html = !data ? null : cell.value === null ? emptyHtml(data) : valueHtml(`<b${reason ? ` title="${escapeHtml(reason)}"` : ''}>${least}${escapeHtml(metric.format(Number(cell.value)))}</b>`, data);
    if (html === null) return compareNoValueHtml(source, why?.(data));
    return compareLinkHtml(view, session, `${name}-${metric.id}`, title, html) + (cell.value === null ? '' : compareChangeHtml(cell, metric));
  });
  const isRead = sessions.every(session => { const { loading, error } = compareSourceOf(name, session); return !loading && error === null; });
  return { key: compareRowKey(metric), values, isSame: isRead && isRowAllSame(cells) };
}
