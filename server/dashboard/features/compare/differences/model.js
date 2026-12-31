'use strict';
// Session Observer dashboard — Compare, the largest differences from A, over all the rows of Summary: a line each, made
// from the numbers, without a model. Each number has the smallest change worth a line (least), in its own unit. That
// also makes the numbers comparable: a change counts by how many times the value grew or shrank, and from almost
// nothing (0 → 1 failed call) it counts little.
const DIFFERENCES_MAX = 5;
const LEAST_GROWTH = Math.log(1.25); // a quarter more, or as much less

// Not here: how long you were away (waitTime, span), and what another number already says (commands: tool calls; problems:
// failed calls; context: the tokens in it; compactingTime, contextFreed: compactions; cacheRead, cacheWrite: input)
/** @type {Record<string, number>} */
const METRIC_LEAST = {
  activeTime: 60000, cost: 0.1, interventions: 2, toolTime: 60000, turns: 3, modelSteps: 10, toolCalls: 10, subagents: 2, failedCalls: 3, retries: 3,
  compactions: 1, readAgain: 3, inputTokens: 100000, outputTokens: 10000, filesEdited: 3, linesAdded: 50, linesRemoved: 50, filesRead: 10,
};
/** @type {Record<string, number>} */
const LEFT_LEAST = { programs: 1, scratchpad: 10 * 1024 * 1024, worktrees: 1, untracked: 1 };
const CONTEXT_LEAST = { total: 10000, part: 2000 };

/** @returns {{ metric: CompareNumber, least: number, label: string }[]} */
function differenceNumbers() {
  /** @type {Record<string, string>} */
  const metrics = TEXT.compare.metrics, /** @type {Record<string, string>} */ parts = TEXT.usageCategories;
  const left = compareLeftLabels();
  return [
    ...COMPARE_METRICS.flatMap(metric => (!metric.text && METRIC_LEAST[metric.id] ? [{ metric, least: METRIC_LEAST[metric.id], label: metrics[metric.id] }] : [])),
    { metric: CONTEXT_TOKENS_METRIC, least: CONTEXT_LEAST.total, label: TEXT.compare.contextTokens },
    // (Messages is the rest of the total: that line says it)
    ...COMPARE_CONTEXT_PARTS.filter(part => part !== 'msgs').map(part => ({ metric: contextPartMetric(part), least: CONTEXT_LEAST.part, label: `${TEXT.compare.numberGroups.context}: ${parts[part]}` })),
    ...Object.values(COMPARE_LEFT_METRICS).map(metric => ({ metric, least: LEFT_LEAST[metric.id], label: left[metric.id] })),
  ];
}

// how much a value grew or shrank; 0 when that is not worth a line
/**
 * @param {number} value
 * @param {number} baseline
 * @param {number} least
 */
function growthOf(value, baseline, least) {
  const growth = Math.abs(Math.log((value + least) / (baseline + least)));
  return Math.abs(value - baseline) >= least && growth >= LEAST_GROWTH ? growth : 0;
}

// The lines, the largest first. How a run ended is not a number: one that ended in another way than A comes before them
/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 * @returns {CompareDifference[]}
 */
function compareDifferences(sessions, measures) {
  const isScored = isCompareScored(sessions, measures);
  const numbers = differenceNumbers().flatMap(({ metric, least, label }) => {
    const cells = compareCells(metric, sessions, measures, isScored);
    return cells.flatMap((cell, index) => {
      if (cell.diff === null) return []; // A itself, n/a, or only a part of it known
      const value = Number(cell.value), size = growthOf(value, value - cell.diff, least);
      return size ? [{ index, row: compareRowKey(metric), label, size, value: metric.format(value), change: { cell, metric } }] : [];
    });
  });
  return [...outcomeDifferences(sessions, measures), ...numbers.sort((a, b) => b.size - a.size)].slice(0, DIFFERENCES_MAX);
}

/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 * @returns {CompareDifference[]}
 */
function outcomeDifferences(sessions, measures) {
  /** @type {Record<string, string>} */
  const words = TEXT.compare.outcomes, [baseline, ...others] = sessions.map((session, index) => compareOutcome(session, measures[index]));
  return others.flatMap((outcome, at) => (!baseline || !outcome || outcome === baseline ? []
    : [{ index: at + 1, row: 'main-outcome', label: TEXT.compare.metrics.outcome, size: Infinity, value: words[outcome], change: { from: words[baseline] } }]));
}

// something it is made from is still read for the first time: the lines wait, so they come all at once
/** @param {DashboardSession[]} sessions */
const areDifferencesLoading = sessions => sessions.some(session =>
  [compareSourceOf('context', session), compareSourceOf('left', session), compareSourceOf('programs', session)].some(source => source.loading && source.data === null));
