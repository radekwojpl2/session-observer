'use strict';
// Session Observer dashboard — what a session does, as the optional model sums it up (session.modelSummary, made on the
// server by features/summaries when a turn ends): one line on its tile in Home's Running section, and a card on its
// Overview (the goal, what is done, what is open). A session with no summary shows neither, as before the model. The
// text comes from a model that read the session: it is shown as plain text, never as HTML.

// who made it, for which turn, and when: the grey note beside the summary
function summaryNote(session) {
  const summary = session.modelSummary, text = TEXT.summaries;
  const parts = [text.forTurn(summary.turn)];
  if (summary.model) parts.push(summary.model);
  if (summary.at) parts.push(formatAgo(summary.at));
  return parts.join(' · ');
}

// Home → Running: the line under the tile's name, or ''. An older one (the newest turn waits for its own) is dimmed.
function summaryLineHtml(session) {
  const summary = session?.modelSummary;
  if (!summary?.now) return '';
  const older = summary.turn < (session.turns || 0);
  return `<p class="sum-now${older ? ' older' : ''}" title="${escapeHtml(TEXT.summaries.madeBy(summaryNote(session)))}">`
    + `<span class="sum-mark" aria-hidden="true">✦</span>${escapeHtml(summary.now)}</p>`;
}

// Overview: a wide card with the summary, or ''
function summaryCardHtml(session) {
  const summary = session?.modelSummary;
  if (!summary?.now) return '';
  const text = TEXT.summaries;
  const row = (label, value) => (value ? `<dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd>` : '');
  const rows = row(text.now, summary.now) + row(text.goal, summary.goal) + row(text.done, summary.done) + row(text.open, summary.open || text.nothingOpen);
  const older = summary.turn < (session.turns || 0) ? ` · ${escapeHtml(text.newerTurn(session.turns))}` : '';
  return overviewCardHtml(`<span class="sum-mark" aria-hidden="true">✦</span>${escapeHtml(text.title)}`, escapeHtml(summaryNote(session)) + older,
    `<dl class="sum-card">${rows}</dl>`, true);
}
