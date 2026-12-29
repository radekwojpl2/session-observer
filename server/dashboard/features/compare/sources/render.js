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
  const isFailed = source.error !== null;
  if (!isFailed && !isCompareSourceOld(source, session)) return '';
  const label = isFailed ? words.retry : words.refresh, id = escapeHtml(session.id);
  const button = `<button type="button" class="cmp-mini" data-compare-read="${name}" data-compare-read-session="${id}" data-focus-key="read:${name}:${id}" data-focus-next="open:${id}"${isFailed ? '' : ` title="${escapeHtml(words.refreshTitle)}"`}>${escapeHtml(label)}</button>`;
  return isFailed ? `<span class="cmp-failed">${escapeHtml(words.sourceFailed(source.error))}</span> ${button}` : button;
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
