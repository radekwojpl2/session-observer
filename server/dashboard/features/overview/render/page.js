'use strict';
// Session Observer dashboard — Overview: stat tiles, then charts and lists for the session (or all activity), and a
// session's Git, Processes and Left behind cards.
// Charts are drawn in px: measured card widths by chart, so the next draw matches its card.
/** @type {Record<string, number>} */
let measuredChartWidths = {};

/**
 * @param {string} label
 * @param {string | number} value
 * @param {string | null | undefined} [note]
 * @param {boolean | undefined} [isBad]
 */
const statTileHtml = (label, value, note, isBad) =>
  `<div class="tile ${isBad ? 'bad' : ''}"><div class="l">${label}</div><div class="v">${escapeHtml(value)}</div>${note ? `<div class="s">${escapeHtml(note)}</div>` : ''}</div>`;
// a card of the Overview, a white tile: a title, a note beside it, and its body
/**
 * @param {string} title
 * @param {string | null | undefined} note
 * @param {string} body
 * @param {boolean | undefined} [isWide]
 */
const overviewCardHtml = (title, note, body, isWide) =>
  `<div class="vcard ${isWide ? 'wide' : ''}"><div class="vh">${title}<span>${note || ''}</span></div>${body}</div>`;
// cards side by side; one that has nothing to show leaves its room to the other
/** @param {...string} cards */
const cardPairHtml = (...cards) => (cards.some(Boolean) ? `<div class="vpair">${cards.join('')}</div>` : '');
// the counts under the numbers, on one line: "3 turns · 41 tool calls (1m 58s in tools) · …"
/** @param {string[]} facts */
const headFactsHtml = facts => `<div class="ofacts">${facts.filter(Boolean).map(fact => `<span>${escapeHtml(fact)}</span>`).join('')}</div>`;
// text for the floating tooltip (overview/controls.js shows it)
/** @param {string} text */
const tooltipAttribute = text => `data-tip="${escapeHtml(text)}"`;

/**
 * @param {DashboardSession | null} session
 * @param {string} filterNote
 */
function overviewChartsHtml(session, filterNote) {
  const width = measuredChartWidths.turns || Math.max(300, (elementById('mid').clientWidth || 700) - 30);
  const turns = allTurns.filter(turnMatchesFilters), events = state.events.filter(eventMatchesFilters);
  return '<div class="viz">'
    + (session ? summaryCardHtml(session) : '') // what it does, from the optional model (features/summaries)
    + turnChartHtml(turns, width, filterNote)
    + cardPairHtml(session ? contextChartHtml(session, measuredChartWidths.ctx || Math.max(300, width / 2 - 14)) : '', problemsListHtml(events))
    + toolGroupCardsHtml()
    + (session ? gitCardHtml(session) : '') // features/git
    + cardPairHtml(filesListHtml(events), commandsListHtml(events)) + cardPairHtml(subagentsListHtml(events))
    + (session ? processesCardHtml(session) + leftBehindCardHtml(session) : '') // features/processes, left-behind
    + '</div>';
}

/**
 * @param {DashboardSession[]} sessions
 * @param {'turns' | 'toolCalls' | 'failures' | 'subagents' | 'modelSteps'} field
 */
const sumOf = (sessions, field) => sessions.reduce((total, session) => total + (session[field] || 0), 0);

// the estimated cost at API prices, for one session or several; – when none of their steps has a price
/** @param {DashboardSession[]} sessions */
function costTileHtml(sessions) {
  const costs = sessions.map(sessionCostOf).filter(cost => cost !== null);
  const note = sessions.some(isCostPartial) ? TEXT.costPartial : TEXT.costNote;
  return statTileHtml(TEXT.tiles.cost, costs.length ? formatUsd(costs.reduce((total, cost) => total + cost, 0)) : '–', costs.length ? note : '');
}

/** @param {string} filterNote */
function allActivityHtml(filterNote) {
  const cutoff = rangeCutoffIso();
  // the sessions in the range that the agent and project filters show, as the events below are
  const sessions = [...state.sessions.values()].filter(session => (!cutoff || (session.last || '') >= cutoff) && isAgentShown(session.agent || DEFAULT_AGENT) && isProjectShown(session));
  const outputTokens = sessions.reduce((total, session) => total + (session.usage?.output || 0), 0);
  const labels = TEXT.tiles, failures = sumOf(sessions, 'failures');
  return `<header class="vhead ovhead"><div class="vhead-main"><div class="vhead-meta">${escapeHtml(TEXT.allLead(selectedRangeLabel()))}</div>
      <h2 class="vhead-title">${escapeHtml(TEXT.allActivity)}</h2>
      <div class="tiles">${statTileHtml(labels.sessions, sessions.length)}${costTileHtml(sessions)}${statTileHtml(labels.outputTokens, formatCompactNumber(outputTokens))}${statTileHtml(labels.problems, failures, labels.failedOrDenied, failures > 0)}</div>
      ${headFactsHtml([countOf(sumOf(sessions, 'turns'), 'turn'), countOf(sumOf(sessions, 'toolCalls'), 'toolCall'), countOf(sumOf(sessions, 'modelSteps'), 'modelStep')])}</div></header>
      ${overviewChartsHtml(null, filterNote)}`;
}

// the header's grey line: the agent, the model and its thinking levels, the permission mode, the session's id
/** @param {DashboardSession} session */
function sessionMetaHtml(session) {
  const parts = [agentBadgeHtml(session.agent, 'vhead-agent')];
  if (session.model || sessionEfforts(session).length) parts.push(`<span class="effs">${modelBadgeHtml(session.model)}${effortBadgesHtml(sessionEfforts(session))}</span>`);
  if (session.permission_mode) parts.push(escapeHtml(session.permission_mode));
  parts.push(`<span class="mono">${escapeHtml(session.id.slice(0, 8))}</span>`);
  return parts.join(' · ');
}

// the chips under the title: its state, its folder, and why it ended
/** @param {DashboardSession} session */
function sessionChipsRowHtml(session) {
  const [status, dotClass] = sessionStatus(session);
  return `<span class="vchip"><span class="${dotClass}"></span>${status}</span>`
    + (session.cwd ? `<span class="vchip mono" title="${escapeHtml(session.cwd)}">${escapeHtml(session.cwd)}</span>` : '')
    + (session.ended && session.endReason ? `<span class="vchip">${escapeHtml(TEXT.endedX(session.endReason))}</span>` : '');
}

// the agent session that started this one, and the ones it started (links.js), or ''
/** @param {DashboardSession} session */
function sessionLinksHtml(session) {
  const parent = parentSessionOf(session), children = childSessionsOf(session);
  const startedBy = parent ? `<div class="slinks"><span class="muted">${escapeHtml(TEXT.startedBy)}</span>${sessionLinkHtml(parent)}</div>` : '';
  const started = children.length ? `<div class="slinks"><span class="muted">${escapeHtml(TEXT.startedSessions(children.length))}</span>${children.map(sessionLinkHtml).join('')}</div>` : '';
  return startedBy + started;
}

/** @param {DashboardSession} session */
function sessionTilesHtml(session) {
  const labels = TEXT.tiles, usage = session.usage || {}, context = session.context;
  const totalTokens = (usage.input || 0) + (usage.cache_read || 0) + (usage.cache_write || 0);
  return statTileHtml(labels.duration, formatDuration(Date.parse(/** @type {string} */ (session.last)) - Date.parse(/** @type {string} */ (session.started))))
    + costTileHtml([session])
    + statTileHtml(labels.context, context ? Math.round(context.pct * 100) + '%' : '–', context ? `${formatCompactNumber(context.tokens)} / ${formatCompactNumber(context.window)}` : '')
    + statTileHtml(labels.tokens, formatCompactNumber(totalTokens), TEXT.tokSub(formatCompactNumber(usage.output || 0)))
    + statTileHtml(labels.problems, session.failures || 0, '', session.failures > 0);
}

/** @param {DashboardSession} session */
const sessionFactsHtml = session => headFactsHtml([countOf(session.turns || 0, 'turn'),
  `${countOf(session.toolCalls || 0, 'toolCall')} (${TEXT.inTools(formatDuration(session.toolMs))})`, countOf(session.modelSteps || 0, 'modelStep'),
  session.subagents ? countOf(session.subagents, 'subagent') : '']);

/**
 * @param {DashboardSession} session
 * @param {string} filterNote
 */
function sessionOverviewHtml(session, filterNote) {
  return `<header class="vhead ovhead"><div class="vhead-main"><div class="vhead-meta">${sessionMetaHtml(session)}</div>
      <h2 class="vhead-title">${escapeHtml(shorten(sessionName(session), TITLE_PREVIEW_MAX))}</h2>
      <div class="vhead-chips">${sessionChipsRowHtml(session)}</div>${sessionOverviewTagsHtml(session)}${sessionLinksHtml(session)}
      <div class="tiles">${sessionTilesHtml(session)}</div>${sessionFactsHtml(session)}</div></header>
      ${overviewChartsHtml(session, filterNote)}`;
}

// if a chart's card turned out a different width than estimated, remember the real one; true when any did
/** @param {HTMLElement} container */
function measureChartWidths(container) {
  let changed = false;
  for (const chart of container.querySelectorAll('svg.vchart[data-w]')) {
    const width = Math.round(chart.getBoundingClientRect().width);
    if (width && Math.abs(width - Number(chart.dataset.w)) > 4) {
      measuredChartWidths[dataOf(chart, 'k')] = width;
      changed = true;
    }
  }
  return changed;
}

/** @param {boolean} [isSecondPass] */
function renderOverview(isSecondPass) {
  if (state.view !== 'overview') return;
  const container = elementById('mid'), scrollTop = container.scrollTop;
  const filterNote = anyFilterActive() ? ` <span class="muted">· ${escapeHtml(TEXT.filtered)}</span>` : '';
  if (state.scope === ALL_SESSIONS) {
    container.innerHTML = withAnimationPhase(allActivityHtml(filterNote), performance.now());
  } else {
    const session = state.sessions.get(state.scope);
    if (!session) {
      container.innerHTML = `<div class="empty">${escapeHtml(TEXT.sessionNotFound)}</div>`;
      return;
    }
    refreshLeftBehind(session);
    container.innerHTML = withAnimationPhase(sessionOverviewHtml(session, filterNote), performance.now());
  }
  container.scrollTop = scrollTop;
  // charts are drawn in px: if a card turned out a different width than estimated, draw again at the real width
  if (measureChartWidths(container) && !isSecondPass) renderOverview(true);
}
