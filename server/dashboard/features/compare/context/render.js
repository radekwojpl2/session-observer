'use strict';
// Session Observer dashboard — Compare, the rows of what fills each session's context: the total, one bar per session
// (all on the same scale of tokens), and a row per category, whose colour is the bar's key.

// why a session has no value here
/** @param {ComparedContext | null} data */
const noContextWhy = data => (data?.isMissing ? TEXT.compare.noTranscript : data?.tokens == null ? TEXT.compare.noModelStep : TEXT.compare.notInTranscript);

/**
 * @param {ComparedContext} data
 * @param {number} most
 */
function contextBarHtml(data, most) {
  const parts = COMPARE_CONTEXT_PARTS.filter(part => data.parts[part]);
  /** @type {Record<string, string>} */
  const labels = TEXT.usageCategories;
  /** @param {string} part */
  const text = part => `${labels[part]}: ${formatTokenCount(data.parts[part] ?? 0)}`;
  return `<div class="cmp-fill" role="img" aria-label="${escapeHtml(parts.map(text).join(', '))}"><div class="cmp-bar" style="width:${(100 * (data.tokens ?? 0) / most).toFixed(1)}%">`
    + `${parts.map(part => `<i style="flex:${data.parts[part]};background:var(--cu-${part})" title="${escapeHtml(text(part))}"></i>`).join('')}</div></div>`;
}

// the session's values open its Context view
/**
 * @param {CompareNumber} metric
 * @param {DashboardSession[]} sessions
 * @param {(html: string, data: ComparedContext) => string} valueHtml
 */
function contextRow(metric, sessions, valueHtml) {
  const cells = compareCells(metric, sessions, sessions.map(() => null), false);
  const values = cells.map((cell, index) => {
    const source = compareSourceOf('context', sessions[index]), { data } = source;
    if (cell.value === null || !data) return compareNoValueHtml(source, noContextWhy(data));
    const value = `<b>${escapeHtml(metric.format(/** @type {number} */ (cell.value)))}</b>`;
    return compareLinkHtml('context', sessions[index], `context-${metric.id}`, TEXT.compare.openContext, valueHtml(value, data)) + compareChangeHtml(cell, metric);
  });
  const isRead = sessions.every(session => !compareSourceOf('context', session).loading);
  return { cells, values, isSame: isRead && isRowAllSame(cells) };
}

/**
 * @param {DashboardSession[]} sessions
 * @returns {CompareRow[]}
 */
function compareContextRows(sessions) {
  const words = TEXT.compare, sources = sessions.map(session => compareSourceOf('context', session));
  const most = Math.max(1, ...sources.map(source => source.data?.tokens ?? 0));
  const total = contextRow(CONTEXT_TOKENS_METRIC, sessions, (value, data) => `${value}${data.window ? ` <span class="muted">/ ${escapeHtml(formatTokenCount(data.window))}</span>` : ''}`);
  const bars = sessions.map((session, index) => {
    const { data } = sources[index];
    return (data?.tokens ? contextBarHtml(data, most) : '') + compareSourceNoteHtml('context', session);
  });
  const parts = comparedContextParts(sessions).map(part => {
    /** @type {Record<string, string>} */
    const labels = TEXT.usageCategories;
    const row = contextRow(contextPartMetric(part), sessions, (value, data) => value + (part === 'msgs' && !data.hasPrompt ? ` <span class="muted">${escapeHtml(words.withPrompt)}</span>` : ''));
    return { group: 'context', labelHtml: `<i class="cmp-swatch" style="background:var(--cu-${part})"></i>${escapeHtml(labels[part])}`, className: 'cmp-part', values: row.values, isSame: row.isSame };
  });
  return [
    { group: 'context', labelHtml: escapeHtml(words.contextTokens), values: total.values, isSame: total.isSame },
    // the bars go when no part differs; how each session's reading stands never does
    { group: 'context', labelHtml: escapeHtml(words.contextFill), title: words.contextFillTitle, values: bars, isSame: total.isSame && parts.every(part => part.isSame) && sessions.every(session => !compareSourceNoteHtml('context', session)) },
    ...parts,
  ];
}
