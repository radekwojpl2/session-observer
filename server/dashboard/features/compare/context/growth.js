'use strict';
// Session Observer dashboard — Compare, how each session's context grew: a small chart in its column, a point for each
// model step of the main agent. The charts share one scale of tokens, not of time: the steps of two sessions are not the
// same work. The largest jump opens in Steps the call that came before it, or its
// turn when a prompt made it.
const CONTEXT_JUMP_LEAST = 2000; // tokens; a smaller one says nothing
const GROWTH_TURN_MARKS_MANY = 40; // more are fainter, so they do not hide the line

// the point its context grew the most at, from the step before; null when none is worth a word
/** @param {ContextGrowthPoint[]} points */
function largestContextJump(points) {
  /** @type {{ at: number, size: number } | null} */
  let largest = null;
  for (let at = 1; at < points.length; at++) {
    const size = points[at].tokens - points[at - 1].tokens;
    if (!points[at].compactions.length && size >= CONTEXT_JUMP_LEAST && size > (largest?.size ?? 0)) largest = { at, size };
  }
  return largest;
}

/**
 * @param {DashboardSession} session
 * @param {ContextGrowth} growth
 * @param {number} most
 */
function contextGrowthHtml(session, { points, compactionsAfter }, most) {
  const words = TEXT.compare, jump = largestContextJump(points);
  // (a compaction after the last step has a place of its own, where the next step would be)
  const lastAt = points.length - (compactionsAfter.length ? 0 : 1);
  /** @param {number} at */
  const xOf = at => (100 * at / lastAt).toFixed(2);
  /** @param {number} tokens */
  const yOf = tokens => (100 * (1 - tokens / most)).toFixed(2);
  const line = points.map((point, at) => `${xOf(at)} ${yOf(point.tokens)}`).join('L');
  const starts = points.flatMap((point, at) => (at && point.turnIndex !== points[at - 1].turnIndex ? [at] : []));
  const turnClass = starts.length > GROWTH_TURN_MARKS_MANY ? 'turn many' : 'turn';
  const turnMarks = starts.map(at => `<line class="${turnClass}" x1="${xOf(at)}" x2="${xOf(at)}" y1="0" y2="100"/>`).join('');
  // several between two steps stand side by side, the last one at the step after them
  const compactionMarks = [...points.map(point => point.compactions), compactionsAfter].flatMap((list, at) => list.map((compaction, index) =>
    `<span class="cmp-grow-mark" style="left:${xOf(Math.max(0, at - 1 + (index + 1) / list.length))}%" title="${escapeHtml([compactionTitle(compaction), compactionNumbersText(compaction)].filter(Boolean).join(' · '))}">▼</span>`)).join('');
  const jumpMark = jump ? `<span class="cmp-grow-jump" style="left:${xOf(jump.at)}%;top:${yOf(points[jump.at].tokens)}%"></span>` : '';
  const label = words.growthAria(countOf(points.length, 'modelStep'), formatTokenCount(points[0].tokens), formatTokenCount(points[points.length - 1].tokens), formatTokenCount(Math.max(...points.map(point => point.tokens))));
  const notes = [compactionMarks ? `<span>▼ ${escapeHtml(TEXT.compacted)}</span>` : '', jump ? contextJumpHtml(session, points[jump.at], jump.size) : ''].filter(Boolean).join(' ');
  return `<div class="cmp-grow"><svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(label)}">${turnMarks}<path class="area" d="M0 100L${line}L${xOf(points.length - 1)} 100Z"/><path class="ln" d="M${line}"/></svg>${compactionMarks}${jumpMark}</div>`
    + (notes ? `<div class="cmp-grow-notes muted">${notes}</div>` : '');
}

/**
 * @param {DashboardSession} session
 * @param {ContextGrowthPoint} point
 * @param {number} size
 */
function contextJumpHtml(session, { callSeq, turnIndex }, size) {
  const words = TEXT.compare, amount = '+' + formatTokenCount(size);
  if (turnIndex < 0) return `<span>○ ${escapeHtml(words.largestJump(amount))}</span>`; // before the first prompt: Steps does not have it
  return `<button type="button" class="cmp-link" data-compare-step="${callSeq ?? ''}" data-compare-step-session="${escapeHtml(session.id)}" data-compare-step-turn="${turnIndex}" data-focus-key="jump:${escapeHtml(session.id)}" title="${escapeHtml(words.openStep)}">○ ${escapeHtml(words.largestJump(amount))}, ${escapeHtml(words.turnN(turnIndex + 1))}</button>`;
}

// the row, or none when no session has two steps to draw a line between
/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 * @returns {CompareRow[]}
 */
function compareGrowthRows(sessions, measures) {
  const words = TEXT.compare, all = measures.map(measure => measure?.contextGrowth ?? { points: [], compactionsAfter: [] });
  if (!all.some(({ points }) => points.length > 1)) return [];
  const most = Math.max(...all.flatMap(({ points }) => points.map(point => point.tokens)));
  const values = all.map((growth, index) => (growth.points.length > 1 ? contextGrowthHtml(sessions[index], growth, most)
    : `<span class="muted">${escapeHtml(measures[index] ? TEXT.notEnoughSteps : '…')}</span>`));
  return [{ key: 'context-growth', group: 'context', labelHtml: escapeHtml(words.contextGrowth), title: words.contextGrowthTitle, values, isSame: false }];
}
