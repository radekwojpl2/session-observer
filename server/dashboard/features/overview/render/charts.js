'use strict';
// Session Observer dashboard — Overview charts: turn durations, context window use, and activity by tool group.
const CHART_TURNS_MAX = 150;
const CHART_LABELS_MAX = 12; // up to this many turns each say how long they ran, over their bar
/** @type {{ points: ContextPoint[], window: number, width: number, height: number } | null} */
let contextChartGeometry = null; // the context chart's points and scale, for the crosshair (overview/controls.js)

/**
 * @param {string} key
 * @param {number} width
 * @param {number} height
 * @param {string} label
 * @param {string} body
 * @param {string} [extraClass]
 */
const chartSvg = (key, width, height, label, body, extraClass = '') =>
  `<svg class="vchart${extraClass}" data-k="${key}" data-w="${width}" viewBox="0 0 ${width} ${height}" height="${height}" role="img" aria-label="${escapeHtml(label)}">${body}</svg>`;

// ---- turns: one column per turn, height = how long it ran; click opens the turn
/**
 * @param {DashboardTurn[]} matchingTurns
 * @param {number} width
 * @param {string} filterNote
 */
function turnChartHtml(matchingTurns, width, filterNote) {
  const turns = matchingTurns.slice(-CHART_TURNS_MAX), count = turns.length;
  const labelled = count <= CHART_LABELS_MAX, plotHeight = 120, left = 46, bottom = 18, top = labelled ? 20 : 12;
  if (!count) return overviewCardHtml(TEXT.turns, filterNote, `<div class="none">${escapeHtml(TEXT.noTurnsMatch)}</div>`, true);
  const now = Date.now();
  /** @param {DashboardTurn} turn */
  const durationOf = turn => (isTurnRunning(turn) ? now : Date.parse(turn.end)) - Date.parse(turn.start);
  const longest = Math.max(1000, ...turns.map(durationOf));
  const columnWidth = (width - left) / count, barWidth = Math.max(1, Math.min(labelled ? 56 : 28, columnWidth - 2));
  /** @param {number} duration */
  const yOf = duration => top + (plotHeight - top) * (1 - duration / longest);

  let svg = '';
  for (const share of [0.5, 1]) {
    const y = yOf(longest * share);
    svg += `<line class="grid" x1="${left}" x2="${width}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}"/><text class="ax" x="${left - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end">${escapeHtml(formatDuration(longest * share))}</text>`;
  }
  svg += `<line class="base" x1="${left}" x2="${width}" y1="${plotHeight}" y2="${plotHeight}"/>`;
  turns.forEach((turn, index) => {
    const duration = durationOf(turn), x = left + index * columnWidth + (columnWidth - barWidth) / 2;
    const barTop = Math.min(plotHeight - 3, yOf(duration)), running = isTurnRunning(turn), selected = state.selectedTurnKey === turn.key;
    const name = turnNameOf(turn);
    const tooltip = `${name ? `✦ ${name}\n` : ''}${shorten(stripTags(turn.prompt) || (isBetweenTurns(turn) ? `(${TEXT.betweenTurns})` : TEXT.sessionStartParen), TITLE_PREVIEW_MAX)}\n${formatTime(turn.start)} · ${formatDuration(duration)}${running ? ' · ' + TEXT.running : ''}\n`
      + `${countOf(turn.stepCount, 'modelStep')} · ${countOf(turn.toolCount, 'toolCall')}${turn.problemCount ? ` · ✕ ${countOf(turn.problemCount, 'problem')}` : ''}`;
    svg += `<g class="col ${selected ? 'sel' : ''}" data-key="${escapeHtml(turn.key)}" ${tooltipAttribute(tooltip)}><rect class="hit" x="${(left + index * columnWidth).toFixed(1)}" y="0" width="${columnWidth.toFixed(1)}" height="${plotHeight}"/>
      <rect class="bar ${running ? 'run' : ''} ${selected ? 'sel' : ''}" x="${x.toFixed(1)}" y="${barTop.toFixed(1)}" width="${barWidth.toFixed(1)}" height="${(plotHeight - barTop).toFixed(1)}" rx="${Math.min(3, barWidth / 2)}"/>
      ${turn.problemCount || labelled ? `<text class="${labelled ? 'took' : 'x'}" x="${(x + barWidth / 2).toFixed(1)}" y="${(barTop - (labelled ? 6 : 3)).toFixed(1)}">${labelled ? escapeHtml(formatDuration(duration)) : ''}${turn.problemCount ? `<tspan class="x">${labelled ? ' ' : ''}✕</tspan>` : ''}</text>` : ''}</g>`;
  });
  svg += `<text class="ax" x="${left}" y="${plotHeight + 14}">${escapeHtml(formatTime(turns[0].start))}</text><text class="ax" x="${width}" y="${plotHeight + 14}" text-anchor="end">${escapeHtml(formatTime(turns[count - 1].start))}</text>`;
  const note = `${matchingTurns.length}${count < matchingTurns.length ? ' ' + escapeHtml(TEXT.lastNShown(count)) : ''}${filterNote} · ${escapeHtml(TEXT.turnChartHint)}`;
  return overviewCardHtml(TEXT.turns, note, chartSvg('turns', width, plotHeight + bottom, TEXT.turnChartAria, svg), true);
}

// ---- context window use over the session (the main agent's model steps); compactions show as drops
// (x and y are where the chart puts them)
/** @type {(session: DashboardSession) => ContextPoint[]} */
function contextPoints(session) {
  return state.events
    .filter(event => event.event === 'ModelStep' && event.session_id === session.id && !event.data?.subagent && event.data?.tokens?.context)
    .map(event => ({ time: eventTime(event), tokens: /** @type {number} */ (event.data.tokens?.context), seq: event.seq, x: 0, y: 0 }));
}

/**
 * @param {DashboardSession} session
 * @param {number} width
 */
function contextChartHtml(session, width) {
  const points = contextPoints(session);
  if (points.length < 2) {
    contextChartGeometry = null;
    return overviewCardHtml(TEXT.groups.context, '', `<div class="none">${escapeHtml(TEXT.notEnoughSteps)}</div>`);
  }
  const window = session.context?.window || (Math.max(...points.map(point => point.tokens)) > DEFAULT_CONTEXT_WINDOW ? ONE_MILLION_WINDOW : DEFAULT_CONTEXT_WINDOW);
  const plotHeight = 120, left = 40, bottom = 18, top = 8;
  const firstTime = points[0].time, lastTime = Math.max(firstTime + 1, points[points.length - 1].time);
  const highest = Math.max(window, ...points.map(point => point.tokens));
  /** @param {number} time */
  const xOf = time => left + (width - left) * (time - firstTime) / (lastTime - firstTime);
  /** @param {number} tokens */
  const yOf = tokens => top + (plotHeight - top) * (1 - tokens / highest);
  for (const point of points) { point.x = xOf(point.time); point.y = yOf(point.tokens); }
  contextChartGeometry = { points, window, width, height: plotHeight };

  let svg = `<line class="grid" x1="${left}" x2="${width}" y1="${yOf(window / 2)}" y2="${yOf(window / 2)}"/><text class="ax" x="${left - 6}" y="${yOf(window / 2) + 4}" text-anchor="end">${formatCompactNumber(window / 2)}</text>
    <line class="warn" x1="${left}" x2="${width}" y1="${yOf(window * 0.8)}" y2="${yOf(window * 0.8)}"/>
    <line class="win" x1="${left}" x2="${width}" y1="${yOf(window)}" y2="${yOf(window)}"/><text class="ax" x="${left - 6}" y="${yOf(window) + 4}" text-anchor="end">${formatCompactNumber(window)}</text>
    <line class="base" x1="${left}" x2="${width}" y1="${plotHeight}" y2="${plotHeight}"/>`;
  svg += `<path class="ln" d="M${points.map(point => `${point.x.toFixed(1)} ${point.y.toFixed(1)}`).join('L')}"/>`;
  const last = points[points.length - 1];
  svg += `<circle class="dot" cx="${last.x.toFixed(1)}" cy="${last.y.toFixed(1)}" r="4"/>`;
  svg += `<g class="xhair" style="display:none"><line class="xh" y1="${top}" y2="${plotHeight}"/><circle class="dot" r="4.5"/></g>`;
  svg += `<text class="ax" x="${left}" y="${plotHeight + 14}">${escapeHtml(formatTime(firstTime))}</text><text class="ax" x="${width}" y="${plotHeight + 14}" text-anchor="end">${escapeHtml(formatTime(lastTime))}</text>`;
  svg += `<rect class="ov" x="${left}" y="0" width="${width - left}" height="${plotHeight}"/>`;
  const percent = Math.round(100 * last.tokens / window);
  const note = escapeHtml(`${TEXT.nowLc} ${TEXT.ofPct(formatCompactNumber(last.tokens), formatCompactNumber(window), percent)} · ${TEXT.ctxChartKey}`);
  return overviewCardHtml(TEXT.groups.context, note, chartSvg('ctx', width, plotHeight + bottom, TEXT.ctxChartAria, svg, ' vctx'));
}

// ---- activity by tool group
const SPARK_BINS = 30;
const SPARK_SPAN_MS = 15 * 60000;
// the events a group's sparkline counts
const COUNTED_IN_SPARKLINE = new Set(['PreToolUse', 'ModelStep', 'UserPromptSubmit', 'SubagentStart', 'PermissionRequest', 'InstructionsLoaded', 'PreCompact', 'TaskCreated']);

// in viewBox units: one unit per bin with the bar centred in it; a bin with any events is at least minBarHeight high
const SPARK = { height: 12, barInset: 0.15, barWidth: 0.7, minBarHeight: 1 };

/**
 * @param {number[]} bins
 * @param {number} highest
 */
function sparklineSvg(bins, highest) {
  const count = bins.length;
  let bars = '';
  bins.forEach((value, index) => {
    if (!value) return;
    const height = SPARK.minBarHeight + (SPARK.height - SPARK.minBarHeight) * Math.sqrt(value / highest);
    bars += `<rect x="${index + SPARK.barInset}" y="${(SPARK.height - height).toFixed(2)}" width="${SPARK.barWidth}" height="${height.toFixed(2)}"/>`;
  });
  return `<svg class="spark" viewBox="0 0 ${count} ${SPARK.height}" preserveAspectRatio="none"><line x1="0" y1="${SPARK.height}" x2="${count}" y2="${SPARK.height}"/>${bars}</svg>`;
}

// per group: sparkline bins of the last 15 minutes, problem counts and the latest event
/** @type {(now: number) => GroupStatistics} */
function groupStatistics(now) {
  const /** @type {GroupStatistics['binsByGroup']} */ binsByGroup = {}, /** @type {GroupStatistics['problemsByGroup']} */ problemsByGroup = {};
  const /** @type {GroupStatistics['latestByGroup']} */ latestByGroup = {};
  const spanStart = now - SPARK_SPAN_MS;
  for (let index = 0; index < state.events.length; index++) {
    const event = state.events[index], group = toolGroupOfEvent(event);
    if (!group) continue;
    if (isProblemEvent(event)) problemsByGroup[group] = (problemsByGroup[group] || 0) + 1;
    latestByGroup[group] = event;
    const time = eventTime(event);
    if (COUNTED_IN_SPARKLINE.has(event.event) && time >= spanStart) {
      const bin = Math.min(SPARK_BINS - 1, Math.floor((time - spanStart) / SPARK_SPAN_MS * SPARK_BINS));
      (binsByGroup[group] ||= new Array(SPARK_BINS).fill(0))[bin]++;
    }
  }
  return { binsByGroup, problemsByGroup, latestByGroup, highestBin: Math.max(1, ...Object.values(binsByGroup).flat()) };
}

// per group: how many tool calls (or subagents) are running, and since when
function runningByGroup() {
  /** @type {Record<string, { count: number, start: number }>} */
  const running = {};
  for (const tool of activity.runningTools.values()) {
    const entry = (running[tool.group] ||= { count: 0, start: tool.start });
    entry.count++;
    entry.start = Math.min(entry.start, tool.start);
  }
  const subagents = activity.runningSubagents;
  if (subagents.size && !running.agents) running.agents = { count: subagents.size, start: Math.min(...[...subagents.values()].map(subagent => subagent.start)) };
  return running;
}

/**
 * @param {ToolGroup} group
 * @param {GroupStatistics} statistics
 * @param {{ count: number, start: number } | undefined} running
 * @param {number} now
 */
function toolGroupCardHtml(group, statistics, running, now) {
  const count = activity.countsByGroup[group.id] || 0, problems = statistics.problemsByGroup[group.id] || 0, latest = statistics.latestByGroup[group.id];
  const latestText = latest ? escapeHtml(shorten(describeEvent(latest)[1] || describeEvent(latest)[0], 80)) : '';
  const footer = running
    ? `● ${running.count > 1 ? '×' + running.count + ' ' : ''}${formatDuration(now - running.start)} · ${latestText}`
    : latest ? `${escapeHtml(TEXT.ago(formatAge(now - eventTime(latest))))} · ${latestText}` : '';
  const classes = ['used', running && 'hot', state.group === group.id && 'sel', state.group && state.group !== group.id && 'dim'].filter(Boolean).join(' ');
  const tooltip = `${group.label}: ${count}${problems ? ` · ✕ ${countOf(problems, 'problem')}` : ''}\n${latest ? TEXT.lastX(shorten(describeEvent(latest).join(' '), 200)) : ''}\n${TEXT.barsHint(group.label)}`;
  return `<button type="button" class="bcard ${classes}" data-st="${group.id}" aria-pressed="${state.group === group.id}" style="--c:var(--s-${group.id});--d:${ANIMATION_PHASE}" ${tooltipAttribute(tooltip)}>
      <span class="bh2">${iconSvg(group.id)}<span class="nm">${group.label}</span></span><span class="n">${count}</span><span class="x">${problems ? `✕ ${problems}` : ''}</span>
      ${sparklineSvg(statistics.binsByGroup[group.id] || new Array(SPARK_BINS).fill(0), statistics.highestBin)}<span class="ft ${running ? 'run' : ''}">${footer}</span></button>`;
}

// Tool-group cards: count, problems, last-15-min sparkline, what is running right now or what ran last; click a
// card to filter everything to that group.
function toolGroupCardsHtml() {
  const now = Date.now();
  const statistics = groupStatistics(now);
  const running = runningByGroup();
  const usedGroups = TOOL_GROUPS.filter(group => activity.countsByGroup[group.id] || running[group.id])
    .sort((a, b) => (activity.countsByGroup[b.id] || 0) - (activity.countsByGroup[a.id] || 0));
  if (!usedGroups.length) return overviewCardHtml(TEXT.activityByGroup, '', `<div class="none">${TEXT.noActivity}</div>`, true);
  const cards = usedGroups.map(group => toolGroupCardHtml(group, statistics, running[group.id], now)).join('');
  const idle = TOOL_GROUPS.length - usedGroups.length;
  return overviewCardHtml(TEXT.activityByGroup, escapeHtml(TEXT.groupSub(usedGroups.length, idle)), '<div class="sgrid">' + cards + '</div>', true);
}
