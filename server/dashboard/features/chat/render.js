'use strict';
// Session Observer dashboard — Chat view: the conversation as a messenger.
const CHAT_TURNS_MAX = 150;
/** @type {{ turnKey: string | null, atBottom: boolean, top: number }} */
let chatScroll = { turnKey: null, atBottom: true, top: 0 };

// a little markdown for the agent's replies: fenced code, `inline code`, **bold**
/** @param {unknown} source */
function markdownLiteHtml(source) {
  const parts = String(source ?? '').split(/```[\w-]*\n?([\s\S]*?)(?:```|$)/);
  return parts.map((part, index) => {
    const isCode = index % 2 === 1;
    if (isCode) return `<pre>${escapeHtml(part.replace(/\n$/, ''))}</pre>`;
    return escapeHtml(part).replace(/`([^`\n]+)`/g, '<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  }).join('').trim();
}

// A tool chip is written before its result arrives, so it carries two placeholders, filled in once the result is
// known: its state class ("run" / "fail" / nothing) and the result's seq (added to its data-seqs).
/** @param {string | null | undefined} toolUseId */
const chipStatePlaceholder = toolUseId => `__R${toolUseId || ''}__`;
/** @param {string | null | undefined} toolUseId */
const chipResultPlaceholder = toolUseId => `__S${toolUseId || ''}__`;
/** @param {string | null | undefined} toolUseId */
const chipDurationPlaceholder = toolUseId => `__D${toolUseId || ''}__`; // how long it took, once the result is in
/** @param {string} html */
const removeUnfilledPlaceholders = html => html.replace(/__R\S*?__(?=[\s"])/g, '').replace(/__S\S*?__(?=")/g, '').replace(/__D\S*?__(?=<)/g, '');

// the events the chat shows: the main agent's, plus subagents starting and stopping
/** @param {DashboardEvent} event */
const isShownInChat = event => (!event.data?.subagent && event.data?.agent_id == null) || event.event === 'SubagentStart' || event.event === 'SubagentStop';

/** @param {string} sessionId */
function chatSessionHeader(sessionId) {
  const session = state.sessions.get(sessionId);
  const name = stripTags(session?.title) || baseName(session?.cwd) || sessionId.slice(0, 8);
  return `<div class="csess">${escapeHtml(truncateToColumns(name, 60))}</div>`;
}

// a turn starts with a small grey pill: Turn n of m, when, the model and thinking level, tools, subagents, problems
/**
 * @param {DashboardTurn} turn
 * @param {DashboardTurn[] | undefined} sessionTurns
 */
function chatTurnHeader(turn, sessionTurns) {
  const classes = [state.selectedTurnKey === turn.key && 'sel', anyFilterActive() && !turnMatchesFilters(turn) && 'dim'].filter(Boolean).join(' ');
  // the turn's model and thinking level, as badges
  const runAs = modelBadgeHtml(turnModel(turn)) + effortBadgeHtml(turnEffort(turn));
  const index = sessionTurns ? sessionTurns.indexOf(turn) : -1;
  const subagents = turn.events.filter(event => event.event === 'SubagentStart').length;
  const parts = [
    index >= 0 ? escapeHtml(TEXT.turnOf(index + 1, /** @type {DashboardTurn[]} */ (sessionTurns).length)) : '',
    formatTime(turn.start),
    runAs ? `<span class="effs">${runAs}</span>` : '',
    turn.toolCount ? escapeHtml(countOf(turn.toolCount, 'tool')) : '',
    subagents ? escapeHtml(countOf(subagents, 'subagent')) : '',
    turn.problemCount ? `<span class="err">${escapeHtml(countOf(turn.problemCount, 'problem'))}</span>` : '',
  ].filter(Boolean);
  return `<div class="cturn ${classes}" data-tk="${escapeHtml(turn.key)}"><div class="cth" data-key="${escapeHtml(turn.key)}" title="${escapeHtml(TEXT.openTurn)}"><a class="cthp" ${turnLinkAttributes(turn.key, 'chat')}>${parts.join(' · ')}</a></div>`;
}

// a chip: a white pill, its kind as a small tag (the icon and the tool's name), then what it was about and how long it took
/**
 * @param {DashboardEvent} event
 * @param {ChatChip} options
 */
const chipHtml = (event, { classes = '', seqs = event.seq, color, icon, kind, body, took = '' }) =>
  `<span class="ctool${classes ? ' ' + classes : ''}" data-seq="${event.seq}" data-seqs="${seqs}"${color ? ` style="--c:var(--s-${color})"` : ''} title="${eventTooltip(event)}">`
  + `<span class="ck">${icon}<b>${kind}</b></span><span class="ca">${body}</span><span class="cms">${took}</span></span>`;

/** @param {DashboardEvent} event */
function toolCallChip(event) {
  const data = event.data || {}, group = toolGroupOfEvent(event) || 'other';
  const argument = group === 'files' ? baseName(String(toolArgument(data) || '')) : shorten(toolArgument(data), 60);
  return chipHtml(event, {
    classes: chipStatePlaceholder(data.tool_use_id),
    seqs: `${event.seq}${chipResultPlaceholder(data.tool_use_id)}`,
    color: group,
    icon: eventIconHtml(event, group),
    kind: escapeHtml(toolDisplayName(data.tool_name)),
    body: escapeHtml(truncateToColumns(argument, 40)),
    took: chipDurationPlaceholder(data.tool_use_id),
  });
}

/**
 * @param {DashboardEvent} event
 * @param {string} word
 */
const subagentChip = (event, word) => chipHtml(event, {
  classes: 'sub', color: 'agents', icon: iconSvg('agents'),
  kind: escapeHtml(event.data?.agent_type || TEXT.subagentLc), body: escapeHtml(word),
});

// a compaction, from its PreCompact and PostCompact (an agent may send only one): when, why, from how many tokens; the
// summary the agent kept, when it sends it, on hover. running: no PostCompact yet, and the session is live.
/**
 * @param {DashboardEvent | null} pre
 * @param {DashboardEvent | null} post
 * @param {boolean} [running]
 */
function chatCompactionHtml(pre, post, running = false) {
  const event = /** @type {DashboardEvent} */ (post || pre), data = { ...pre?.data, ...post?.data };
  const details = (data.trigger ? ` (${escapeHtml(data.trigger)})` : '') + (data.tokens_before ? ' ' + escapeHtml(TEXT.atTokens(formatCompactNumber(data.tokens_before))) : '');
  const seqs = [pre?.seq, post?.seq].filter(seq => seq != null).join(' ');
  const summary = data.compact_summary ? ` title="${escapeHtml(shorten(data.compact_summary, TOOLTIP_PREVIEW_MAX))}"` : '';
  const label = running ? `<span class="dot busy"></span>${escapeHtml(TEXT.event.compacting)}` : escapeHtml(TEXT.compacted);
  return `<div class="ccomp" data-seq="${event.seq}" data-seqs="${seqs}"${summary}>${iconSvg('context')} ${label}${details}${bubbleTime(event.ts)}</div>`;
}

/**
 * @param {string} ts
 * @param {string | undefined} [who]
 */
const bubbleTime = (ts, who) => `<span class="bt">${who ? escapeHtml(who) + ' · ' : ''}${formatTime(ts)}</span>`;

// One turn as bubbles and chips, added to chat.html. A text bubble belongs to the model step it came from: hovering /
// clicking it reaches that step's row in Details. A tool result can come in a later turn (a background command): its
// placeholders are filled in the whole chat written so far.
/**
 * @param {{ html: string }} chat
 * @param {DashboardTurn} turn
 * @param {DashboardTurn[] | undefined} sessionTurns
 */
function addChatTurn(chat, turn, sessionTurns) {
  const stepSeqByMessage = new Map(turn.events.filter(event => event.event === 'ModelStep' && event.data?.msg_id).map(event => [event.data.msg_id, event.seq]));
  /** @param {DashboardEvent} event */
  const seqsOfText = event => [event.seq, stepSeqByMessage.get(event.data?.msg_id)].filter(seq => seq != null).join(' ');
  /** @type {Set<string>} */
  const runningToolIds = new Set();
  let /** @type {string[]} */ chips = [], modelSaidSomething = false;
  let /** @type {DashboardEvent | null} */ stopEvent = null, /** @type {DashboardEvent | null} */ compactionStart = null;
  chat.html += chatTurnHeader(turn, sessionTurns);

  const flushChips = () => {
    if (chips.length) chat.html += `<div class="ctools">${chips.join('')}</div>`;
    chips = [];
  };
  // fill a placeholder in the chips not yet written out and in the chat already written
  /**
   * @param {string} placeholder
   * @param {string} value
   */
  const fill = (placeholder, value) => {
    chips = chips.map(chip => chip.replace(placeholder, value));
    chat.html = chat.html.replace(placeholder, value);
  };

  for (const event of turn.events.filter(isShownInChat)) {
    const data = event.data || {};
    switch (event.event) {
      case 'UserPromptSubmit':
        flushChips();
        chat.html += `<div class="bub me" data-seq="${event.seq}" data-seqs="${event.seq}">${escapeHtml(data.prompt)}${bubbleTime(event.ts, TEXT.groups.you)}</div>`;
        break;
      case 'ModelText': {
        const text = String(data.text || '').trim();
        if (!text) break;
        flushChips();
        const seqAttributes = `data-seq="${stepSeqByMessage.get(data.msg_id) ?? event.seq}" data-seqs="${seqsOfText(event)}"`;
        if (data.kind === 'thinking') {
          // a small outlined pill, one line; the whole text on hover, and in Details
          chat.html += `<div class="bub think" data-label="${escapeHtml(TEXT.event.thinking)}" title="${escapeHtml(shorten(text, TOOLTIP_PREVIEW_MAX))}" ${seqAttributes}>${escapeHtml(text)}</div>`;
        } else {
          modelSaidSomething = true;
          chat.html += `<div class="bub ai ${agentClass(event)}" data-agent-name="${escapeHtml(agentShortName(agentOfEvent(event)))}" ${seqAttributes}>${markdownLiteHtml(text)}${bubbleTime(event.ts)}</div>`;
        }
        break;
      }
      case 'PreToolUse':
        chips.push(toolCallChip(event));
        if (data.tool_use_id) runningToolIds.add(data.tool_use_id);
        break;
      case 'PostToolUse': case 'PostToolUseFailure':
        if (data.tool_use_id) {
          runningToolIds.delete(data.tool_use_id);
          fill(chipResultPlaceholder(data.tool_use_id), ' ' + event.seq);
          fill(chipDurationPlaceholder(data.tool_use_id), event.duration_ms != null ? escapeHtml(formatDuration(event.duration_ms)) : '');
        }
        if (event.event === 'PostToolUseFailure') fill(`__R${data.tool_use_id}__`, 'fail');
        break;
      case 'SubagentStart': chips.push(subagentChip(event, TEXT.event.started)); break;
      case 'SubagentStop': chips.push(subagentChip(event, TEXT.event.done)); break;
      case 'PermissionDenied':
        chips.push(chipHtml(event, { classes: 'fail', icon: iconSvg('you'), kind: escapeHtml(TEXT.event.deniedLc), body: escapeHtml(toolDisplayName(data.tool_name)) }));
        break;
      case 'PreCompact':
        if (turn.abandonedCompactions?.has(event.seq)) break; // no compaction came of it
        flushChips();
        compactionStart = event;
        break;
      case 'PostCompact':
        flushChips();
        chat.html += chatCompactionHtml(compactionStart, event);
        compactionStart = null;
        break;
      case 'Stop': case 'StopFailure': stopEvent = event; break;
    }
  }
  flushChips();
  if (compactionStart) chat.html += chatCompactionHtml(compactionStart, null, isCompactionRunning(turn));
  chat.html += finalReplyBubble(stopEvent, modelSaidSomething, turn.sessionId);
  if (!stopEvent && isTurnRunning(turn)) {
    chat.html += `<div class="ctyping"><span class="dot busy"></span>${escapeHtml(TEXT.agentWorking(agentName(agentOfSession(turn.sessionId))))}</div>`;
  }
  chat.html += '</div>';
  // tool chips still open are running; the rest are plain
  for (const toolUseId of runningToolIds) chat.html = chat.html.replace(chipStatePlaceholder(toolUseId), 'run');
}

// the hook's final message, when the transcript text never arrived; the error a turn ended with, always (with Explain)
/**
 * @param {DashboardEvent | null} stopEvent
 * @param {boolean} modelSaidSomething
 * @param {string} sessionId
 */
function finalReplyBubble(stopEvent, modelSaidSomething, sessionId) {
  const failed = stopEvent?.event === 'StopFailure';
  if (!stopEvent || (modelSaidSomething && !failed)) return '';
  if (!stopEvent.data?.last_assistant_message && !failed) return '';
  const text = stopEvent.data?.last_assistant_message || errorText(stopEvent.data?.error) || TEXT.event.turnFailedLc;
  const explainError = failed ? `<div class="bub-x">${explainButtonHtml(sessionId, stopEvent.seq)}</div>` : '';
  return `<div class="bub ai ${agentClass(stopEvent)} ${failed ? 'fail' : ''}" data-agent-name="${escapeHtml(agentShortName(agentOfEvent(stopEvent)))}" data-seq="${stopEvent.seq}" data-seqs="${stopEvent.seq}">${markdownLiteHtml(text)}${explainError}${bubbleTime(stopEvent.ts)}</div>${failed ? explanationAtHtml(sessionId, stopEvent.seq) : ''}`;
}

// the view's header, on the band: the agent, model and thinking level, how many turns, tools and problems; the session's
// title (or All activity, for every session)
/** @param {DashboardTurn[]} turns */
function chatHeaderHtml(turns) {
  const sessionIds = [...new Set(turns.map(turn => turn.sessionId))];
  const single = sessionIds.length === 1 && state.scope !== ALL_SESSIONS;
  const session = single ? state.sessions.get(sessionIds[0]) : null;
  const latest = turns[turns.length - 1];
  const modelName = single ? String(turnModel(latest) || session?.model || '').replace(/^claude-/, '') : '';
  const effort = single ? turnEffort(latest) : '';
  const tools = turns.reduce((sum, turn) => sum + (turn.toolCount || 0), 0);
  const problems = turns.reduce((sum, turn) => sum + (turn.problemCount || 0), 0);
  const meta = [single ? agentName(agentOfSession(sessionIds[0])) : '', modelName, effort ? effortLevelName(effort) : '',
    countOf(turns.length, 'turn'), countOf(tools, 'tool')].filter(Boolean).map(escapeHtml);
  if (problems) meta.push(`<span class="err">${escapeHtml(countOf(problems, 'problem'))}</span>`);
  const title = session ? stripTags(sessionName(session)) || baseName(session.cwd) : TEXT.allActivity;
  return `<header class="vhead chead"><div class="vhead-main"><div class="vhead-meta">${meta.join(' · ')}</div><h2 class="vhead-title">${escapeHtml(title)}</h2></div></header>`;
}

function chatViewHtml() {
  const showsSessionNames = state.scope === ALL_SESSIONS;
  const turns = allTurns.slice(-CHAT_TURNS_MAX);
  if (!turns.length) return `<div class="chatv"><div class="chat"><div class="cempty">${TEXT.noConversation}</div></div></div>`;
  // each session's turns, to number a turn within its session
  /** @type {Map<string, DashboardTurn[]>} */
  const turnsBySession = new Map();
  for (const turn of allTurns) {
    if (!turnsBySession.has(turn.sessionId)) turnsBySession.set(turn.sessionId, []);
    turnsBySession.get(turn.sessionId)?.push(turn);
  }
  const chat = { html: '<div class="chat">' };
  let lastSessionId = null;
  for (const turn of turns) {
    if (showsSessionNames && turn.sessionId !== lastSessionId) chat.html += chatSessionHeader(turn.sessionId);
    lastSessionId = turn.sessionId;
    addChatTurn(chat, turn, turnsBySession.get(turn.sessionId));
  }
  return `<div class="chatv">${chatHeaderHtml(turns)}${removeUnfilledPlaceholders(chat.html)}</div></div>`;
}
