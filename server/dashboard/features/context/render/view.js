'use strict';
// Session Observer dashboard — Context view: one session's whole conversation in one scrolling page: every prompt,
// reply, thinking block, tool call with its full input and result, subagent and compaction.
const CONTEXT_REFETCH_MS = 1500;

/**
 * @param {string} attribute
 * @param {string} value
 * @param {boolean} isCurrent
 * @param {string} label
 * @param {string} [extra]
 */
const segmentButton = (attribute, value, isCurrent, label, extra = '') => `<button type="button" ${attribute}="${value}" class="${isCurrent ? 'cur' : ''}" ${extra}>${escapeHtml(label)}</button>`;

// context now: the session's latest model step, and its change from the one before (the subagents' don't count); after
// a compaction it is what the compaction left, until the next step (when the agent says: Claude Code does)
/** @param {SessionContext} data */
function contextNowOf(data) {
  const steps = data.items.filter(item => item.kind === 'step'), lastStep = steps.at(-1);
  const lastCompaction = data.items.findLast(item => item.kind === 'compact');
  const compactedSince = lastCompaction?.postTokens && data.items.lastIndexOf(lastCompaction) > data.items.lastIndexOf(/** @type {SentStep} */ (lastStep));
  return lastCompaction && compactedSince ? contextSizeInfo(/** @type {number} */ (lastCompaction.postTokens), lastStep ? /** @type {number} */ (lastCompaction.postTokens) - lastStep.ctx : null)
    : lastStep ? contextSizeInfo(lastStep.ctx, steps.length > 1 ? lastStep.ctx - /** @type {SentStep} */ (steps.at(-2)).ctx : null) : null;
}

// The view's header, on the band: the agent, model, thinking level and counts; the session's name; and the context
// now, large, of the window, with its change since the last step and a bar (the red mark: where autocompact starts).
/**
 * @param {SessionContext} data
 * @param {ContextViewItem[]} items
 * @param {DashboardSession | null} session
 * @param {(string | null)[]} efforts
 */
function contextHeaderHtml(data, items, session, efforts) {
  const toolCalls = items.filter(item => item.kind === 'call').length;
  const prompts = items.filter(item => item.kind === 'user').length;
  const agent = data.agent || session?.agent;
  const meta = [agentShortName(agent), data.model, ...efforts, countOf(prompts, 'prompt'), countOf(toolCalls, 'toolCall')].filter(Boolean).join(' · ');
  const now = contextNowOf(data);
  let nowHtml = '';
  if (now) {
    const percent = Math.round(now.fraction * 100);
    const buffer = agentKeepsAutocompactBuffer(agent) ? Math.min(AUTOCOMPACT_BUFFER_TOKENS, now.window) : 0;
    const mark = buffer ? `<b class="cxnow-mark" style="left:${(100 * (now.window - buffer) / now.window).toFixed(1)}%" title="${escapeHtml(TEXT.autocompact)}"></b>` : '';
    nowHtml = `<div class="cxnow" title="${escapeHtml(TEXT.ctxNow)}"><span class="cxnow-n">${escapeHtml(formatCompactNumber(now.tokens))}</span>`
      + `<span class="muted">${escapeHtml(TEXT.ctxNowOf(formatCompactNumber(now.window), percent))}</span>`
      + (now.changeText ? `<span class="cxnow-d ${now.tone || ''}">${escapeHtml(TEXT.sinceLastStep(now.changeText))}</span>` : '')
      + `<span class="cxnow-bar"><i style="width:${Math.min(100, now.fraction * 100).toFixed(1)}%"></i>${mark}</span></div>`;
  }
  return `<header class="vhead cxhead"><div class="vhead-main"><div class="vhead-meta">${escapeHtml(meta)}</div>`
    + `<h2 class="vhead-title">${escapeHtml(session ? sessionName(session) : TEXT.views.context)}</h2>${nowHtml}</div></header>`;
}

// the options, as glass segmented controls at the view's foot
/**
 * @param {ContextViewItem[]} items
 * @param {boolean} compacted
 */
function contextOptionsHtml(items, compacted) {
  const bookkeeping = items.filter(item => item.kind === 'attachment' && item.role === 'meta').length;
  return `<div class="cxopts">
    <div class="vseg" role="group">${segmentButton('data-cxm', CONTEXT_RANGE.wholeSession, contextRange === CONTEXT_RANGE.wholeSession, TEXT.wholeSession)}${segmentButton('data-cxm', CONTEXT_RANGE.sinceCompaction, contextRange === CONTEXT_RANGE.sinceCompaction, TEXT.sinceCompaction, compacted ? '' : `disabled title="${escapeHtml(TEXT.notCompacted)}"`)}</div>
    <div class="vseg" role="group" title="${escapeHtml(TEXT.msgOrder)}" aria-label="${escapeHtml(TEXT.msgOrder)}">${segmentButton('data-cxo', 'new', contextOrder !== 'old', TEXT.newestFirstBtn)}${segmentButton('data-cxo', 'old', contextOrder === 'old', TEXT.oldestFirstBtn)}</div>
    <div class="vseg" role="group" title="${escapeHtml(TEXT.turns)}" aria-label="${escapeHtml(TEXT.turns)}">${segmentButton('data-cxx', 'topen', false, TEXT.expandTurns)}${segmentButton('data-cxx', 'tclose', false, TEXT.collapseTurns)}</div>
    <div class="vseg" role="group"><label class="check" title="${escapeHtml(TEXT.bookkeepingTitle)}"><input type="checkbox" data-cxa ${showBookkeeping ? 'checked' : ''}> ${escapeHtml(TEXT.bookkeeping)} (${bookkeeping})</label>${segmentButton('data-cxx', 'open', false, TEXT.expandAll)}${segmentButton('data-cxx', 'close', false, TEXT.collapseAll)}${segmentButton('data-cxx', 'copy', false, TEXT.copy, `title="${escapeHtml(TEXT.copyTitle)}"`)}</div>
  </div>`;
}

// what fills the context before the first prompt, as one tile (only when there is something in it)
/** @param {SessionContext} data */
function contextPreludeTileHtml(data) {
  const prelude = contextPreludeHtml(data, '', true);
  return prelude ? `<section class="vtile cxtile cxpre"><div class="cxtile-h"><b>${escapeHtml(TEXT.beforeFirstPrompt)}</b></div>${prelude}</section>` : '';
}

// `efforts`: the session's thinking levels, shown beside its model
/**
 * @param {SessionContext} data
 * @param {string} searchText
 * @param {(string | null)[]} [efforts]
 * @param {DashboardSession | null} [session]
 */
function contextBodyHtml(data, searchText, efforts = [], session = null) {
  const { items, compacted } = itemsInRange(data);
  const conversation = contextMessagesHtml(items, 'i', searchText);
  const searchNote = searchText ? contextNoteHtml(TEXT.showingMatches(searchText)) : '';
  return `<div class="ctxv"><div class="cxs">${contextHeaderHtml(data, items, session, efforts)}${contextUsageHtml(data, '', efforts)}${contextPreludeTileHtml(data)}${searchNote}${conversation || `<div class="cempty">${escapeHtml(TEXT.nothingYet)}</div>`}</div>${contextOptionsHtml(items, compacted)}</div>`;
}

/**
 * @param {unknown} text
 * @param {DashboardSession} [session]
 */
const contextMessage = (text, session) => viewMessageHtml(text, session && { meta: TEXT.views.context, title: sessionName(session) });

function contextViewHtml() {
  const sessionId = contextSessionId();
  if (!sessionId) return contextMessage(TEXT.pickSession);
  const session = state.sessions.get(sessionId);
  const version = session ? `${session.eventCount}:${session.usage?.turns}:${session.last}:${session.observedContext?.model}:${session.observedContext?.window}` : '';
  const isStale = contextView.version !== version && Date.now() - contextView.fetchedAt > CONTEXT_REFETCH_MS;
  if (contextView.sessionId !== sessionId || isStale) fetchContext(sessionId, version);
  if (contextView.sessionId !== sessionId) return contextMessage(TEXT.readingTranscript, session);
  if (!contextView.data) return contextMessage(contextView.missing ? TEXT.noTranscriptHere(agentName(session?.agent)) : TEXT.cantRead(contextView.error), session);
  const effort = sessionEffortText(session);
  const renderKey = [contextView.fetchedAt, effort, session?.title, contextRange, contextOrder, showBookkeeping, state.searchText, state.selectedTurnKey, allTurns.length,
    [...openContextCards].join(','), [...collapsedContextTurns].join(',')].join('|');
  if (renderKey !== contextView.renderKey) {
    contextView.renderKey = renderKey;
    contextView.html = contextBodyHtml(contextView.data, state.searchText, sessionEfforts(session), session);
  }
  return contextView.html;
}

