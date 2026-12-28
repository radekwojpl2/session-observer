'use strict';
// Session Observer dashboard — Usage, the view: on the band its header (title, the period, grouping and measure, the
// totals as tiles), then one stacked bar per day by agent, model or project, and the same numbers as lists (by agent,
// by model, by project, the sessions that cost the most), which also stand in for the chart for anyone who can't tell
// its colours apart.
const USAGE_CHART = { height: 200, plot: 180, top: 6, gap: 1, columnGap: 6, barMax: 80, radius: 6, labelSpread: 4.5 };
/** @type {UsageSummary | null} */
let usageShown = null; // the summary the view shows, for the hover card of its chart (usage/controls.js)

// the colour of a series: an agent's own colour, a model's or project's slot, or grey for "Other"
/** @param {string} key */
function usageSeriesClass(key) {
  if (key === OTHER_GROUP) return 'useries useries-other';
  if (usageGrouping() === 'agent') return `useries useries-agent agent-${agentKey(key)}`;
  return 'useries';
}
// a series' colour: a model's or project's slot; a tag's own colour (features/tags), grey for no tag yet
/**
 * @param {UsageSummary} summary
 * @param {string} key
 */
function usageSeriesVar(summary, key) {
  if (key === OTHER_GROUP || usageGrouping() === 'agent') return '';
  if (usageGrouping() === 'topic') return key === UNTAGGED || tagSlot(key) < 0 ? '--u:var(--s-other);' : `--u:var(--tag-${tagSlot(key) + 1});`;
  return `--u:var(--u-${summary.slots.get(key) + 1});`;
}
/**
 * @param {UsageSummary} summary
 * @param {string} key
 */
const usageSeriesStyle = (summary, key) => (usageSeriesVar(summary, key) ? `style="${usageSeriesVar(summary, key)}"` : '');
/**
 * @param {UsageSummary} summary
 * @param {string} key
 */
const usageSwatchHtml = (summary, key) => `<i class="uswatch ${usageSeriesClass(key)}" ${usageSeriesStyle(summary, key)}></i>`;

/**
 * @param {'period' | 'grouping' | 'measure'} name
 * @param {readonly (string | number)[]} options
 * @param {string | number} current
 * @param {Record<string, string>} labels
 */
function usageSegmentedHtml(name, options, current, labels) {
  return `<span class="vseg" role="group" aria-label="${escapeHtml(TEXT.usage[/** @type {'periodLabel' | 'groupingLabel' | 'measureLabel'} */ (name + 'Label')])}">${options.map(option =>
    `<button type="button" data-usage-${name}="${option}" aria-pressed="${option === current}" class="${option === current ? 'cur' : ''}">${escapeHtml(labels[option])}</button>`).join('')}</span>`;
}

function usageControlsHtml() {
  const periods = Object.fromEntries(USAGE_PERIODS.map(days => [days, TEXT.usage.lastDays(days)]));
  return `<div class="vhead-tools">
      ${usageSegmentedHtml('period', USAGE_PERIODS, usageView.period, periods)}
      ${usageSegmentedHtml('grouping', usageGroupings(), usageGrouping(), TEXT.usage.groupings)}
      ${usageSegmentedHtml('measure', USAGE_MEASURES, usageView.measure, TEXT.usage.measures)}
    </div>`;
}

// a tile on the band: its label, the number, and a small line under it (kept, empty, so the tiles line up)
/**
 * @param {string} label
 * @param {string} value
 * @param {string | undefined} [note]
 */
const usageTileHtml = (label, value, note) =>
  `<div class="tile"><div class="l">${escapeHtml(label)}</div><div class="v">${escapeHtml(value)}</div><div class="s">${escapeHtml(note || '')}&nbsp;</div></div>`;

/** @param {UsageSummary} summary */
function usageTilesHtml(summary) {
  const { totals } = summary, labels = TEXT.usage.tiles;
  const partial = totals.unpriced > 0;
  const cost = totals.steps && (totals.usd > 0 || !partial) ? formatUsd(totals.usd) + (partial ? '*' : '') : '–';
  const perDay = summary.activeDays ? formatUsd(totals.usd / summary.activeDays) : '–';
  const busiest = summary.busiest ? formatUsageDay(summary.busiest.day, true) : '–';
  return `<div class="tiles utiles">
      ${usageTileHtml(labels.cost, cost, partial ? TEXT.usage.unpricedSteps(totals.unpriced) : TEXT.costNote)}
      ${usageTileHtml(labels.perDay, perDay, TEXT.usage.activeDays(summary.activeDays, summary.days.length))}
      ${usageTileHtml(labels.tokens, formatCompactNumber(totalTokens(totals)), TEXT.usage.tokensNote(formatCompactNumber(totals.output)))}
      ${usageTileHtml(labels.modelSteps, formatCompactNumber(totals.steps))}
      ${usageTileHtml(labels.prompts, formatCompactNumber(totals.prompts))}
      ${usageTileHtml(labels.sessions, String(summary.sessionCount))}
      ${usageTileHtml(labels.busiest, busiest, summary.busiest ? formatUsageValue(usageValue(summary.busiest.total)) : '')}
    </div>`;
}

// a round step for the y axis: 1, 2 or 5 × a power of ten, so that two gridlines cover the highest day
/** @param {number} value */
function niceCeiling(value) {
  if (!(value > 0)) return usageView.measure === 'cost' ? 1 : 1000;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find(multiple => multiple * power >= value);
  return /** @type {number} */ (step) * power;
}

// the hover card of a day: the day and its total, then each series with its value, then its steps, prompts, sessions
/**
 * @param {UsageSummary} summary
 * @param {UsageDayTotals} entry
 */
function usageDayCardHtml(summary, entry) {
  const head = formatUsageDay(entry.day, true);
  if (!entry.total.steps) return `<b>${escapeHtml(head)}</b><span class="muted">${escapeHtml(TEXT.usage.noUsage)}</span>`;
  const rows = summary.series.map(series => {
    const totals = entry.bySeries.get(series.key), value = totals ? usageValue(totals) : 0;
    return value > 0 ? `<span class="uhrow">${usageSwatchHtml(summary, series.key)}<span>${escapeHtml(series.label)}</span><span>${escapeHtml(formatUsageValue(value))}</span></span>` : '';
  }).join('');
  return `<b>${escapeHtml(head)} · ${escapeHtml(formatUsageValue(usageValue(entry.total)))}</b>${rows}
    <span class="muted">${escapeHtml(`${countOf(entry.total.steps, 'modelStep')} · ${countOf(entry.total.prompts, 'prompt')} · ${TEXT.usage.sessionsCount(entry.total.sessions.size)}`)}</span>`;
}

// the text of a day for a screen reader (the hover card shows it to the eye)
/**
 * @param {UsageSummary} summary
 * @param {UsageDayTotals} entry
 */
function usageDayLabel(summary, entry) {
  const lines = [formatUsageDay(entry.day, true)];
  if (!entry.total.steps) return lines.concat(TEXT.usage.noUsage).join(', ');
  lines.push(`${TEXT.usage.total}: ${formatUsageValue(usageValue(entry.total))}`);
  for (const series of summary.series) {
    const totals = entry.bySeries.get(series.key);
    if (totals && usageValue(totals) > 0) lines.push(`${series.label}: ${formatUsageValue(usageValue(totals))}`);
  }
  return lines.join(', ');
}

// a bar with only its top corners round
/**
 * @param {number} x
 * @param {number} y
 * @param {number} width
 * @param {number} height
 * @param {number} radius
 */
function roundTopPath(x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height);
  /** @param {number} value */
  const f = value => value.toFixed(1);
  return `M${f(x)},${f(y + height)}V${f(y + r)}Q${f(x)},${f(y)} ${f(x + r)},${f(y)}H${f(x + width - r)}Q${f(x + width)},${f(y)} ${f(x + width)},${f(y + r)}V${f(y + height)}Z`;
}

/**
 * @param {UsageSummary} summary
 * @param {number} width
 */
function usageChartSvg(summary, width) {
  const { height, plot, top, gap, columnGap, barMax, radius, labelSpread } = USAGE_CHART;
  const plotBottom = top + plot, plotHeight = plot;
  const highest = niceCeiling(Math.max(0, ...summary.perDay.map(entry => usageValue(entry.total))));
  const yLabels = [1, 0.5].map(share => formatUsageValue(highest * share));
  const left = Math.max(36, Math.max(...yLabels.map(label => label.length)) * 6.5 + 8);
  const count = summary.days.length, columnWidth = (width - left) / count;
  const barWidth = Math.max(3, Math.min(barMax, columnWidth - Math.min(columnGap, columnWidth * 0.3)));
  /** @param {number} value */
  const yOf = value => plotBottom - plotHeight * value / highest;

  let svg = '';
  // the days that can miss sessions: shaded, left of the oldest loaded day
  const { partialBefore } = summary;
  if (partialBefore) {
    const partialCount = summary.days.filter(day => day < partialBefore).length;
    if (partialCount) svg += `<rect class="upartial" x="${left}" y="${top}" width="${(partialCount * columnWidth).toFixed(1)}" height="${plotHeight}"/>`;
  }
  [1, 0.5].forEach((share, index) => {
    const y = yOf(highest * share).toFixed(1);
    svg += `<line class="grid" x1="0" x2="${width}" y1="${y}" y2="${y}"/><text class="ax uy" x="0" y="${Number(y) + 4}">${escapeHtml(yLabels[index])}</text>`;
  });
  svg += `<line class="base" x1="${left}" x2="${width}" y1="${plotBottom}" y2="${plotBottom}"/>`;
  const labelEvery = Math.max(1, Math.ceil(count / labelSpread));
  summary.perDay.forEach((entry, index) => {
    const columnLeft = left + index * columnWidth, x = columnLeft + (columnWidth - barWidth) / 2;
    let stackTop = plotBottom, segments = '';
    const drawnSeries = summary.series.filter(series => { const totals = entry.bySeries.get(series.key); return totals && usageValue(totals) > 0; });
    drawnSeries.forEach((series, seriesIndex) => {
      const value = usageValue(/** @type {UsageTotals} */ (entry.bySeries.get(series.key)));
      const segmentHeight = plotHeight * value / highest;
      // a hairline of the tile's own colour between segments; a segment too thin for it still shows as a hairline
      const drawn = Math.max(1, segmentHeight - (stackTop < plotBottom ? gap : 0));
      stackTop -= segmentHeight;
      const attributes = `class="${usageSeriesClass(series.key)}" ${usageSeriesStyle(summary, series.key)}`;
      segments += seriesIndex === drawnSeries.length - 1
        ? `<path ${attributes} d="${roundTopPath(x, stackTop, barWidth, drawn, radius)}"/>`
        : `<rect ${attributes} x="${x.toFixed(1)}" y="${stackTop.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${drawn.toFixed(1)}"/>`;
    });
    // a day without usage: a flat mark on the axis, so the days with usage stand out
    const empty = drawnSeries.length ? '' : `<path class="uempty" d="${roundTopPath(x, plotBottom - 3, barWidth, 3, 1)}"/>`;
    const isToday = index === count - 1;
    svg += `<g class="ucol" data-usage-day="${index}" aria-label="${escapeHtml(usageDayLabel(summary, entry))}"><rect class="hit" x="${columnLeft.toFixed(1)}" y="0" width="${columnWidth.toFixed(1)}" height="${plotBottom}"/>${empty}${segments}</g>`;
    if ((count - 1 - index) % labelEvery === 0) {
      svg += `<text class="ax${isToday ? ' today' : ''}" x="${(columnLeft + columnWidth / 2).toFixed(1)}" y="${height - 4}" text-anchor="middle">${escapeHtml(isToday ? TEXT.usage.today : formatUsageDay(entry.day))}</text>`;
    }
  });
  return chartSvg('usage', width, height, `${/** @type {Record<string, string>} */ (TEXT.usage.chartTitles)[usageView.measure]} · ${/** @type {Record<string, string>} */ (TEXT.usage.by)[usageGrouping()]}`, svg);
}

/** @param {UsageSummary} summary */
function usageSeriesLegendHtml(summary) {
  return `<span class="ulegend">${summary.series.map(series => `<span>${usageSwatchHtml(summary, series.key)}${escapeHtml(series.label)}</span>`).join('')}</span>`;
}

// a white tile: its title, a note beside it, things at its right, and its body
/**
 * @param {string} title
 * @param {string | null | undefined} note
 * @param {string} right
 * @param {string} body
 * @param {string} [extraClass]
 */
const usageTileCardHtml = (title, note, right, body, extraClass = '') =>
  `<section class="vtile ucard ${extraClass}"><div class="uh"><span class="ut">${escapeHtml(title)}</span>${note ? `<span class="un">${note}</span>` : ''}<span class="grow"></span>${right || ''}</div>${body}</section>`;

/**
 * @param {UsageSummary} summary
 * @param {number} width
 */
function usageChartCardHtml(summary, width) {
  const title = /** @type {Record<string, string>} */ (TEXT.usage.chartTitles)[usageView.measure];
  if (!summary.totals.steps) return usageTileCardHtml(title, '', '', `<div class="none">${escapeHtml(TEXT.usage.nothing)}</div>`, 'uchart-card');
  return usageTileCardHtml(title, escapeHtml(TEXT.usage.chartNote), usageSeriesLegendHtml(summary),
    `<div class="uchart">${usageChartSvg(summary, width)}<div class="uhover" hidden></div></div>`, 'uchart-card');
}

// one list: a row per group, with its share of the period as a bar
/**
 * @param {UsageSummary} summary
 * @param {string} grouping
 */
function usageListHtml(summary, grouping) {
  const groups = summary.lists[grouping];
  const total = usageValue(summary.totals);
  const coloured = grouping === usageGrouping();
  const rows = groups.map(group => {
    const value = usageValue(group.totals), share = total > 0 ? value / total : 0;
    // its colour in the chart; a group the chart leaves out (nothing in this measure, e.g. an unpriced model as cost)
    // gets an empty swatch, not the grey of "Other"; a list the chart does not group by takes the accent
    const inChart = grouping === 'agent' || summary.slots.has(group.key) || value > 0;
    const seriesKey = summary.slots.has(group.key) || grouping === 'agent' ? group.key : OTHER_GROUP;
    const swatch = !coloured ? '<i class="uswatch uswatch-plain"></i>' : inChart ? usageSwatchHtml(summary, seriesKey) : '<i class="uswatch uswatch-none"></i>';
    const barColour = coloured && inChart ? usageSeriesVar(summary, seriesKey) : '';
    const barClass = coloured && inChart ? usageSeriesClass(seriesKey) : '';
    const title = grouping === 'project' ? group.key || TEXT.noProject : group.label;
    const note = `${formatCompactNumber(totalTokens(group.totals))} ${TEXT.usage.tokensShort} · ${TEXT.usage.sessionsCount(group.totals.sessions.size)}`
      + (group.totals.unpriced ? ` · ${TEXT.usage.unpricedSteps(group.totals.unpriced)}` : '');
    return `<div class="urow" ${tooltipAttribute(`${title}\n${note}`)}>
        <span class="uname">${swatch}<span class="${grouping === 'model' ? 'mono' : ''}">${escapeHtml(group.label)}</span></span>
        <span class="ushare"><i class="${barClass}" style="${barColour}width:${(share * 100).toFixed(1)}%"></i></span>
        <span class="uval">${escapeHtml(formatUsageValue(value))}${group.totals.unpriced && usageView.measure === 'cost' ? '*' : ''}</span>
        <span class="upct">${Math.round(share * 100)}%</span>
      </div>`;
  }).join('');
  return usageTileCardHtml(/** @type {Record<string, string>} */ (TEXT.usage.by)[grouping], '', '', rows || `<div class="none">${escapeHtml(TEXT.usage.nothing)}</div>`);
}

/** @param {UsageSummary} summary */
function usageTopSessionsHtml(summary) {
  const agents = new Set(summary.topSessions.map(({ session }) => session.agent || DEFAULT_AGENT)); // named only when they differ
  const rows = summary.topSessions.map(({ session, totals }) => `<button type="button" class="urow usess" data-usage-session="${escapeHtml(session.id)}" ${tooltipAttribute(`${sessionName(session)}\n${session.cwd || ''}\n${TEXT.usage.openSession}`)}>
      <span class="uname">${agents.size > 1 ? agentBadgeHtml(session.agent, 'agent-tag') : ''}<span>${escapeHtml(shorten(sessionName(session), 90))}</span></span>
      <span class="muted uproj">${escapeHtml(baseName(projectKey(session.cwd)))}</span>
      <span class="uval">${escapeHtml(formatUsageValue(usageValue(totals)))}${totals.unpriced && usageView.measure === 'cost' ? '*' : ''}</span>
    </button>`).join('');
  return usageTileCardHtml(/** @type {Record<string, string>} */ (TEXT.usage.topSessions)[usageView.measure], escapeHtml(TEXT.usage.topSessionsNote), '', rows || `<div class="none">${escapeHtml(TEXT.usage.nothing)}</div>`);
}

/** @param {UsageSummary} summary */
function usagePartialHtml(summary) {
  if (!summary.partialBefore) return '';
  return `<div class="unotice">${escapeHtml(TEXT.usage.partial(formatUsageDay(summary.partialBefore)))}
      <button type="button" data-usage-load-older title="${escapeHtml(TEXT.loadOlderTitle)}">${escapeHtml(TEXT.loadOlderSessions(summary.partialBefore))}</button></div>`;
}

function usageViewHtml() {
  const lead = `<div class="vhead-sub ulead">${escapeHtml(TEXT.usage.lead(browserTimeZone()))}${state.agent || state.project || state.searchText ? ` <span class="muted">· ${escapeHtml(TEXT.filtered)}</span>` : ''}</div>`;
  /** @param {string} tiles */
  const head = tiles => `<header class="vhead"><div class="vhead-main"><h2 class="vhead-title">${escapeHtml(TEXT.views.usage)}</h2></div>${usageControlsHtml()}${lead}${tiles}</header>`;
  if (!usageView.answer) {
    usageShown = null;
    const status = usageView.error ? TEXT.usage.cantLoad(usageView.error) : TEXT.usage.loading;
    return `<div class="usage">${head('')}<div class="ubody"><div class="none">${escapeHtml(status)}</div></div></div>`;
  }
  const summary = /** @type {UsageSummary} */ (usageSummary()); // there is an answer
  usageShown = summary;
  const width = Math.max(320, (viewBox().clientWidth || 800) - 50);
  return `<div class="usage">${head(usageTilesHtml(summary))}<div class="ubody">${usageView.error ? `<div class="unotice">${escapeHtml(TEXT.usage.cantLoad(usageView.error))}</div>` : ''}
      ${usagePartialHtml(summary)}${usageChartCardHtml(summary, width)}${usageTopicsHtml(summary)}
      <div class="ulists">${usageListHtml(summary, 'agent')}${usageListHtml(summary, 'model')}${usageListHtml(summary, 'project')}</div>
      ${usageTopSessionsHtml(summary)}</div></div>`;
}
