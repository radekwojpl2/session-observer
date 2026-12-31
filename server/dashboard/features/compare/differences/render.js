'use strict';
// Session Observer dashboard — Compare, the Differences tile at the top of Summary: the largest changes from A
// (compare/differences/model.js). A line goes to its row.

/** @param {CompareDifference['change']} change */
const differenceChangeHtml = change => ('from' in change ? `<span class="muted">${COMPARE_LETTERS[0]}: ${escapeHtml(change.from)}</span>` : compareChangeHtml(change.cell, change.metric));

/** @param {CompareDifference} difference */
const differenceHtml = ({ index, row, label, value, change }) =>
  `<li><button type="button" class="cmp-diff" data-compare-to-row="${escapeHtml(row)}" data-focus-key="difference:${index}:${escapeHtml(row)}">${compareLetterHtml(index)}<span>${escapeHtml(label)}</span><b>${escapeHtml(value)}</b><span>${differenceChangeHtml(change)}</span></button></li>`;

/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
function compareDifferencesHtml(sessions, measures) {
  if (sessions.length < 2) return '';
  const words = TEXT.compare, title = escapeHtml(words.differences);
  if (isCompareLoading(sessions, measures) || areDifferencesLoading(sessions)) return compareCardHtml(title, '', noneHtml(words.loading));
  const lines = compareDifferences(sessions, measures);
  if (!lines.length) return compareCardHtml(title, '', noneHtml(words.noDifferences));
  return compareCardHtml(title, escapeHtml(words.differencesHint), `<ol class="cmp-diffs">${lines.map(differenceHtml).join('')}</ol>`);
}
