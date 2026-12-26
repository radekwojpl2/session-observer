'use strict';
// Session Observer dashboard — what a session does, as the optional model sums it up (session.modelSummary, made on the
// server by features/summaries): while a turn runs, its progress (what the agent does now, the turn's task and steps);
// once it ends, the result (finished or stopped, a line and a paragraph); and a name for each turn that ended. Home's
// Running tiles show one line, or a card (features/mission-control/summary-card.js), the Overview a card, and the Overview and the Route name the turns. A session with no
// summary shows none of it, as before the model. The text comes from a model that read the session: it is shown as
// plain text, never as HTML.

// the progress of the turn that runs now, or null
/** @param {DashboardSession | undefined} session */
function currentProgress(session) {
  const progress = session?.modelSummary?.progress;
  return session?.busy && progress?.headline && progress.turn === session.turns ? progress : null;
}

// the newest result, or null
/** @param {DashboardSession | undefined} session */
const latestResult = session => (session?.modelSummary?.result?.line ? session.modelSummary.result : null);

// who made a part, for which turn, and when: the grey note beside it
/**
 * @param {DashboardSession} session
 * @param {TurnResult | TurnProgress} part
 */
function summaryNote(session, part) {
  const parts = [TEXT.summaries.forTurn(part.turn)];
  if (session.modelSummary?.model) parts.push(session.modelSummary.model);
  if (part.at) parts.push(formatAgo(part.at));
  return parts.join(' · ');
}

// "Finished" or "Stopped", and the result's line
/** @param {TurnResult} result */
const resultLabel = result => (result.outcome === 'stopped' ? TEXT.summaries.stopped : TEXT.summaries.finished);
/** @param {TurnResult} result */
const resultLineHtml = result => `<b class="sum-label${result.outcome === 'stopped' ? ' stopped' : ''}">${escapeHtml(resultLabel(result))}:</b> ${escapeHtml(result.line)}`;

// Home → Running: the line under the tile's name, or ''. While a turn runs: what the agent does now; else what the
// session got done. A result of an older turn (the newest waits for its own) is dimmed.
/** @param {DashboardSession} session */
function summaryLineHtml(session) {
  const progress = currentProgress(session), result = latestResult(session);
  if (progress) {
    return `<p class="sum-now live" title="${escapeHtml(TEXT.summaries.madeBy(summaryNote(session, progress)))}">`
      + `<span class="sum-mark" aria-hidden="true">✦</span>${escapeHtml(progress.headline)}</p>`;
  }
  if (!result) return '';
  const older = result.turn < (session.turns || 0);
  return `<p class="sum-now${older ? ' older' : ''}" title="${escapeHtml(TEXT.summaries.madeBy(summaryNote(session, result)))}">`
    + `<span class="sum-mark" aria-hidden="true">✦</span>${resultLineHtml(result)}</p>`;
}

// the steps of the turn that runs: ✓ the finished ones, → the one under way (· in a session that went quiet: live false)
/**
 * @param {TurnProgress} progress
 * @param {boolean} live
 */
function progressStepsHtml(progress, live) {
  if (!progress.steps?.length) return '';
  return `<ol class="sum-steps">${progress.steps.map((step, index) => `<li class="${!step.now ? 'done' : live ? 'now' : 'quiet'}" data-item="${index}"><span aria-hidden="true">${!step.now ? '✓' : live ? '→' : '·'}</span>${escapeHtml(step.text)}</li>`).join('')}</ol>`;
}

// the progress of the turn that runs: what the agent does now, what it was asked and its steps
/**
 * @param {TurnProgress} progress
 * @param {boolean} [live]
 */
const progressHtml = (progress, live = true) => `<p class="sum-head${live ? ' live' : ''}">${escapeHtml(progress.headline)}</p>`
  + (progress.task ? `<p class="sum-task"><span>${escapeHtml(TEXT.summaries.asked)}:</span> ${escapeHtml(progress.task)}</p>` : '')
  + progressStepsHtml(progress, live);

// what the session got done: the result's line and its paragraph
/** @param {TurnResult} result */
const resultHtml = result => `<p class="sum-head">${resultLineHtml(result)}</p>` + (result.about ? `<p class="sum-about">${escapeHtml(result.about)}</p>` : '');

// Overview: a wide card with the summary, or ''. While a turn runs: its progress, then what the session got done
// before it; else the result.
/** @param {DashboardSession} session */
function summaryCardHtml(session) {
  const progress = currentProgress(session), result = latestResult(session);
  if (!progress && !result) return '';
  const text = TEXT.summaries;
  let body = '', note;
  if (progress) {
    body += progressHtml(progress);
    note = summaryNote(session, progress);
  }
  if (result) {
    const before = progress ? `<p class="sum-before">${escapeHtml(text.before)}</p>` : '';
    body += before + resultHtml(result);
    if (!progress) {
      note = summaryNote(session, result) + (result.turn < (session.turns || 0) ? ` · ${text.newerTurn(session.turns)}` : '');
    }
  }
  return overviewCardHtml(`<span class="sum-mark" aria-hidden="true">✦</span>${escapeHtml(text.title)}`, escapeHtml(note),
    `<div class="sum-card${progress ? ' running' : ''}">${body}</div>`, true);
}

// the name the model gave a turn that ended (features/events/model/turns.js), or '': found by its prompt's time
/** @param {DashboardTurn} turn */
function turnNameOf(turn) {
  const names = state.sessions.get(turn?.sessionId)?.modelSummary?.turns;
  if (!names?.length || turn.prompt == null) return '';
  const promptEvent = turn.events.find(event => event.event === 'UserPromptSubmit');
  return (promptEvent && names.find(known => known.promptAt === promptEvent.ts)?.name) || '';
}
