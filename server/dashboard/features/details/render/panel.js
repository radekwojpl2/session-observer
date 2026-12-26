'use strict';
// Session Observer dashboard — the Details panel: the selected turn's prompt, reply and event list.

// what each model step wrote, by message id: written text wins over thinking
/**
 * @param {DashboardTurn} turn
 * @param {Map<string, DashboardEvent>} stepsByMessage
 */
function textsByMessage(turn, stepsByMessage) {
  const written = new Map();
  for (const event of turn.events) {
    if (event.event !== 'ModelText' || !stepsByMessage.has(event.data?.msg_id)) continue;
    const messageId = event.data.msg_id, isThinking = event.data.kind === 'thinking';
    const text = (isThinking ? TEXT.thinking + ': ' : '') + event.data.text, earlier = written.get(messageId);
    if (!earlier) written.set(messageId, { text, isThinking });
    else if (earlier.isThinking && !isThinking) written.set(messageId, { text, isThinking: false });
    else if (earlier.isThinking === isThinking) written.set(messageId, { text: earlier.text + ' ' + text, isThinking });
  }
  return written;
}

// The rows of the event list. A finished tool call is one row, built from its result (PostToolUse) but placed where
// the call started, so the list keeps the order things began in (as the Route and the Chat do). One API response is a
// ModelStep plus a ModelText per text block: they are one row (the step's card lists the text).
/** @param {DashboardTurn} turn */
function eventRowsOfTurn(turn) {
  const resultsByToolUse = new Map(turn.events.filter(event => isToolResult(event) && event.data?.tool_use_id).map(event => [event.data.tool_use_id, event]));
  const startedToolUses = new Set(turn.events.filter(event => event.event === 'PreToolUse' && event.data?.tool_use_id).map(event => event.data.tool_use_id));
  const stepsByMessage = /** @type {Map<string, DashboardEvent>} */ (new Map(turn.events.filter(event => event.event === 'ModelStep' && event.data?.msg_id).map(event => [event.data.msg_id, event])));
  const writtenByMessage = textsByMessage(turn, stepsByMessage);
  const running = isTurnRunning(turn), filtersOn = anyFilterActive(), besideContext = state.view === 'context';

  /** @param {DashboardEvent} event */
  const isOwnRow = event => !(isToolResult(event) && startedToolUses.has(event.data?.tool_use_id))
    && !HIDDEN_IN_EVENT_LIST.has(event.event)
    && !(event.event === 'Stop' && turn.answer)
    && !(event.event === 'ModelText' && stepsByMessage.has(event.data?.msg_id));

  return turn.events.filter(isOwnRow).map(event => {
    const result = event.event === 'PreToolUse' ? resultsByToolUse.get(event.data?.tool_use_id) : null;
    const shown = result || event;
    const isRunning = running && event.event === 'PreToolUse' && !result;
    const open = state.openEventSeqs.has(shown.seq) || state.openEventSeqs.has(event.seq);
    const row = eventRowHtml(shown, isRunning, {
      duration: true, ts: event.ts,
      detail: event.event === 'PreToolUse' ? describeEvent(event)[1] : null, // a tool row says what was called; its result is in the card
      written: event.event === 'ModelStep' ? writtenByMessage.get(event.data?.msg_id)?.text : null,
    });
    // beside the Context view a row click shows its message there; the arrow only opens and closes the row
    const header = besideContext
      ? `<div class="erh"><button class="etog" title="${escapeHtml(open ? TEXT.collapse : TEXT.expand)}" aria-expanded="${open}">${open ? '▾' : '▸'}</button>${row}</div>` : row;
    const matches = filtersOn && (eventMatchesFilters(event) || eventMatchesFilters(shown));
    return `<div class="erow ${open ? 'open' : ''} ${matches ? 'hit' : ''}" id="ev-${shown.seq}" data-pre="${event.seq}">${header}${open ? eventCardFor(shown, turn) : ''}</div>`;
  });
}

/** @param {DashboardTurn} turn */
function turnStateWord(turn) {
  if (isTurnRunning(turn)) return TEXT.running;
  if (turn.failed) return TEXT.failedLc;
  return turn.done ? TEXT.event.done : TEXT.unfinished;
}

// the turn's state as the colour of the dot before its title
/** @param {DashboardTurn} turn */
function turnStateClass(turn) {
  if (isTurnRunning(turn)) {
    const session = state.sessions.get(turn.sessionId);
    return session && waitsOf(session).length ? 'need' : 'run';
  }
  if (turn.failed || turn.problemCount) return 'fail';
  return turn.done ? 'done' : 'open';
}

const CLOSE_ICON = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>';

// the panel's heading row: a small grey "Details" and round icon buttons (close the turn, widen, hide)
/** @param {DashboardTurn | null} turn */
const detailsHeadingHtml = turn => `<div class="dh"><h2>${escapeHtml(TEXT.details)}</h2><span class="dbtns">`
  + (turn ? `<button id="closeTurn" class="dico" title="${escapeHtml(TEXT.closeTitle)}" aria-label="${escapeHtml(TEXT.closeTitle)}">${CLOSE_ICON}</button>` : '')
  + `${detailSizeButtonsHtml()}</span></div>`;

// the turn's title with a dot for its state, what it did under it, then Previous / Next turn as two pills
/** @param {DashboardTurn} turn */
function detailsHeaderHtml(turn) {
  const session = state.sessions.get(turn.sessionId);
  const duration = Date.parse(turn.end) - Date.parse(turn.start);
  const number = allTurns.filter(other => other.sessionId === turn.sessionId).indexOf(turn) + 1;
  const problems = turn.problemCount ? ` · <span class="err">${escapeHtml(countOf(turn.problemCount, 'problem'))}</span>` : '';
  return `${detailsHeadingHtml(turn)}
    <div class="dtitle"><span class="ddot ${turnStateClass(turn)}"></span><div class="dtitle-text"><div class="dtitle-name">${escapeHtml(number > 0 ? TEXT.turnN(number) : TEXT.turn)} · ${formatTime(turn.start)}</div>
    <p class="lead">${escapeHtml(baseName(session?.cwd))} · ${escapeHtml(turnStateWord(turn))} · ${formatDuration(duration)} · ${escapeHtml(countOf(turn.stepCount, 'modelStep'))} · ${escapeHtml(countOf(turn.toolCount, 'toolCall'))} (${formatDuration(turn.toolMs)}) · ${escapeHtml(TEXT.outTokens(formatCompactNumber(turn.outputTokens)))}${problems}</p></div></div>
    <div class="dnav"><button id="prevTurn" title="${escapeHtml(TEXT.prevTitle)}">${escapeHtml(TEXT.prevTurn)}</button><button id="nextTurn" title="${escapeHtml(TEXT.nextTitle)}">${escapeHtml(TEXT.nextTurn)}</button></div>`;
}

// the boxes opened inside event cards (raw payload, hook events), as "<row id>:<index>": live updates redraw the panel,
// and these stay open
/** @type {(panel: HTMLElement) => string[]} */
const openCardBoxes = panel => [...panel.querySelectorAll('.erow')].flatMap(row =>
  [...row.querySelectorAll('details:not(.dsec)')].map((box, index) => (/** @type {HTMLDetailsElement} */ (box).open ? `${row.id}:${index}` : '')).filter(Boolean));

/**
 * @param {HTMLElement} panel
 * @param {string[]} keys
 */
function reopenCardBoxes(panel, keys) {
  for (const key of keys) {
    const split = key.lastIndexOf(':');
    const box = elementById(key.slice(0, split))?.querySelectorAll('details:not(.dsec)')[Number(key.slice(split + 1))];
    if (box) /** @type {HTMLDetailsElement} */ (box).open = true;
  }
}

// with no turn picked: the turns the views show, the latest first, to pick one from
const DETAIL_TURNS_MAX = 60;
function detailTurnsHtml() {
  const turns = allTurns.filter(turnMatchesFilters).slice(-DETAIL_TURNS_MAX).reverse();
  if (!turns.length) return `<p class="muted dpick">${escapeHtml(TEXT.noTurnsMatch)}</p>`;
  const numbers = new Map(), counted = new Map(); // a turn's number is within its session
  for (const turn of allTurns) {
    counted.set(turn.sessionId, (counted.get(turn.sessionId) || 0) + 1);
    numbers.set(turn, counted.get(turn.sessionId));
  }
  const rows = turns.map(turn => {
    const running = isTurnRunning(turn), took = (running ? Date.now() : Date.parse(turn.end)) - Date.parse(turn.start);
    const project = hasOneSession() ? '' : baseName(state.sessions.get(turn.sessionId)?.cwd);
    const facts = [project, formatTime(turn.start), running ? turnStateClass(turn) === 'need' ? TEXT.sessionState.needsYou : TEXT.running : formatDuration(took), countOf(turn.toolCount, 'tool')].filter(Boolean).map(escapeHtml).join(' · ');
    return `<button type="button" class="dturn" data-dturn="${escapeHtml(turn.key)}"><span class="ddot ${turnStateClass(turn)}"></span>`
      + `<span class="dturn-name">${escapeHtml(turnNameOf(turn) || shorten(stripTags(turn.prompt ?? preludeTitle(turn)), 160))}</span><span class="dturn-n">${numbers.get(turn)}</span>`
      + `<span class="dturn-facts">${facts}${turn.problemCount ? ` · <span class="err">${escapeHtml(countOf(turn.problemCount, 'problem'))}</span>` : ''}</span></button>`;
  });
  return `<div class="dturns" role="group" aria-label="${escapeHtml(TEXT.turns)}">${rows.join('')}</div><p class="muted dpick">${TEXT.pickTurn}</p>`;
}

function renderDetails() {
  const panel = elementById('detail'), scrollTop = panel.scrollTop, openBoxes = openCardBoxes(panel);
  const turn = selectedTurn();
  elementById('panels').toggleAttribute('data-no-turn', !turn); // a compact window shows Details only with a turn
  if (!turn) {
    panel.innerHTML = `${detailsHeadingHtml(null)}${detailTurnsHtml()}${colourKeyHtml(turn)}`;
    panel.scrollTop = scrollTop;
    return;
  }
  const rows = eventRowsOfTurn(turn);
  // beside the Context view, the events follow its order (newest first unless switched); elsewhere they read top down
  const besideContext = state.view === 'context', newestFirst = besideContext && contextOrder !== 'old';
  if (newestFirst) rows.reverse();
  const prompt = turn.prompt !== null ? escapeHtml(turn.prompt) : `<span class="muted">${escapeHtml(isBetweenTurns(turn) ? TEXT.betweenTurns : TEXT.noPrompt)}</span>`;
  const eventsTitle = `<span class="dev-t">${escapeHtml(TEXT.events)}${newestFirst ? ' · ' + escapeHtml(TEXT.newestFirst) : ''}</span><span class="dev-h">${escapeHtml(besideContext ? TEXT.eventsCtxHint : TEXT.eventsHint)}</span>`;
  panel.innerHTML = `${detailsHeaderHtml(turn)}
    ${detailSectionHtml('prompt', escapeHtml(TEXT.prompt), `${turnNameOf(turn) ? `<p class="sum-turn"><span class="sum-mark" aria-hidden="true">✦</span>${escapeHtml(turnNameOf(turn))}</p>` : ''}<div class="q">${prompt}</div>`)}
    ${turn.answer ? detailSectionHtml('reply', escapeHtml(TEXT.reply), `<div class="q ans">${escapeHtml(turn.answer)}</div>`) : ''}
    ${detailSectionHtml('events', eventsTitle, `<div class="elist">${rows.join('')}</div>`)}${colourKeyHtml(turn)}`;
  reopenCardBoxes(panel, openBoxes);
  panel.scrollTop = scrollTop;
  applyHoverHighlights(); // keep the row lit for the chat item / route stop under the mouse
}

/**
 * @param {string} key
 * @param {number | undefined} [seq]
 */
function selectTurn(key, seq) {
  state.selectedTurnKey = key;
  state.openEventSeqs = new Set(seq ? [seq] : []);
  renderDetails();
  renderOverview();
  const panel = elementById('detail');
  const row = seq && detailRowForSeq(seq);
  // scroll only the panel (scrollIntoView would also scroll the page)
  panel.scrollTop = row ? panel.scrollTop + row.getBoundingClientRect().top - panel.getBoundingClientRect().top - panel.clientHeight / 3 : 0;
  announceLinkedTurn(key, seq); // the linked tabs that show this session pick it too (features/linked)
}

function closeSelectedTurn() {
  state.selectedTurnKey = null;
  renderDetails();
  renderOverview();
}

// the previous (-1) or next (+1) turn among those matching the filters
/** @param {number} direction */
function selectAdjacentTurn(direction) {
  const turns = allTurns.filter(turnMatchesFilters);
  if (!turns.length) return;
  const index = turns.findIndex(turn => turn.key === state.selectedTurnKey);
  const next = index < 0 ? (direction > 0 ? 0 : turns.length - 1) : Math.max(0, Math.min(turns.length - 1, index + direction));
  selectTurn(turns[next].key);
}

// the first (-1) or last (+1) turn among those matching the filters
/** @param {number} direction */
function selectEdgeTurn(direction) {
  const turns = allTurns.filter(turnMatchesFilters);
  if (turns.length) selectTurn(turns[direction > 0 ? turns.length - 1 : 0].key);
}

// the turn a clicked event row / chip / stop belongs to, opened at that event
/** @param {number} seq */
function selectTurnOfSeq(seq) {
  const turn = turnBySeq.get(seq);
  if (turn) selectTurn(turn.key, seq);
  return !!turn;
}
