'use strict';
// Session Observer dashboard — Compare, the view: the sessions in columns (A, the baseline, then B and C), then one of
// four tabs: Summary (their setup, their numbers against the baseline, what their tools worked with, the files they
// edited), Answers (what the model replied to each turn), Steps (turn by turn, every step) and Changes (compare/changes).
const COMPARE_FILES_MAX = 20;
const COMPARE_TURNS_MAX = 20;
const COMPARE_NAME_MAX = 90;

// a grid with a label column and one column per session
/**
 * @param {number} sessionCount
 * @param {string} cells
 */
const compareGridHtml = (sessionCount, cells) => `<div class="cmp-grid" style="--cmp-n:${sessionCount}">${cells}</div>`;
/**
 * @param {string} text
 * @param {string | undefined} [title]
 * @param {string} [className]
 */
const compareLabelHtml = (text, title, className = '') => `<div class="cmp-l ${className}"${title ? ` title="${escapeHtml(title)}"` : ''}>${escapeHtml(text)}</div>`;
/**
 * @param {string} html
 * @param {string} [className]
 */
const compareValueHtml = (html, className = '') => `<div class="cmp-v ${className}">${html}</div>`;
/** @param {number} index */
const compareLetterHtml = index => `<span class="cmp-letter cmp-${index}"><span class="cap">${COMPARE_LETTERS[index]}</span></span>`;
const compareMissingHtml = () => '<span class="muted">–</span>';
const comparePartialHtml = () => `<span class="cmp-partial" title="${escapeHtml(TEXT.costPartial)}">*</span>`;
// what a tile says when it has nothing to show: its events are loading, could not be loaded, or hold none of it
/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 * @param {string} nothing
 */
const compareNothingHtml = (sessions, measures, nothing) => noneHtml(isCompareLoading(sessions, measures) ? TEXT.compare.loading
  : measures.some(Boolean) ? nothing : TEXT.compare.loadFailed);
// a white tile: its title, a note beside it (and buttons at its right), and its body
/**
 * @param {string} title
 * @param {string | null | undefined} note
 * @param {string} body
 * @param {string} [focusKey] the title can take the focus, from a button of the tile that goes away once used
 */
const compareCardHtml = (title, note, body, focusKey) => `<section class="vtile cmp-tile"><div class="vh"><b class="vt"${focusKey ? ` tabindex="-1" data-focus-key="${focusKey}"` : ''}>${title}</b><span>${note || ''}</span></div>${body}</section>`;
const FULL_WIDTH_ICON = '<svg class="cmp-wide-ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4"/></svg>';
const EXIT_FULL_WIDTH_ICON = '<svg class="cmp-wide-ic" viewBox="0 0 16 16" aria-hidden="true"><path d="M6 2v4H2M14 6h-4V2M10 14v-4h4M2 10h4v4"/></svg>';

// the first compared session that another compared one started: { parent, child } as column indexes, or null
/** @param {DashboardSession[]} sessions */
function startedPairOf(sessions) {
  for (let child = 0; child < sessions.length; child++) {
    const parent = sessions.findIndex(session => session.id === sessions[child].parent?.id);
    if (parent >= 0) return { parent, child };
  }
  return null;
}

/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 * @param {string} [below]
 */
function compareHeadingHtml(sessions, measures, below = '') {
  const words = TEXT.compare;
  let kind = '';
  if (sessions.length > 1) {
    const { sameAgent, samePrompt } = compareKind(sessions, measures);
    const prompts = samePrompt === null ? ''
      : samePrompt ? `<span class="cmp-same">✓ ${escapeHtml(words.samePrompt)}</span>` : `<span class="cmp-differ">≠ ${escapeHtml(words.differentPrompts)}</span>`;
    // one of them started another (an omp subagent, `claude -p` from Codex): that, not "run again". Only the same first
    // prompt is a task run again
    const startedBy = startedPairOf(sessions);
    const label = startedBy ? words.startedByOther(COMPARE_LETTERS[startedBy.parent], COMPARE_LETTERS[startedBy.child])
      : !sameAgent ? words.differentAgents
        : samePrompt ? words.sameAgent(agentName(sessions[0].agent)) : samePrompt === false ? words.differentTasks : agentName(sessions[0].agent);
    kind = `<div class="cmp-kind"><b>${escapeHtml(label)}</b>${prompts}</div>`;
  }
  if (sessions.some(isComparedSessionLive)) kind += `<div class="cmp-live-note">● ${escapeHtml(words.liveNote)}</div>`;
  const wide = `<button type="button" class="cmp-wide vglass" data-compare-wide data-focus-key="wide" aria-pressed="${compareWide}" title="${escapeHtml(words.fullWidthTitle)}">`
    + `${compareWide ? EXIT_FULL_WIDTH_ICON : FULL_WIDTH_ICON}${escapeHtml(compareWide ? words.exitFullWidth : words.fullWidth)}</button>`;
  // every chosen session out in one go (one still loading counts too)
  const clear = compareIds.length
    ? `<button type="button" class="cmp-clear vglass" data-compare-clear data-focus-key="clear" data-focus-next="wide" title="${escapeHtml(words.clearAllTitle)}">${escapeHtml(words.clearAll)}</button>` : '';
  const tabs = sessions.length ? compareTabsHtml() : '';
  kind += compareMissingSessionsHtml();
  return `<header class="vhead cmp-head"><div class="vhead-main"><h2 class="vhead-title">${escapeHtml(TEXT.views.compare)}</h2></div>`
    + `<div class="vhead-tools">${tabs}${wide}${clear}</div><div class="vhead-sub">${escapeHtml(words.lead)}</div>${kind}${below}</header>`;
}

// the chosen sessions that are not loaded (an old link, an older day): which, and what to do about each
function compareMissingSessionsHtml() {
  const words = TEXT.compare, missing = missingCompareIds();
  // before the server gives its sessions, a missing one says nothing
  if (!missing.length || !state.sessionsLoaded) return '';
  const older = state.history?.olderDays ? state.history.loadedFrom : null;
  const rows = missing.map(id => `<div>${escapeHtml((older ? words.notLoaded : words.notInLog)(id.slice(0, 8)))} <button type="button" class="cmp-mini" data-compare-remove="${escapeHtml(id)}" data-focus-key="remove:${escapeHtml(id)}" data-focus-next="wide">${escapeHtml(words.remove)}</button></div>`).join('');
  const moved = compareIds.length > missing.length && missing.includes(compareIds[0]) ? `<div>${escapeHtml(words.baselineMissing)}</div>` : '';
  const load = older ? `<div><button type="button" class="cmp-mini" data-compare-load-older data-focus-key="load-older" data-focus-next="wide" title="${escapeHtml(TEXT.loadOlderTitle)}">${escapeHtml(TEXT.loadOlderSessions(older))}</button></div>` : '';
  return `<div class="cmp-missing">${rows}${moved}${load}</div>`;
}

// a session's events could not be loaded: says so, with a button to try again
/**
 * @param {string} sessionId
 * @param {'card' | 'steps'} place
 */
function compareLoadFailedHtml(sessionId, place) {
  const words = TEXT.compare, id = escapeHtml(sessionId);
  return `<div class="cmp-failed">${escapeHtml(words.loadFailed)} <button type="button" class="cmp-mini" data-compare-retry="${id}" data-focus-key="retry-${place}:${id}" data-focus-next="open:${id}">${escapeHtml(words.retry)}</button></div>`;
}

// a session's column head: its letter, baseline or the button that makes it one, what it is, and ×
/**
 * @param {DashboardSession} session
 * @param {number} index
 * @param {DashboardSession[]} sessions
 */
function compareColumnHtml(session, index, sessions) {
  const beside = sessions[index + 1] || sessions[index - 1]; // the focus goes there when this one is removed
  const words = TEXT.compare, id = escapeHtml(session.id), [status, dotClass] = sessionStatus(session);
  const role = index === 0 ? `<span class="cmp-base">${escapeHtml(words.baseline)}</span>`
    : `<button type="button" class="cmp-mini" data-compare-baseline="${id}" data-focus-key="baseline:${id}" data-focus-next="open:${id}" title="${escapeHtml(words.makeBaselineTitle)}">${escapeHtml(words.makeBaseline)}</button>`;
  const where = [session.started ? escapeHtml(formatAgo(session.started)) : '',
    session.cwd ? `<span class="mono" title="${escapeHtml(session.cwd)}">${escapeHtml(baseName(session.cwd))}</span>` : ''].filter(Boolean).join(' · ');
  return `<div class="cmp-col cmp-${index}">
      <div class="cmp-top">${compareLetterHtml(index)}${role}<span class="grow"></span><button type="button" class="cmp-x" data-compare-remove="${id}" data-focus-key="remove:${id}" data-focus-next="${beside ? 'open:' + escapeHtml(beside.id) : 'wide'}" title="${escapeHtml(words.remove)}" aria-label="${escapeHtml(words.remove)}">×</button></div>
      <button type="button" class="cmp-name" data-compare-open="${id}" data-focus-key="open:${id}" title="${escapeHtml(TEXT.home.open)}">${escapeHtml(shorten(sessionName(session), COMPARE_NAME_MAX))}</button>
      <div class="cmp-meta cmp-pills">${agentBadgeHtml(session.agent, 'agent-tag')}${modelBadgeHtml(session.model)}${effortBadgesHtml(sessionEfforts(session))}</div>
      <div class="cmp-meta"><span class="${dotClass}"></span>${escapeHtml(status)}${where ? ' · ' + where : ''}</div>
      ${isComparedSessionLive(session) ? `<div class="cmp-live" title="${escapeHtml(words.liveTitle)}">● ${escapeHtml(words.live)}</div>` : ''}
      ${hasCompareLoadFailed(session.id) ? compareLoadFailedHtml(session.id, 'card') : ''}
    </div>`;
}

// ---- Setup: each session's first prompt, model, permission mode, instruction files, skills and MCP servers; what
// differs from the baseline's is marked. A list too long for its cell shows its first few, all of them on hover.
// The first prompts show their start; "Show full prompts" opens all of them at once, with their own line breaks, to
// be read side by side.
const COMPARE_SETUP_SHOWN = 4;
const COMPARE_PROMPT_MAX = 220;
let compareFullPrompts = false;

/**
 * @param {CompareSetupRow} row
 * @param {CompareSetupCell} cell
 * @param {SessionMeasure | null | undefined} measure
 */
function compareSetupValueHtml(row, cell, measure) {
  const words = TEXT.compare;
  if (cell.missing) return `<span class="muted" title="${escapeHtml(words.notRecordedTitle)}">${escapeHtml(words.notRecorded)}</span>`;
  if (!cell.names.length) return compareMissingHtml();
  if (row.id === 'prompt' && compareFullPrompts) return `<div class="cmp-setup-prompt full">${escapeHtml(stripTags(measure?.firstPrompt || cell.names[0]).trim())}</div>`;
  if (row.id === 'prompt') return `<span class="cmp-setup-prompt" title="${escapeHtml(cell.names[0])}">${escapeHtml(shorten(cell.names[0], COMPARE_PROMPT_MAX))}</span>`;
  if (row.id === 'effort') return effortBadgesHtml(cell.names);
  if (row.id === 'model') return `<span class="effs">${cell.names.map(modelBadgeHtml).join('')}</span>`;
  const isPath = row.id === 'instructions', joiner = row.id === 'permission' ? ' → ' : '';
  const shown = cell.names.slice(0, COMPARE_SETUP_SHOWN).map(name => `<span class="${isPath ? 'mono ' : ''}cmp-chip">${escapeHtml(isPath ? truncateToColumns(name, 48) : name)}</span>`);
  const more = cell.names.length - shown.length;
  return `<span class="cmp-chips" title="${escapeHtml(cell.names.join('\n'))}">${shown.join(joiner)}${more > 0 ? `<span class="muted">${escapeHtml(TEXT.home.more(more))}</span>` : ''}</span>`;
}

// the first prompt's label, with the button that opens the prompts in full (when one of them is longer than shown)
/** @param {Measures} measures */
function comparePromptLabelHtml(measures) {
  const words = TEXT.compare;
  const isLong = measures.some(measure => measure && (measure.firstPrompt.length > COMPARE_PROMPT_MAX || /\n/.test(measure.firstPrompt.trim())));
  if (!isLong) return compareLabelHtml(words.setupRows.prompt);
  return `<div class="cmp-l cmp-l-prompt">${escapeHtml(words.setupRows.prompt)}<button type="button" class="cmp-mini" data-compare-full-prompts aria-expanded="${compareFullPrompts}">${escapeHtml(compareFullPrompts ? words.showLessPrompts : words.showFullPrompts)}</button></div>`;
}

/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
function compareSetupHtml(sessions, measures) {
  const words = TEXT.compare;
  const rows = COMPARE_SETUP_ROWS.map(row => (row.id === 'prompt' ? comparePromptLabelHtml(measures) : compareLabelHtml(/** @type {Record<string, string>} */ (words.setupRows)[row.id]))
    + compareSetupCells(row, sessions, measures).map((cell, index) => compareValueHtml(compareSetupValueHtml(row, cell, measures[index]), cell.differs ? 'differs' : '')).join('')).join('');
  return compareCardHtml(escapeHtml(words.setup), escapeHtml(sessions.length > 1 ? words.setupHint : ''), compareGridHtml(sessions.length, rows));
}

// How a value differs from the baseline's: −18%, ×12 from ten times as much, +3 when the baseline had none, = when the
// same. A time is written as the amount (−3m 05s), with the share on hover.
const COMPARE_TIMES_FROM = 9; // a change of +900% and more is written as how many times the baseline it is
/**
 * @param {CompareCell} cell
 * @param {CompareNumber} metric
 */
function compareShareText(cell, metric) {
  const change = /** @type {number} */ (cell.change);
  return change === 0 ? '='
    : change === Infinity ? '+' + metric.format(/** @type {number} */ (cell.value))
      : change >= COMPARE_TIMES_FROM ? '×' + Math.round(change + 1)
      : (change > 0 ? '+' : '−') + Math.round(Math.abs(change) * 100) + '%';
}

/**
 * @param {CompareCell} cell
 * @param {CompareNumber} metric
 */
function compareChangeHtml(cell, metric) {
  if (cell.change === null) return '';
  const share = compareShareText(cell, metric);
  if (!metric.absolute || !cell.diff) return `<span class="cmp-d ${cell.verdict}">${escapeHtml(share)}</span>`;
  return `<span class="cmp-d ${cell.verdict}" title="${escapeHtml(share)}">${cell.diff > 0 ? '+' : '−'}${escapeHtml(metric.format(Math.abs(cell.diff)))}</span>`;
}

/** @param {string} [why] */
const compareNaHtml = (why = TEXT.compare.notRecordedTitle) => `<span class="muted" title="${escapeHtml(why)}">${escapeHtml(TEXT.compare.notRecorded)}</span>`;

/**
 * @param {CompareMetric} metric
 * @param {CompareCell} cell
 * @param {DashboardSession} session
 */
function compareMetricValueHtml(metric, cell, session) {
  if (cell.na) return compareNaHtml();
  if (cell.value === null) return compareMissingHtml();
  if (metric.text) return `<b class="cmp-outcome o-${escapeHtml(cell.value)}">${escapeHtml(metric.format(/** @type {string} */ (cell.value)))}</b>`;
  // a value that leaves something out (a cost with unpriced steps) is at least that much, and marked *
  const isPartial = !!metric.partial?.(session);
  const partial = isPartial ? comparePartialHtml() : '';
  const best = cell.best ? `<span class="cmp-best">${escapeHtml(TEXT.compare.best)}</span>` : '';
  return `<b>${isPartial ? '≥ ' : ''}${escapeHtml(metric.format(/** @type {number} */ (cell.value)))}</b>${partial}${compareChangeHtml(cell, metric)}${best}`;
}

// a row of values: its label (HTML) and a cell per session
/** @param {CompareRow} row */
const compareRowHtml = ({ key, labelHtml, title, className = '', values, classNames = [] }) =>
  `<div class="cmp-l ${className}" tabindex="-1" data-focus-key="row:${escapeHtml(key)}"${title ? ` title="${escapeHtml(title)}"` : ''}>${labelHtml}</div>` + values.map((html, index) => compareValueHtml(html, `${className} ${classNames[index] ?? ''}`)).join('');

// the rows drawn: with Only differences, those that are not the same for every session
/**
 * @param {CompareRow[]} rows
 * @param {DashboardSession[]} sessions
 */
const shownCompareRows = (rows, sessions) => (compareDifferencesOnly && sessions.length > 1 ? rows.filter(row => !row.isSame) : rows);

// only the rows that differ, in Numbers and in Left behind: a switch, at the title of Numbers
/** @param {DashboardSession[]} sessions */
const differencesOnlyHtml = sessions => (sessions.length < 2 ? ''
  : `<button type="button" class="cmp-switch" role="switch" data-compare-diff-only data-focus-key="diff-only" aria-checked="${compareDifferencesOnly}"><span class="cmp-switch-track"><i></i></span>${escapeHtml(TEXT.compare.differencesOnly)}</button>`);

// beside the title of a tile of rows: what the changes say, and how many rows are hidden
/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 * @param {number} hidden
 */
function compareScoreHintHtml(sessions, measures, hidden) {
  const words = TEXT.compare;
  if (sessions.length < 2) return '';
  return escapeHtml(compareKind(sessions, measures).samePrompt === false ? words.notScored : words.numbersHint)
    + `<span class="grow"></span>${hidden ? `<span class="muted">${escapeHtml(words.sameHidden(hidden))}</span>` : ''}`;
}

/** @type {(metric: CompareMetric, sessions: DashboardSession[], measures: Measures, isScored: boolean) => CompareRow} */
function compareMetricRow(metric, sessions, measures, isScored) {
  const cells = compareCells(metric, sessions, measures, isScored);
  return {
    key: compareRowKey(metric), group: metric.group, className: metric.group === 'main' ? 'main' : '', isSame: isRowAllSame(cells),
    labelHtml: escapeHtml(/** @type {Record<string, string>} */ (TEXT.compare.metrics)[metric.id]),
    values: cells.map((cell, index) => compareMetricValueHtml(metric, cell, sessions[index])),
    classNames: cells.map(cell => (cell.best ? 'best' : metric.text && cell.differs ? 'differs' : '')),
  };
}

/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
function compareNumbersHtml(sessions, measures) {
  const words = TEXT.compare, isScored = isCompareScored(sessions, measures);
  const metricRows = COMPARE_METRICS.map(metric => compareMetricRow(metric, sessions, measures, isScored));
  const afterContext = metricRows.findLastIndex(row => row.group === 'context') + 1;
  const rows = [...metricRows.slice(0, afterContext), ...compareContextRows(sessions, measures), ...metricRows.slice(afterContext)];
  const shown = shownCompareRows(rows, sessions);
  const titles = new Map(Object.entries(words.numberGroups));
  const body = shown.map((row, rowIndex) => {
    // a group's title stands over its first row shown (the main rows have none)
    const title = row.group === shown[rowIndex - 1]?.group ? undefined : titles.get(row.group);
    return (title ? `<div class="cmp-group">${escapeHtml(title)}</div>` : '') + compareRowHtml(row);
  }).join('');
  return compareCardHtml(escapeHtml(words.numbers), compareScoreHintHtml(sessions, measures, rows.length - shown.length) + differencesOnlyHtml(sessions), compareGridHtml(sessions.length, body));
}

// each tool's calls per session, and how many of them failed (n/a for an agent that does not report failed calls)
const COMPARE_TOOLS_MAX = 12;
/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
function compareToolsHtml(sessions, measures) {
  const words = TEXT.compare;
  if (isCompareLoading(sessions, measures)) return '';
  const rows = comparedTools(measures);
  if (!rows.length) return '';
  const reportsFailures = sessions.map(session => agentSends(session.agent, 'PostToolUseFailure'));
  /**
   * @param {ToolStats} stats
   * @param {number} index
   */
  const cellHtml = (stats, index) => {
    if (!stats.calls) return compareValueHtml(compareMissingHtml(), 'cmp-c');
    const failed = !reportsFailures[index] ? '' : stats.failed
      ? ` <span class="err" title="${escapeHtml(words.failedTitle)}">✕ ${stats.failed} · ${Math.round(100 * stats.failed / stats.calls)}%</span>` : '';
    return compareValueHtml(`<b>${stats.calls}</b>${failed}`, 'cmp-c');
  };
  const head = '<div class="cmp-l"></div>' + sessions.map((session, index) => compareValueHtml(compareLetterHtml(index), 'cmp-c')).join('');
  const body = rows.slice(0, COMPARE_TOOLS_MAX).map(row => compareLabelHtml(row.tool) + row.by.map(cellHtml).join('')).join('');
  return compareCardHtml(escapeHtml(words.toolsTitle), escapeHtml(words.toolsHint), compareGridHtml(sessions.length, head + body));
}

// ---- Answers: what the model replied to each turn, side by side and lined up by turn, as formatted text. A reply the
// log cut short says so, and opens in full in the Context view (which reads the agent's own session file).
const CUT_REPLY = /(?:… \[\+\d+ chars]|…)\s*$/;

/**
 * @param {ComparedTurn | undefined} turn
 * @param {DashboardSession} session
 */
function compareAnswerHtml(turn, session) {
  const words = TEXT.compare;
  if (!turn) return compareValueHtml(compareMissingHtml(), 'cmp-answer');
  const asked = `<div class="cmp-asked" title="${escapeHtml(stripTags(turn.prompt))}">${escapeHtml(shorten(stripTags(turn.prompt), TOOLTIP_PREVIEW_MAX))}</div>`;
  if (!turn.answer.trim()) return compareValueHtml(asked + `<div class="muted">${escapeHtml(turn.done ? words.noReply : words.stillWorking)}</div>`, 'cmp-answer');
  const isCut = CUT_REPLY.test(turn.answer);
  const cut = isCut ? `<div class="cmp-cut">${escapeHtml(words.cutShort)} <button type="button" class="cmp-mini" data-compare-context="${escapeHtml(session.id)}" data-focus-key="read-full:${escapeHtml(session.id)}:${escapeHtml(turn.key)}">${escapeHtml(words.readFull)}</button></div>` : '';
  return compareValueHtml(`${asked}<div class="md cmp-md">${markdownHtml(turn.answer.replace(CUT_REPLY, ''))}</div>${cut}`, 'cmp-answer');
}

/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
function compareAnswersHtml(sessions, measures) {
  const words = TEXT.compare;
  const count = Math.max(0, ...measures.map(measure => measure?.turns.length || 0));
  if (!count || isCompareLoading(sessions, measures)) return compareCardHtml(escapeHtml(words.answersTitle), '', compareNothingHtml(sessions, measures, words.noTurns));
  const shown = compareAllTurnsShown ? count : Math.min(count, COMPARE_TURNS_MAX);
  const head = '<div class="cmp-l"></div>' + sessions.map((session, index) => compareValueHtml(`${compareLetterHtml(index)} ${agentBadgeHtml(session.agent, 'agent-tag')}`, 'cmp-answer-head')).join('');
  const rows = Array.from({ length: shown }, (unused, turnIndex) => compareLabelHtml(words.turnN(turnIndex + 1))
    + measures.map((measure, index) => compareAnswerHtml(measure?.turns[turnIndex], sessions[index])).join('')).join('');
  const more = count > shown ? `<span class="grow"></span><button type="button" class="cmp-mini" data-compare-all-turns data-focus-key="all-turns" data-focus-next="turns">${escapeHtml(words.showAllTurns(count))}</button>` : '';
  return compareCardHtml(escapeHtml(words.answersTitle), escapeHtml(words.answersHint) + more, compareGridHtml(sessions.length, head + rows), 'turns');
}

// Summary, Answers, Steps or Changes: what Compare shows under the sessions. Tab goes to the one shown, the arrows change it
function compareTabsHtml() {
  return `<div class="vseg cmp-tabs" role="tablist" aria-label="${escapeHtml(TEXT.views.compare)}">${COMPARE_TABS.map(tab => `<button type="button" role="tab" id="compare-tab-${tab}" aria-controls="compare-panel" tabindex="${tab === compareTab ? 0 : -1}" aria-selected="${tab === compareTab}" class="${tab === compareTab ? 'cur' : ''}" data-compare-tab="${tab}">${escapeHtml(/** @type {Record<string, string>} */ (TEXT.compare.tabs)[tab])}</button>`).join('')}</div>`;
}

// each session's tool calls as one bar, split by tool group; the bar's length is its number of calls
/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
function compareToolMixHtml(sessions, measures) {
  const words = TEXT.compare;
  const totals = measures.map(measure => (measure ? Object.values(measure.groups).reduce((total, count) => total + count, 0) : 0));
  const used = TOOL_GROUPS.filter(group => measures.some(measure => measure?.groups[group.id]));
  if (!used.length) return compareCardHtml(escapeHtml(words.toolMix), '', compareNothingHtml(sessions, measures, words.noTools));
  const most = Math.max(1, ...totals);
  const bars = sessions.map((session, index) => {
    const groups = measures[index]?.groups || {};
    const segments = used.filter(group => groups[group.id])
      .map(group => `<i style="flex:${groups[group.id]};background:var(--s-${group.id})" title="${escapeHtml(`${group.label}: ${groups[group.id]}`)}"></i>`).join('');
    return `<div class="cmp-bar-row">${compareLetterHtml(index)}<div class="cmp-bar-track"><div class="cmp-bar" style="width:${(100 * totals[index] / most).toFixed(1)}%">${segments}</div></div><span class="cmp-n">${totals[index]}</span></div>`;
  }).join('');
  const legend = used.map(group => `<span class="cmp-key"><i style="background:var(--s-${group.id})"></i>${escapeHtml(group.label)}</span>`).join('');
  return compareCardHtml(escapeHtml(words.toolMix), escapeHtml(words.toolMixHint), bars + `<div class="cmp-legend">${legend}</div>`);
}

// The files any of them read or edited, by path inside its session's folder (so runs in different worktrees line up),
// and what each session did with it: edited, read (with a file tool or a shell command like cat), or nothing. They are
// grouped: shared by every session, by some, or only by one. A file someone edited opens to each session's edits to
// it, side by side.
let compareAllFilesShown = false;
/** @type {Set<string>} */
const compareOpenFiles = new Set(); // the paths opened to their edits
const COMPARE_EDITS_MAX = 12;       // edits shown per session and file

// one session's edits to a file, in order: each as a diff (an edit), the content written, or the patch
/**
 * @param {SessionMeasure | null | undefined} measure
 * @param {string} filePath
 */
function compareFileEditsHtml(measure, filePath) {
  const edits = measure?.editsByFile?.get(filePath) || [];
  if (!edits.length) return compareValueHtml(compareMissingHtml(), 'cmp-edits');
  const shown = edits.slice(0, COMPARE_EDITS_MAX).map(one => `<div class="cmp-edit">${toolInputHtml(one.tool, one.input)}</div>`).join('');
  const more = edits.length > COMPARE_EDITS_MAX ? `<div class="muted">${escapeHtml(TEXT.home.more(edits.length - COMPARE_EDITS_MAX))}</div>` : '';
  return compareValueHtml(shown + more, 'cmp-edits');
}

// a file's path in the label column: when there is no room, its folder is cut and its name stays
/** @param {string} filePath */
function comparePathHtml(filePath) {
  const nameAt = filePath.lastIndexOf('/') + 1;
  return `<span class="cmp-path">${nameAt ? `<span class="cmp-file-dir">${escapeHtml(filePath.slice(0, nameAt))}</span>` : ''}<span class="cmp-file-name">${escapeHtml(filePath.slice(nameAt))}</span></span>`;
}

/**
 * @param {ComparedFile} row
 * @param {Measures} measures
 */
function compareFileRowHtml(row, measures) {
  const words = TEXT.compare;
  /** @param {string} how */
  const touchHtml = how => (how === 'edited' ? `<span class="cmp-edited">✎ ${escapeHtml(words.fileEdited)}</span>`
    : how === 'read' ? `<span class="cmp-read">${escapeHtml(words.fileRead)}</span>` : compareMissingHtml());
  const canOpen = row.by.includes('edited'), isOpen = canOpen && compareOpenFiles.has(row.path);
  const name = canOpen
    ? `<button type="button" class="cmp-l mono cmp-file" data-compare-file="${escapeHtml(row.path)}" aria-expanded="${isOpen}" title="${escapeHtml(words.showEdits + ': ' + row.path)}">${isOpen ? '▾' : '▸'} ${comparePathHtml(row.path)}</button>`
    : `<div class="cmp-l mono" title="${escapeHtml(row.path)}">${comparePathHtml(row.path)}</div>`;
  const edits = isOpen ? '<div class="cmp-l"></div>' + measures.map(measure => compareFileEditsHtml(measure, row.path)).join('') : '';
  return name + row.by.map(how => compareValueHtml(touchHtml(how), 'cmp-c')).join('') + edits;
}

// "In every session · 4", over the files of a group; '' when they are not grouped
/** @param {ComparedFileGroup} group */
function compareFileGroupHtml({ id, only = 0, rows }) {
  const words = TEXT.compare;
  if (id === 'all') return '';
  const title = id === 'every' ? words.filesInEvery : id === 'some' ? words.filesInSome : words.filesOnlyIn(COMPARE_LETTERS[only]);
  return `<div class="cmp-group">${id === 'only' ? compareLetterHtml(only) + ' ' : ''}${escapeHtml(title)} · ${rows.length}</div>`;
}

/**
 * @param {number} count
 * @param {number} shown
 */
const moreFilesHtml = (count, shown) => (count > shown ? `<span class="grow"></span><button type="button" class="cmp-mini" data-compare-all-files data-focus-key="all-files" data-focus-next="files">${escapeHtml(TEXT.compare.showAllFiles(count))}</button>` : '');

// a card of files: the first of them, in groups by the sessions that have them. isGrouped: false while that is not known
/** @param {{ titleHtml: string, hintHtml: string, rows: ComparedFile[], sessionCount: number, isGrouped: boolean, rowHtml: (row: ComparedFile) => string }} card */
function compareFilesCardHtml({ titleHtml, hintHtml, rows, sessionCount, isGrouped, rowHtml }) {
  const shown = compareAllFilesShown ? rows : rows.slice(0, COMPARE_FILES_MAX);
  /** @type {ComparedFileGroup[]} */
  const groups = sessionCount > 1 && isGrouped ? comparedFileGroups(shown, sessionCount) : [{ id: 'all', rows: shown }];
  const head = '<div class="cmp-l"></div>' + Array.from({ length: sessionCount }, (_, index) => compareValueHtml(compareLetterHtml(index), 'cmp-c')).join('');
  const body = groups.map(group => compareFileGroupHtml(group) + group.rows.map(rowHtml).join('')).join('');
  return compareCardHtml(titleHtml, hintHtml + moreFilesHtml(rows.length, shown.length), compareGridHtml(sessionCount, head + body), 'files');
}

/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
function compareFilesHtml(sessions, measures) {
  const words = TEXT.compare, rows = comparedFiles(measures);
  if (!rows.length) return compareCardHtml(escapeHtml(words.files), '', compareNothingHtml(sessions, measures, words.noFiles));
  const edited = rows.filter(row => row.by.includes('edited')).length, inEvery = rows.filter(row => row.by.every(Boolean)).length;
  return compareFilesCardHtml({ titleHtml: escapeHtml(words.files), hintHtml: escapeHtml(words.filesHint(edited, rows.length - edited, inEvery)), rows, sessionCount: sessions.length, isGrouped: true, rowHtml: row => compareFileRowHtml(row, measures) });
}

// a turn's route in short: a mark per model step (◇), tool call (●) and subagent start (■) in order, coloured by its
// tool group; smaller inside a subagent, ringed red when it failed. Each says what it was on hover.
// a compaction in words: its trigger, the context before → after it, the files read again after it, how long it took
/** @param {MeasuredCompaction} compaction */
function compactionNumbersText(compaction) {
  // the context after it is the next model step's: none yet, only what it was at
  const tokens = compaction.before == null ? ''
    : compaction.after == null ? TEXT.atTokens(formatCompactNumber(compaction.before))
      : `${formatCompactNumber(compaction.before)} → ${formatCompactNumber(compaction.after)} ${TEXT.tokens}`;
  return [tokens, compaction.readAgain.size ? TEXT.compare.readAgainAfter(compaction.readAgain.size) : ''].filter(Boolean).join(' · ');
}

/** @param {MeasuredCompaction} compaction */
const compactionTitle = compaction => TEXT.compacted + (compaction.trigger ? ` (${compaction.trigger})` : '');

/** @param {CompareStop} stop */
function compareStopTitle(stop) {
  if (stop.kind === 'compact' && stop.compaction) return [compactionTitle(stop.compaction), compactionNumbersText(stop.compaction), stop.compaction.ms != null ? formatDuration(stop.compaction.ms) : ''].filter(Boolean).join(' · ');
  const what = stop.kind === 'step' ? TEXT.groups.model
    : stop.kind === 'subagent' ? TEXT.groups.agents + (stop.tool ? ': ' + stop.tool : '')
      : stop.tool + (stop.argument ? ' ' + stop.argument : '');
  return what + (stop.failed ? ' ✕' : '') + (stop.again ? ' · ' + TEXT.compare.readAgain : '') + (stop.sub ? ' · ' + TEXT.compare.inSubagent : '');
}

const COMPARE_STRIP_MAX = 160; // marks drawn in a closed turn's strip; the open turn lists every step

/** @param {ComparedTurn} turn */
function compareStripHtml(turn) {
  const marks = turn.stops.filter(stop => stop.kind !== 'text');
  const stops = marks.slice(0, COMPARE_STRIP_MAX).map(stop => `<i class="cmp-stop cmp-${stop.kind}${stop.sub ? ' sub' : ''}${stop.failed ? ' failed' : ''}${stop.again ? ' again' : ''}"`
    + ` style="--g:var(--s-${stop.group})" title="${escapeHtml(compareStopTitle(stop))}"></i>`).join('');
  const hidden = marks.length - COMPARE_STRIP_MAX;
  return `<div class="cmp-strip">${stops}${hidden > 0 ? `<span class="cmp-more">${escapeHtml(TEXT.home.more(hidden))}</span>` : ''}</div>`;
}

// ---- an open turn: every step of it, one line each, in a column per session
/** @type {Set<number>} */
const compareOpenTurns = new Set(); // the turn numbers (0 = the first) opened
let compareAllTurnsShown = false;  // past COMPARE_TURNS_MAX turns

// A step on one line, as a table row: its mark, the tool, its file or command (cut to the line; all of it on hover)
// and how long it took. A model step is a thin divider between the model's rounds, with what it cost; what the
// model wrote has an edge in the model's colour, its thinking is quieter.
/** @type {(sessionId: string, seq: number) => string} */
const compareStepKey = (sessionId, seq) => `step:${sessionId}:${seq}`;

/**
 * @param {CompareStop} stop
 * @param {string} sessionId
 */
function compareStepHtml(stop, sessionId) {
  const classes = `cmp-row k-${stop.kind}${stop.thinking ? ' thinking' : ''}${stop.sub ? ' sub' : ''}${stop.failed ? ' failed' : ''}`;
  if (stop.kind === 'step') {
    return `<div class="${classes}" title="${escapeHtml(TEXT.groups.model)}"><span class="cmp-rule"></span>${stop.cost === null ? '' : `<span class="cmp-time">${escapeHtml(formatUsd(stop.cost))}</span>`}</div>`;
  }
  if (stop.kind === 'text') return `<div class="${classes}" title="${escapeHtml(stop.text)}"><span class="cmp-say">${escapeHtml(stop.text)}</span></div>`;
  if (stop.kind === 'compact') {
    const compaction = /** @type {MeasuredCompaction} */ (stop.compaction);
    return `<div class="${classes}" title="${escapeHtml(compareStopTitle(stop))}"><i class="cmp-stop cmp-compact" style="--g:var(--s-context)"></i>`
      + `<b class="cmp-tool">${escapeHtml(compactionTitle(compaction))}</b><span class="cmp-arg">${escapeHtml(compactionNumbersText(compaction))}</span><span class="cmp-time">${compaction.ms != null ? escapeHtml(formatDuration(compaction.ms)) : ''}</span></div>`;
  }
  const what = stop.kind === 'subagent' ? TEXT.groups.agents + (stop.tool ? ': ' + stop.tool : '') : stop.tool;
  const time = stop.failed ? '<span class="err">✕</span>' + (stop.ms != null ? ' ' + escapeHtml(formatDuration(stop.ms)) : '') : stop.ms != null ? escapeHtml(formatDuration(stop.ms)) : '';
  // a click shows the step's details (step-details/render.js)
  return `<div class="${classes} cmp-drillable" role="button" tabindex="0" aria-expanded="${compareDrill?.sessionId === sessionId && compareDrill.seq === stop.seq}" data-focus-key="${escapeHtml(compareStepKey(sessionId, stop.seq))}" data-drill="${escapeHtml(sessionId)}" data-seq="${stop.seq}" title="${escapeHtml(compareStopTitle(stop))}"><i class="cmp-stop cmp-${stop.kind}" style="--g:var(--s-${stop.group})"></i>`
    + `<b class="cmp-tool">${escapeHtml(what)}</b><span class="${stop.label === stop.argument ? 'mono ' : ''}cmp-arg">${stop.again ? `<span class="cmp-again" title="${escapeHtml(TEXT.compare.readAgainTitle)}">${escapeHtml(TEXT.compare.readAgain)}</span> ` : ''}${stop.isPath ? comparePathHtml(stop.label) : escapeHtml(stop.label)}</span><span class="cmp-time">${time}</span></div>`;
}

/**
 * @param {number} turnIndex
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
function compareOpenTurnHtml(turnIndex, sessions, measures) {
  /**
   * @param {SessionMeasure | null | undefined} measure
   * @param {number} index
   */
  const column = (measure, index) => {
    const turn = measure?.turns[turnIndex];
    if (!turn) return compareValueHtml(measure ? compareMissingHtml() : '', 'cmp-steps');
    const open = `<button type="button" class="cmp-mini" data-compare-turn="${escapeHtml(turn.key)}" data-compare-turn-session="${escapeHtml(sessions[index].id)}" data-focus-key="route:${escapeHtml(sessions[index].id)}:${escapeHtml(turn.key)}">${escapeHtml(TEXT.compare.openOnRoute)}</button>`;
    return compareValueHtml(`<div class="cmp-prompt">${escapeHtml(shorten(stripTags(turn.prompt), TOOLTIP_PREVIEW_MAX))}</div>${turn.stops.map(stop => compareStepHtml(stop, sessions[index].id)).join('')}${open}`, 'cmp-steps');
  };
  return '<div class="cmp-l"></div>' + measures.map(column).join('');
}

// how a turn ended, when that is not simply "done"
/**
 * @param {ComparedTurn} turn
 * @param {boolean} isRunning
 */
function compareTurnStateHtml(turn, isRunning) {
  if (turn.failed) return `<span class="err">${escapeHtml(TEXT.failedLc)}</span>`;
  const state = turn.interrupted ? TEXT.interrupted : turn.done ? '' : isRunning ? TEXT.running : TEXT.unfinished;
  return state && `<span class="cmp-turn-state">${escapeHtml(state)}</span>`;
}

// a turn in numbers: working time, the wait for you, tool calls, compactions, cost and problems
/**
 * @param {ComparedTurn} turn
 * @param {boolean} isLongest
 * @param {boolean} isCostliest
 */
function compareTurnNumbersHtml(turn, isLongest, isCostliest) {
  const words = TEXT.compare;
  /** @type {(word: string, title: string) => string} */
  const markHtml = (word, title) => ` <span class="cmp-mark" title="${escapeHtml(title)}">${escapeHtml(word)}</span>`;
  const cost = turn.cost === null ? '' : (turn.costPartial ? '≥ ' : '') + escapeHtml(formatUsd(turn.cost)) + (turn.costPartial ? comparePartialHtml() : '') + (isCostliest ? markHtml(words.costliestTurn, words.costliestTurnTitle) : '');
  const worked = escapeHtml(formatDuration(workedMsOf(turn))) + (isLongest ? markHtml(words.longestTurn, words.longestTurnTitle) : '');
  // nothing ran, but it can have taken long: a model that did not answer
  if (!turn.stops.length && !turn.tools) return `<span class="muted">${escapeHtml(words.noWork)}</span>${workedMsOf(turn) >= 1000 ? ' · ' + worked : ''}`;
  return [
    worked,
    turn.waitMs >= 1000 ? escapeHtml(`${words.metrics.waitTime}: ${formatDuration(turn.waitMs)}`) : '',
    escapeHtml(countOf(turn.tools, 'tool')), turn.compactions ? escapeHtml(countOf(turn.compactions, 'compaction')) : '', cost,
  ].filter(Boolean).join(' · ') + (turn.problems ? ` <span class="err">✕ ${turn.problems}</span>` : '');
}

// opens the next failed step of any session; none when no step failed. In a step's details it says which failure is
// open, and goes away when there is no other
/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 * @param {'turns' | 'details'} place
 */
function compareNextFailureHtml(sessions, measures, place) {
  const words = TEXT.compare, failures = comparedFailures(sessions, measures);
  if (!failures.count) return '';
  const isInDetails = place === 'details';
  const position = isInDetails && failures.place ? `<span class="muted">${escapeHtml(words.failureOf(failures.place, failures.count))}</span>` : '';
  if (isInDetails && failures.place && failures.count === 1) return position;
  return `${position}<button type="button" class="cmp-mini" data-compare-next-failure data-focus-key="next-failure-${place}" title="${escapeHtml(words.nextFailureTitle)}">${escapeHtml(words.nextFailure)}${isInDetails ? '' : ` (${failures.count})`}</button>`;
}

// the nth turn of each side by side: its prompt, how long it worked (the bar, against the longest) and waited on you, its tool
// calls, cost and problems, and its route in short; a click opens the turn to every step of it
/**
 * @param {DashboardSession[]} sessions
 * @param {Measures} measures
 */
function compareTurnsHtml(sessions, measures) {
  const words = TEXT.compare;
  const count = Math.max(0, ...measures.map(measure => measure?.turns.length || 0));
  if (!count || isCompareLoading(sessions, measures)) return compareCardHtml(escapeHtml(words.turnsTitle), '', compareNothingHtml(sessions, measures, words.noTurns));
  const longest = Math.max(1, ...measures.flatMap(measure => (measure ? measure.turns.map(workedMsOf) : [])));
  const standouts = measures.map(measure => standoutTurns(measure?.turns || []));
  /**
   * @param {ComparedTurn | undefined} turn
   * @param {number} turnIndex
   * @param {number} index
   */
  const cellHtml = (turn, turnIndex, index) => {
    // no events: not a session without this turn. The first row says it, with a way to load them
    if (!measures[index]) return compareValueHtml(turnIndex ? '' : compareLoadFailedHtml(sessions[index].id, 'steps'));
    if (!turn) return compareValueHtml(compareMissingHtml());
    const isLast = turnIndex === (measures[index]?.turns.length ?? 0) - 1;
    const state = compareTurnStateHtml(turn, isLast && isComparedSessionLive(sessions[index])), prompt = stripTags(turn.prompt).trim();
    return `<div class="cmp-v cmp-turn${compareOpenTurns.has(turnIndex) ? ' open' : ''}" role="button" tabindex="0" aria-expanded="${compareOpenTurns.has(turnIndex)}" data-focus-key="turn:${turnIndex}:${index}" data-compare-toggle-turn="${turnIndex}"`
      + ` title="${escapeHtml(shorten(stripTags(turn.prompt), TOOLTIP_PREVIEW_MAX))}">`
      + (prompt && !compareOpenTurns.has(turnIndex) ? `<span class="cmp-turn-prompt">${escapeHtml(shorten(prompt, TOOLTIP_PREVIEW_MAX))}</span>` : '') // (open: in full, below)
      + `<span>${compareTurnNumbersHtml(turn, standouts[index].longest === turnIndex, standouts[index].costliest === turnIndex)}${state ? ' · ' + state : ''}</span>`
      + compareStripHtml(turn)
      + `<span class="cmp-tbar cmp-${index}" style="width:${(100 * workedMsOf(turn) / longest).toFixed(1)}%"></span></div>`;
  };
  const shown = compareAllTurnsShown ? count : Math.min(count, COMPARE_TURNS_MAX);
  const rows = Array.from({ length: shown }, (unused, turnIndex) =>
    compareLabelHtml(words.turnN(turnIndex + 1)) + measures.map((measure, index) => cellHtml(measure?.turns[turnIndex], turnIndex, index)).join('')
    + (compareOpenTurns.has(turnIndex) ? compareOpenTurnHtml(turnIndex, sessions, measures) : '')).join('');
  const allOpen = shown > 0 && Array.from({ length: shown }, (unused, turnIndex) => turnIndex).every(turnIndex => compareOpenTurns.has(turnIndex));
  const buttons = `<span class="grow"></span>${compareNextFailureHtml(sessions, measures, 'turns')}<button type="button" class="cmp-mini" data-compare-open-all="${allOpen ? 0 : shown}" data-focus-key="open-all">${escapeHtml(allOpen ? words.collapseAll : words.expandAll)}</button>`
    + (count > COMPARE_TURNS_MAX && !compareAllTurnsShown ? `<button type="button" class="cmp-mini" data-compare-all-turns data-focus-key="all-turns" data-focus-next="turns">${escapeHtml(words.showAllTurns(count))}</button>` : '');
  return compareCardHtml(escapeHtml(words.turnsTitle), escapeHtml(words.turnsHint) + buttons, compareGridHtml(sessions.length, rows), 'turns');
}

// A menu of the sessions in the list that are not compared yet, narrowed by folder, agent and model (the sessions
// list's range and search narrow it too). Sessions in the baseline's folder come first: the same task run again.
/**
 * @param {'cwd' | 'agent' | 'model'} field
 * @param {string} label
 * @param {string[]} values
 * @param {(value: string) => string} nameOf
 */
function comparePickerFilterHtml(field, label, values, nameOf) {
  if (values.length < 2 && !comparePickerFilter[field]) return '';
  const options = values.map(value => `<option value="${escapeHtml(value)}"${comparePickerFilter[field] === value ? ' selected' : ''}>${escapeHtml(nameOf(value))}</option>`).join('');
  return `<label class="cmp-filter">${escapeHtml(label)} <select data-compare-filter="${field}"><option value="">${escapeHtml(TEXT.compare.anyValue)}</option>${options}</select></label>`;
}

function comparePickerHtml() {
  const words = TEXT.compare;
  const all = visibleSessions().filter(session => compareSlotOf(session.id) < 0);
  if (!all.length) return '';
  /** @param {(session: DashboardSession) => string | null | undefined} pick */
  const distinct = pick => /** @type {string[]} */ ([...new Set(all.map(pick).filter(Boolean))]).sort((a, b) => String(a).localeCompare(String(b)));
  const filters = comparePickerFilterHtml('cwd', words.filterFolder, distinct(session => session.cwd), baseName)
    + comparePickerFilterHtml('agent', words.filterAgent, distinct(session => session.agent || DEFAULT_AGENT), agentName)
    + comparePickerFilterHtml('model', words.filterModel, distinct(session => session.model), String);
  const candidates = comparePickerCandidates(all);
  /** @param {DashboardSession} session */
  const optionHtml = session => `<option value="${escapeHtml(session.id)}">${escapeHtml(shorten(sessionName(session), 70))} · ${escapeHtml(agentShortName(session.agent))}${session.model ? ' · ' + escapeHtml(session.model) : ''}${session.cwd ? ' · ' + escapeHtml(baseName(session.cwd)) : ''}</option>`;
  const baseFolder = comparedSessions()[0]?.cwd;
  const same = baseFolder ? candidates.filter(session => session.cwd === baseFolder) : [];
  const options = same.length && same.length < candidates.length
    ? `<optgroup label="${escapeHtml(words.sameFolder)}">${same.map(optionHtml).join('')}</optgroup><optgroup label="${escapeHtml(words.otherFolders)}">${candidates.filter(session => session.cwd !== baseFolder).map(optionHtml).join('')}</optgroup>`
    : candidates.map(optionHtml).join('');
  const menu = candidates.length
    ? `<select data-compare-add aria-label="${escapeHtml(words.add)}"><option value="">${escapeHtml(words.add)}</option>${options}</select>`
    : `<span class="muted">${escapeHtml(words.noneMatch)}</span>`;
  return `<div class="cmp-add">${iconSvg('compare')}${menu}${filters}</div>`;
}

function compareViewHtml() {
  const sessions = comparedSessions();
  const measures = sessions.map(session => compareMeasureOf(session.id));
  const picker = sessions.length < COMPARE_MAX ? comparePickerHtml() : '';
  if (!sessions.length) return `<div class="cmp">${compareHeadingHtml(sessions, measures, picker)}<div class="cmp-empty">${escapeHtml(TEXT.compare.empty)}</div></div>`;
  const columns = compareGridHtml(sessions.length, '<div class="cmp-l"></div>' + sessions.map(compareColumnHtml).join(''));
  const addAnother = sessions.length === 1 ? `<p class="muted cmp-another">${escapeHtml(TEXT.compare.addAnother)}</p>` : '';
  const shown = compareTab === 'answers' ? compareAnswersHtml(sessions, measures)
    : compareTab === 'steps' ? compareTurnsHtml(sessions, measures)
    : compareTab === 'changes' ? compareChangesHtml(sessions)
      : compareDifferencesHtml(sessions, measures) + compareSetupHtml(sessions, measures) + compareNumbersHtml(sessions, measures) + compareLeftHtml(sessions, measures) + compareToolMixHtml(sessions, measures) + compareToolsHtml(sessions, measures) + compareFilesHtml(sessions, measures);
  // the sessions' cards sit at the foot of the header, and stay at the top while the rest scrolls under them, so every
  // value can be told whose it is (compare/controls.js keeps the header's top above them)
  const heading = compareHeadingHtml(sessions, measures, `${picker}<div class="cmp-pinned">${columns}${addAnother}</div>`);
  return `<div class="cmp">${heading}<div class="cmp-cards" id="compare-panel" role="tabpanel" aria-labelledby="compare-tab-${compareTab}">${shown}</div>${compareDrillHtml(sessions, measures)}</div>`;
}
