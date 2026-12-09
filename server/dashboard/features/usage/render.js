'use strict';
// Session Observer dashboard — Usage, the view: totals, one stacked bar per day by agent, model or project, and the
// same numbers as lists (by agent, by model, by project, the sessions that cost the most), which also stand in for the
// chart for anyone who can't tell its colours apart.
const USAGE_CHART = { height: 180, left: 56, top: 10, bottom: 22, gap: 2, barMax: 34, labelsMax: 10 };

// the colour of a series: an agent's own colour, a model's or project's slot, or grey for "Other"
function usageSeriesClass(key) {
  if (key === OTHER_GROUP) return 'useries useries-other';
  if (usageView.grouping === 'agent') return `useries useries-agent agent-${agentKey(key)}`;
  return 'useries';
}
const usageSeriesStyle = (summary, key) => (key !== OTHER_GROUP && usageView.grouping !== 'agent' ? `style="--u:var(--u-${summary.slots.get(key) + 1})"` : '');
const usageSwatchHtml = (summary, key) => `<i class="uswatch ${usageSeriesClass(key)}" ${usageSeriesStyle(summary, key)}></i>`;

function usageSegmentedHtml(name, options, current, labels) {
  return `<span class="useg" role="group" aria-label="${escapeHtml(TEXT.usage[name + 'Label'])}">${options.map(option =>
    `<button type="button" data-usage-${name}="${option}" aria-pressed="${option === current}" class="${option === current ? 'cur' : ''}">${escapeHtml(labels[option])}</button>`).join('')}</span>`;
}

function usageControlsHtml() {
  const periods = Object.fromEntries(USAGE_PERIODS.map(days => [days, TEXT.usage.lastDays(days)]));
  return `<div class="ucontrols">
      ${usageSegmentedHtml('period', USAGE_PERIODS, usageView.period, periods)}
      ${usageSegmentedHtml('grouping', USAGE_GROUPINGS, usageView.grouping, TEXT.usage.groupings)}
      ${usageSegmentedHtml('measure', USAGE_MEASURES, usageView.measure, TEXT.usage.measures)}
    </div>`;
}

function usageTilesHtml(summary) {
  const { totals } = summary, labels = TEXT.usage.tiles;
  const partial = totals.unpriced > 0;
  const cost = totals.steps && (totals.usd > 0 || !partial) ? formatUsd(totals.usd) + (partial ? '*' : '') : '–';
  const perDay = summary.activeDays ? formatUsd(totals.usd / summary.activeDays) : '–';
  const busiest = summary.busiest ? formatUsageDay(summary.busiest.day, true) : '–';
  return `<div class="tiles">
      ${statTileHtml(labels.cost, cost, partial ? TEXT.usage.unpricedSteps(totals.unpriced) : TEXT.costNote)}
      ${statTileHtml(labels.perDay, perDay, TEXT.usage.activeDays(summary.activeDays, summary.days.length))}
      ${statTileHtml(labels.tokens, formatCompactNumber(totalTokens(totals)), TEXT.usage.tokensNote(formatCompactNumber(totals.output)))}
      ${statTileHtml(labels.modelSteps, formatCompactNumber(totals.steps))}
      ${statTileHtml(labels.prompts, formatCompactNumber(totals.prompts))}
      ${statTileHtml(labels.sessions, summary.sessionCount)}
      ${statTileHtml(labels.busiest, busiest, summary.busiest ? formatUsageValue(usageValue(summary.busiest.total)) : '')}
    </div>`;
}

// a round step for the y axis: 1, 2 or 5 × a power of ten, so that two gridlines cover the highest day
function niceCeiling(value) {
  if (!(value > 0)) return usageView.measure === 'cost' ? 1 : 1000;
  const power = 10 ** Math.floor(Math.log10(value));
  const step = [1, 2, 2.5, 5, 10].find(multiple => multiple * power >= value);
  return step * power;
}

function usageDayTooltip(summary, entry) {
  const lines = [formatUsageDay(entry.day, true)];
  if (!entry.total.steps) return lines.concat(TEXT.usage.noUsage).join('\n');
  lines.push(`${TEXT.usage.total}: ${formatUsageValue(usageValue(entry.total))}`);
  for (const series of summary.series) {
    const totals = entry.bySeries.get(series.key);
    if (totals && usageValue(totals) > 0) lines.push(`${series.label}: ${formatUsageValue(usageValue(totals))}`);
  }
  lines.push(`${countOf(entry.total.steps, 'modelStep')} · ${countOf(entry.total.prompts, 'prompt')} · ${TEXT.usage.sessionsCount(entry.total.sessions.size)}`);
  return lines.join('\n');
}

function usageChartSvg(summary, width) {
  const { height, left, top, bottom, gap, barMax, labelsMax } = USAGE_CHART;
  const plotBottom = height - bottom, plotHeight = plotBottom - top;
  const count = summary.days.length, columnWidth = (width - left) / count;
  const barWidth = Math.max(3, Math.min(barMax, columnWidth * 0.7));
  const highest = niceCeiling(Math.max(0, ...summary.perDay.map(entry => usageValue(entry.total))));
  const yOf = value => plotBottom - plotHeight * value / highest;

  let svg = '';
  for (const share of [0.5, 1]) {
    const y = yOf(highest * share).toFixed(1);
    svg += `<line class="grid" x1="${left}" x2="${width}" y1="${y}" y2="${y}"/><text class="ax" x="${left - 6}" y="${Number(y) + 4}" text-anchor="end">${escapeHtml(formatUsageValue(highest * share))}</text>`;
  }
  svg += `<line class="base" x1="${left}" x2="${width}" y1="${plotBottom}" y2="${plotBottom}"/>`;
  const labelEvery = Math.ceil(count / labelsMax);
  summary.perDay.forEach((entry, index) => {
    const columnLeft = left + index * columnWidth, x = columnLeft + (columnWidth - barWidth) / 2;
    let stackTop = plotBottom, segments = '';
    for (const series of summary.series) {
      const totals = entry.bySeries.get(series.key);
      const value = totals ? usageValue(totals) : 0;
      if (!(value > 0)) continue;
      const segmentHeight = plotHeight * value / highest;
      // a 2px gap of the card's own colour between segments; a segment too thin for it still shows as a hairline
      const drawn = Math.max(1, segmentHeight - (stackTop < plotBottom ? gap : 0));
      stackTop -= segmentHeight;
      segments += `<rect class="${usageSeriesClass(series.key)}" ${usageSeriesStyle(summary, series.key)} x="${x.toFixed(1)}" y="${stackTop.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${drawn.toFixed(1)}" rx="${Math.min(2, barWidth / 4)}"/>`;
    }
    const isToday = index === count - 1;
    svg += `<g class="ucol" ${tooltipAttribute(usageDayTooltip(summary, entry))}><rect class="hit" x="${columnLeft.toFixed(1)}" y="0" width="${columnWidth.toFixed(1)}" height="${plotBottom}"/>${segments}</g>`;
    if ((count - 1 - index) % labelEvery === 0) {
      svg += `<text class="ax${isToday ? ' today' : ''}" x="${(columnLeft + columnWidth / 2).toFixed(1)}" y="${height - 6}" text-anchor="middle">${escapeHtml(isToday ? TEXT.usage.today : formatUsageDay(entry.day))}</text>`;
    }
  });
  // the days that can miss sessions: shaded, left of the oldest loaded day
  if (summary.partialBefore) {
    const partialCount = summary.days.filter(day => day < summary.partialBefore).length;
    if (partialCount) svg = `<rect class="upartial" x="${left}" y="${top}" width="${(partialCount * columnWidth).toFixed(1)}" height="${plotHeight}"/>` + svg;
  }
  return chartSvg('usage', width, height, `${TEXT.usage.chartTitles[usageView.measure]} · ${TEXT.usage.by[usageView.grouping]}`, svg);
}

function usageSeriesLegendHtml(summary) {
  return `<div class="ulegend">${summary.series.map(series => `<span>${usageSwatchHtml(summary, series.key)}${escapeHtml(series.label)}</span>`).join('')}</div>`;
}

function usageChartCardHtml(summary, width) {
  const title = TEXT.usage.chartTitles[usageView.measure];
  if (!summary.totals.steps) return overviewCardHtml(title, '', `<div class="none">${escapeHtml(TEXT.usage.nothing)}</div>`, true);
  return overviewCardHtml(title, escapeHtml(TEXT.usage.chartNote), usageChartSvg(summary, width) + usageSeriesLegendHtml(summary), true);
}

// one list: a row per group, with its share of the period as a bar
function usageListHtml(summary, grouping) {
  const groups = summary.lists[grouping];
  const total = usageValue(summary.totals);
  const coloured = grouping === usageView.grouping;
  const rows = groups.map(group => {
    const value = usageValue(group.totals), share = total > 0 ? value / total : 0;
    // its colour in the chart; a group the chart leaves out (nothing in this measure, e.g. an unpriced model as cost)
    // gets an empty swatch, not the grey of "Other"
    const inChart = grouping === 'agent' || summary.slots.has(group.key) || value > 0;
    const swatch = !coloured ? '' : inChart ? usageSwatchHtml(summary, summary.slots.has(group.key) || grouping === 'agent' ? group.key : OTHER_GROUP) : '<i class="uswatch uswatch-none"></i>';
    const title = grouping === 'project' ? group.key || TEXT.noProject : group.label;
    const note = `${formatCompactNumber(totalTokens(group.totals))} ${TEXT.usage.tokensShort} · ${TEXT.usage.sessionsCount(group.totals.sessions.size)}`
      + (group.totals.unpriced ? ` · ${TEXT.usage.unpricedSteps(group.totals.unpriced)}` : '');
    return `<div class="urow" ${tooltipAttribute(`${title}\n${note}`)}>
        <span class="uname">${swatch}<span class="${grouping === 'agent' ? '' : 'mono'}">${escapeHtml(group.label)}</span></span>
        <span class="ushare"><i style="width:${(share * 100).toFixed(1)}%"></i></span>
        <span class="uval">${escapeHtml(formatUsageValue(value))}${group.totals.unpriced && usageView.measure === 'cost' ? '*' : ''}</span>
        <span class="upct">${Math.round(share * 100)}%</span>
      </div>`;
  }).join('');
  return overviewCardHtml(TEXT.usage.by[grouping], '', rows || `<div class="none">${escapeHtml(TEXT.usage.nothing)}</div>`);
}

function usageTopSessionsHtml(summary) {
  const rows = summary.topSessions.map(({ session, totals }) => `<button type="button" class="urow usess" data-usage-session="${escapeHtml(session.id)}" ${tooltipAttribute(`${sessionName(session)}\n${session.cwd || ''}\n${TEXT.usage.openSession}`)}>
      <span class="uname">${agentBadgeHtml(session.agent, 'agent-tag')}<span>${escapeHtml(shorten(sessionName(session), 90))}</span></span>
      <span class="muted mono uproj">${escapeHtml(baseName(projectKey(session.cwd)))}</span>
      <span class="uval">${escapeHtml(formatUsageValue(usageValue(totals)))}${totals.unpriced && usageView.measure === 'cost' ? '*' : ''}</span>
    </button>`).join('');
  return overviewCardHtml(TEXT.usage.topSessions[usageView.measure], escapeHtml(TEXT.usage.topSessionsNote), rows || `<div class="none">${escapeHtml(TEXT.usage.nothing)}</div>`, true);
}

function usagePartialHtml(summary) {
  if (!summary.partialBefore) return '';
  return `<div class="unotice">${escapeHtml(TEXT.usage.partial(formatUsageDay(summary.partialBefore)))}
      <button type="button" data-usage-load-older title="${escapeHtml(TEXT.loadOlderTitle)}">${escapeHtml(TEXT.loadOlderSessions(summary.partialBefore))}</button></div>`;
}

function usageViewHtml() {
  const head = `<div class="uhead"><h2>${escapeHtml(TEXT.views.usage)}</h2>${usageControlsHtml()}</div>
    <p class="lead">${escapeHtml(TEXT.usage.lead(browserTimeZone()))}${state.agent || state.searchText ? ` <span class="muted">· ${escapeHtml(TEXT.filtered)}</span>` : ''}</p>`;
  if (!usageView.answer) {
    const status = usageView.error ? TEXT.usage.cantLoad(usageView.error) : TEXT.usage.loading;
    return `<div class="usage">${head}<div class="none">${escapeHtml(status)}</div></div>`;
  }
  const summary = usageSummary();
  const width = Math.max(320, (viewBox().clientWidth || 800) - 66);
  return `<div class="usage">${head}${usageView.error ? `<div class="unotice">${escapeHtml(TEXT.usage.cantLoad(usageView.error))}</div>` : ''}
      ${usagePartialHtml(summary)}${usageTilesHtml(summary)}
      <div class="viz">${usageChartCardHtml(summary, width)}
        <div class="ulists">${usageListHtml(summary, 'agent')}${usageListHtml(summary, 'model')}${usageListHtml(summary, 'project')}</div>
        ${usageTopSessionsHtml(summary)}</div></div>`;
}
