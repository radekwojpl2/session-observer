'use strict';
// Session Observer dashboard — Compare, a step's details: a click on a step (a row of an open turn in Steps) shows what it was without leaving the comparison: its input, its output or error, how long it took, and
// the model response that made the call with its tokens and cost. It stays at the bottom of Compare until closed.
// Its events are the compared session's, with secrets already hidden (compare/model.js).

// the call's result (a denied call has only its denial), and the model response that made the call
/**
 * @param {DashboardEvent[]} events
 * @param {DashboardEvent} event
 */
function drillEventsOf(events, event) {
  const callId = event.data?.tool_use_id;
  const result = callId ? events.find(other => (other.event === 'PostToolUse' || FAILED_CALL_EVENTS.has(other.event)) && other.data?.tool_use_id === callId) : null;
  const step = callId ? events.find(other => other.event === 'ModelStep' && Array.isArray(other.data?.tool_ids) && other.data.tool_ids.includes(callId)) : null;
  return { result, step };
}

/** @param {DashboardEvent | null | undefined} step */
function drillTokensHtml(step) {
  if (!step) return '';
  const tokens = step.data?.tokens || {}, words = TEXT.compare;
  const parts = [
    words.tokensIn(formatCompactNumber((tokens.input || 0) + (tokens.cache_read || 0) + (tokens.cache_write || 0))),
    words.tokensOut(formatCompactNumber(tokens.output || 0)),
    Number.isFinite(step.cost_usd) ? formatUsd(/** @type {number} */ (step.cost_usd)) : '',
    step.data?.model || '',
  ].filter(Boolean);
  return `<div class="cmp-drill-meta" title="${escapeHtml(words.madeByTitle)}">${escapeHtml(words.madeBy)} ${escapeHtml(parts.join(' · '))}</div>`;
}

/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
function compareDrillHtml(sessions, measures) {
  if (!compareDrill) return '';
  const index = sessions.findIndex(session => session.id === compareDrill?.sessionId);
  const events = compareData.get(compareDrill.sessionId)?.events;
  const event = index >= 0 && events?.find(one => one.seq === compareDrill?.seq);
  if (!events || !event) return '';
  const words = TEXT.compare, data = event.data || {};
  const { result, step } = drillEventsOf(events, event);
  const failed = !!result && FAILED_CALL_EVENTS.has(result.event), isDenied = result?.event === 'PermissionDenied';
  const isSubagent = event.event === 'SubagentStart';
  const what = isSubagent ? TEXT.groups.agents + (data.agent_type ? ': ' + data.agent_type : '') : toolDisplayName(data.tool_name);
  const took = result?.duration_ms != null ? formatDuration(result.duration_ms) : '';
  const turn = compareData.get(compareDrill.sessionId)?.measure?.turns.find(one => one.stops.some(stop => stop.seq === event.seq));
  const route = turn ? `<button type="button" class="cmp-mini" data-compare-turn="${escapeHtml(turn.key)}" data-compare-turn-session="${escapeHtml(compareDrill.sessionId)}" data-focus-key="route-details">${escapeHtml(words.openOnRoute)}</button>` : '';
  const head = `<div class="cmp-drill-head">${compareLetterHtml(index)}<b>${escapeHtml(what)}</b>`
    + `${data.agent_id != null && !isSubagent ? `<span class="muted">${escapeHtml(words.inSubagent)}</span>` : ''}`
    + `${failed ? `<span class="err">✕ ${escapeHtml(isDenied ? TEXT.permissionDenied : words.failedStep)}</span>` : ''}<span class="muted">${escapeHtml([took, formatTime(event.ts)].filter(Boolean).join(' · '))}</span>`
    + `<span class="grow"></span>${compareTab === 'steps' ? compareNextFailureHtml(sessions, measures, 'details') : ''}${route}<button type="button" class="cmp-x" data-compare-drill-close title="${escapeHtml(words.closeStep)}" aria-label="${escapeHtml(words.closeStep)}">×</button></div>`;
  const input = isSubagent ? fieldTableHtml(data, new Set(['agent_transcript_path'])) : toolInputHtml(data.tool_name, data.tool_input);
  const output = isSubagent ? '' : isDenied ? outputBlockHtml(result?.data?.reason || TEXT.permissionDenied, 'err') : result ? toolOutputHtml(data.tool_name, result) : `<div class="muted">${escapeHtml(words.noResultYet)}</div>`;
  const inputSection = cardSectionHtml(escapeHtml(words.stepInput), input), outputSection = cardSectionHtml(escapeHtml(failed ? words.stepError : words.stepOutput), output);
  const body = failed ? outputSection + inputSection : inputSection + outputSection; // the error first: a long input would push it out of sight
  return `<div class="cmp-drill cmp-${index}" role="region" aria-label="${escapeHtml(what)}">${head}${drillTokensHtml(step)}<div class="cmp-drill-body">${body}</div></div>`;
}
