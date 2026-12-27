'use strict';
// Session Observer dashboard — Analyze view: prompts that give the selected session's JSON export to an agent to
// analyse — the whole session, the turns around a compaction, or one turn — and the reports the agents send back.
// The page reads as three steps: pick a card, copy its prompt into an agent, and its report opens here. Each card says
// where its report stands (none yet, on its way, ready); a report opens in place of the prompts.
/**
 * @param {unknown} text
 * @param {DashboardSession} [session]
 */
const analyzeMessage = (text, session) => viewMessageHtml(text, session && { meta: TEXT.views.analyze, title: sessionName(session) });
/** @param {AnalyzeReport} report */
const reportTimeHtml = report => `<span class="muted" title="${escapeHtml(formatTime(report.savedAt))}">${escapeHtml(formatAgo(report.savedAt))}</span>`;
const newPillHtml = () => `<span class="newpill">${escapeHtml(TEXT.analyze.reportNew)}</span>`;

// what a card's report has come to: none yet, on its way (its prompt was copied), or ready to open
/**
 * @param {string} sessionId
 * @param {string} kind
 */
function analyzeStatusHtml(sessionId, kind) {
  const { status, report } = reportStatus(sessionId, kind);
  if (status === 'waiting') return `<div class="anstat wait" role="status"><span class="dot busy"></span>${escapeHtml(TEXT.analyze.waiting)}</div>`;
  if (status === 'none') return `<div class="anstat muted">${escapeHtml(TEXT.analyze.noReportYet)}</div>`;
  return `<button class="anstat ready" type="button" data-anr-open="${escapeHtml(kind)}"><span class="anok" aria-hidden="true">✓</span>`
    + `<b>${escapeHtml(TEXT.analyze.reportReady)}</b>${isReportNew(sessionId, /** @type {AnalyzeReport} */ (report)) ? newPillHtml() : ''}${reportTimeHtml(/** @type {AnalyzeReport} */ (report))}`
    + `<span class="grow"></span><span class="anopen">${escapeHtml(TEXT.analyze.reportOpen)} →</span></button>`;
}

// One prompt as a card: what it is for, its picker, Copy, and its report's status. The prompt itself is in the card,
// hidden (Copy takes it from there); Show prompt shows it under the cards. data-anp names the card for the controls;
// reportKind is the report its prompt asks for.
/**
 * @param {string} sessionId
 * @param {string} card
 * @param {AnalyzeCard} options
 */
function analyzePromptHtml(sessionId, card, { title, about, prompt = null, picker = '', note = '', reportKind = null }) {
  const shown = analyzePromptShown === card;
  const copied = Date.now() - copiedAt(sessionId, /** @type {string} */ (reportKind)) < ANALYZE_COPIED_MS;
  const body = prompt === null ? `<p class="cxnote muted">${escapeHtml(note)}</p>` : `${picker ? `<div class="anpick">${picker}</div>` : ''}${note ? `<p class="cxnote muted">${escapeHtml(note)}</p>` : ''}
    <div class="anact"><button class="anprimary vbtn-primary" type="button" data-anc="${card}" data-report-kind="${escapeHtml(reportKind)}">${escapeHtml(copied ? TEXT.copied : TEXT.analyze.copyPrompt)}</button>
      <button class="anshow" type="button" data-anshow="${card}" aria-expanded="${shown}">${escapeHtml(shown ? TEXT.analyze.hidePrompt : TEXT.analyze.showPrompt)}</button></div>
    ${analyzeStatusHtml(sessionId, /** @type {string} */ (reportKind))}
    <pre class="anpre" data-anpre="${card}" hidden>${escapeHtml(prompt)}</pre>`;
  return `<section class="vtile anc${shown ? ' shown' : ''}${prompt === null ? ' off' : ''}" data-anp="${card}">
    <div class="anabout"><h3>${escapeHtml(title)}</h3><p class="muted">${escapeHtml(about)}</p></div>${body}</section>`;
}

/** @param {unknown} tokens */
const tokensText = tokens => (Number.isFinite(tokens) ? formatCompactNumber(/** @type {number} */ (tokens)) : '?');

/** @param {AnalyzedCompaction} compaction */
function compactionOptionText(compaction) {
  const tokens = Number.isFinite(compaction.tokensBefore) || Number.isFinite(compaction.contextTokensAfter)
    ? ` · ${tokensText(compaction.tokensBefore)} → ${tokensText(compaction.contextTokensAfter)}` : '';
  const turns = TEXT.analyze.turnsAround(compaction.turnBefore, compaction.turnAfter ?? compaction.turnBefore);
  return `#${compaction.index}${compaction.startTime ? ` · ${formatTime(compaction.startTime)}` : ''}${compaction.trigger ? ` · ${compaction.trigger}` : ''}${tokens} · ${turns}`;
}

// a report already there is marked in the picker: ✓
/**
 * @param {string} sessionId
 * @param {string} kind
 */
const reportMark = (sessionId, kind) => (reportOf(sessionId, kind) ? ' ✓' : '');

// The compaction card: when the session should have compacted (picked: null, the picker's 0), or the turns around one
// of its compactions. A session never compacted gets the first, with a note saying so.
/**
 * @param {string} sessionId
 * @param {PickedCompaction | null} picked
 * @param {AnalyzeProfile | null} profile
 */
const compactionCardPrompt = (sessionId, picked, profile) => (picked ? ANALYZE_PROMPTS.compaction(sessionId, picked.index, profile) : ANALYZE_PROMPTS.context(sessionId, profile));
/** @param {PickedCompaction | null} picked */
const compactionCardKind = picked => (picked ? `compaction-${picked.index}` : 'context');

/**
 * @param {string} sessionId
 * @param {AnalyzedCompaction[]} compactions
 * @param {PickedCompaction | null} picked
 * @param {number} turns
 * @param {string | null} prompt
 */
function analyzeCompactionHtml(sessionId, compactions, picked, turns, prompt) {
  const card = { title: TEXT.analyze.compactionCard, about: TEXT.analyze.compactionAbout };
  if (!turns) return analyzePromptHtml(sessionId, 'compaction', { ...card, note: TEXT.analyze.noTurns });
  const options = [`<option value="0"${picked ? '' : ' selected'}>${escapeHtml(TEXT.analyze.contextTitle + reportMark(sessionId, 'context'))}</option>`,
    ...compactions.map(compaction => `<option value="${compaction.index}"${compaction === picked ? ' selected' : ''}>${escapeHtml(compactionOptionText(compaction) + reportMark(sessionId, `compaction-${compaction.index}`))}</option>`)];
  const picker = `<select data-ans="compaction" aria-label="${escapeHtml(card.title)}">${options.join('')}</select>`;
  return analyzePromptHtml(sessionId, 'compaction', { ...card, prompt, picker,
    note: compactions.length ? '' : TEXT.analyze.noCompactions, reportKind: compactionCardKind(picked) });
}

/**
 * @param {string} sessionId
 * @param {number} turns
 * @param {number} picked
 * @param {string | null} prompt
 */
function analyzeTurnHtml(sessionId, turns, picked, prompt) {
  const card = { title: TEXT.analyze.turnTitle, about: TEXT.analyze.turnAbout };
  if (!turns) return analyzePromptHtml(sessionId, 'turn', { ...card, note: TEXT.analyze.noTurns });
  const options = Array.from({ length: turns }, (_, index) => index + 1).reverse()
    .map(turn => `<option value="${turn}"${turn === picked ? ' selected' : ''}>${escapeHtml(TEXT.analyze.turnOption(turn) + reportMark(sessionId, `turn-${turn}`))}</option>`).join('');
  const picker = `<select data-ans="turn" aria-label="${escapeHtml(card.title)}">${options}</select>`;
  return analyzePromptHtml(sessionId, 'turn', { ...card, prompt, picker, reportKind: `turn-${picked}` });
}

// the prompt Show prompt asked for, in full, under the cards (pickAnalyzeChoice keeps it in step with its card)
/** @param {{ card: string, title: string, prompt: string | null }[]} cards */
function analyzeShownPromptHtml(cards) {
  const card = cards.find(shown => shown.card === analyzePromptShown);
  if (!card?.prompt) return '';
  return `<section class="vtile anshown"><div class="anh"><h3>${escapeHtml(card.title)}</h3><span class="grow"></span>
      <button type="button" class="anshow" data-anshow="${card.card}">${escapeHtml(TEXT.analyze.hidePrompt)}</button></div>
    <pre class="anpre" data-anpre="${card.card}">${escapeHtml(card.prompt)}</pre></section>`;
}

// how the view works, as three numbered steps, in a tile with the notes under them
function analyzeStepsHtml() {
  const steps = [TEXT.analyze.stepPick, TEXT.analyze.stepCopy, TEXT.analyze.stepReport];
  return `<section class="vtile ansteps-tile"><ol class="ansteps">${steps.map((step, index) => `<li><span class="ansn">${index + 1}</span><span>${escapeHtml(step)}</span></li>`).join('')}</ol>`
    + `<p class="cxnote muted">${escapeHtml(TEXT.analyze.intro)}</p>${isRemoteDashboard() ? `<p class="cxnote">${escapeHtml(TEXT.analyze.remote)}</p>` : ''}</section>`;
}

// each card's prompt, with the selected preference profile (preferences/model.js); null for a card that has none yet
/**
 * @param {string} sessionId
 * @param {AnalyzedSession} data
 */
function analyzeCardPrompts(sessionId, data) {
  const { compaction, turn } = analyzeChoiceFor(sessionId, data);
  const profile = selectedProfile();
  return {
    session: ANALYZE_PROMPTS.session(sessionId, profile),
    compaction: data.turns ? compactionCardPrompt(sessionId, compaction, profile) : null,
    turn: data.turns ? ANALYZE_PROMPTS.turn(sessionId, turn, profile) : null,
  };
}

/**
 * @param {string} sessionId
 * @param {AnalyzedSession} data
 */
function analyzeBodyHtml(sessionId, data) {
  const { compaction, turn } = analyzeChoiceFor(sessionId, data);
  const prompts = analyzeCardPrompts(sessionId, data);
  const stats = [countOf(data.turns || 0, 'turn'), countOf(data.toolCalls || 0, 'toolCall'), countOf(data.failures || 0, 'problem')];
  if (Number.isFinite(data.costUsd)) stats.push(formatUsd(/** @type {number} */ (data.costUsd)));
  const compactions = data.compactions || [];
  const cards = [
    { card: 'session', title: TEXT.analyze.wholeTitle, prompt: prompts.session,
      html: analyzePromptHtml(sessionId, 'session', { title: TEXT.analyze.wholeTitle, about: TEXT.analyze.wholeAbout, prompt: prompts.session, reportKind: 'session' }) },
    { card: 'compaction', title: compaction ? `${TEXT.analyze.compactionTitle} #${compaction.index}` : TEXT.analyze.contextTitle,
      prompt: prompts.compaction, html: analyzeCompactionHtml(sessionId, compactions, compaction, data.turns || 0, prompts.compaction) },
    { card: 'turn', title: TEXT.analyze.turnTitle, prompt: prompts.turn, html: analyzeTurnHtml(sessionId, data.turns || 0, turn, prompts.turn) },
  ];
  /**
   * @param {string} query
   * @param {string} label
   */
  const link = (query, label) => `<a class="vchip" href="${escapeHtml(exportPath(sessionId, query))}" target="_blank" rel="noopener">${escapeHtml(label)} ↗</a>`;
  // the header on the band: what the session holds, its name, its export; the preference profile on the right
  return `<div class="ctxv anv">
    <div class="cxs">
      <header class="vhead"><div class="vhead-main"><div class="vhead-meta">${escapeHtml(TEXT.views.analyze)} · ${escapeHtml(stats.join(' · '))}</div>
        <h2 class="vhead-title">${escapeHtml(shorten(data.title || sessionId, TITLE_PREVIEW_MAX))}</h2>
        <div class="vhead-chips">${link('', TEXT.analyze.openExport)}${link('&turns=0', TEXT.analyze.totalsOnly)}</div></div>
        <div class="vhead-tools">${analyzeProfileBarHtml(selectedProfile())}</div></header>
      ${analyzeStepsHtml()}
      ${analyzeReportsHtml(sessionId)}
      <div class="ancards">${cards.map(card => card.html).join('')}</div>
      ${analyzeShownPromptHtml(cards)}
    </div></div>`;
}

// the reports agents sent back for this session, when there are any: a row opens one, × removes it (data-anr-*)
/** @param {string} sessionId */
function analyzeReportsHtml(sessionId) {
  const reports = analyzeReports.sessionId === sessionId ? analyzeReports.list : [];
  if (!reports.length) return '';
  const rows = reports.map(report => `<li class="anrep">
      <button class="anrep-open" type="button" data-anr-open="${escapeHtml(report.kind)}"><b>${escapeHtml(reportKindText(report.kind))}</b>${isReportNew(sessionId, report) ? newPillHtml() : ''}
        <span class="grow"></span>${reportTimeHtml(report)}<span class="anopen">${escapeHtml(TEXT.analyze.reportOpen)} →</span></button>
      <button class="rep-remove" type="button" data-anr-remove="${escapeHtml(report.kind)}" title="${escapeHtml(TEXT.analyze.reportRemove)}" aria-label="${escapeHtml(TEXT.analyze.reportRemove)}">×</button></li>`).join('');
  return `<section class="vtile anreps"><h3>${iconSvg('context')} ${escapeHtml(TEXT.analyze.reportsTitle)} <span class="hcount info">${reports.length}</span></h3><ul>${rows}</ul></section>`;
}

// One report, in place of the prompts, with a tab for each of the session's reports. Its frame is sandboxed twice
// (here, and by the policy the server sends with it): no scripts, no access to this page or the API; a link opens in
// this window. Its HTML stays the same while the session goes on (no "5 min ago" in it), so redraws leave the frame alone.
/**
 * @param {string} sessionId
 * @param {AnalyzeReport} report
 */
function analyzeReportPageHtml(sessionId, report) {
  markReportSeen(sessionId, report);
  const src = `${reportPath(sessionId, report.kind)}?v=${encodeURIComponent(report.savedAt)}`;
  const title = reportKindText(report.kind);
  const tabs = analyzeReports.list.length > 1
    ? `<div class="vseg" role="tablist">${analyzeReports.list.map(listed => `<button type="button" role="tab" data-anr-open="${escapeHtml(listed.kind)}"`
      + ` aria-selected="${listed.kind === report.kind}" class="${listed.kind === report.kind ? 'cur' : ''}">${escapeHtml(reportKindText(listed.kind))}</button>`).join('')}</div>`
    : '';
  const session = state.sessions.get(sessionId);
  return `<div class="ctxv anv anreport">
    <header class="vhead"><div class="vhead-main"><div class="vhead-meta">${escapeHtml(session ? sessionName(session) : sessionId)} · ${escapeHtml(TEXT.analyze.reportSent(formatTime(report.savedAt)))}</div>
      <h2 class="vhead-title">${escapeHtml(title)}</h2></div>
      <div class="vhead-tools"><button type="button" class="vpillbtn" data-anr-close>${escapeHtml(TEXT.analyze.reportBack)}</button>${tabs}
      <a class="vpillbtn" href="${escapeHtml(src)}" target="_blank" rel="noopener">${escapeHtml(TEXT.analyze.reportNewTab)} ↗</a>
      <button type="button" class="vpillbtn" data-anr-remove="${escapeHtml(report.kind)}">${escapeHtml(TEXT.analyze.reportRemove)}</button></div></header>
    <div class="vtile anframe-tile"><iframe class="anframe" src="${escapeHtml(src)}" title="${escapeHtml(title)}"
      sandbox="allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation"></iframe></div></div>`;
}

// the view is redrawn as the session goes on: keep its scroll, for the same session
/** @param {HTMLElement} box */
function rememberAnalyzeScroll(box) {
  const scroller = state.view === 'analyze' && box.querySelector('.anv .cxs');
  return scroller ? { sessionId: analyzeView.sessionId, top: scroller.scrollTop } : null;
}

/**
 * @param {HTMLElement} box
 * @param {ReturnType<typeof rememberAnalyzeScroll>} remembered
 */
function restoreAnalyzeScroll(box, remembered) {
  const scroller = state.view === 'analyze' && box.querySelector('.anv .cxs');
  if (scroller && remembered && remembered.sessionId === analyzeView.sessionId) scroller.scrollTop = remembered.top;
}

const ANALYZE_AGO_MS = 60 * 1000; // "5 min ago" moves on once a minute

function analyzeViewHtml() {
  const sessionId = analyzeSessionId();
  if (!sessionId) return analyzeMessage(TEXT.analyze.pickSession);
  const session = state.sessions.get(sessionId);
  const version = session ? `${session.eventCount}:${session.last}` : '';
  const refetchMs = session?.droppedEvents ? ANALYZE_LOG_REFETCH_MS : ANALYZE_REFETCH_MS;
  const isStale = analyzeView.version !== version && Date.now() - analyzeView.fetchedAt > refetchMs;
  if (analyzeReports.sessionId !== sessionId) fetchAnalyzeReports(sessionId);
  const report = openReport?.sessionId === sessionId && reportOf(sessionId, openReport.kind);
  if (report) return analyzeReportPageHtml(sessionId, report);
  if (analyzeView.sessionId !== sessionId || isStale) fetchAnalyzeSummary(sessionId, version);
  if (analyzeView.sessionId !== sessionId) return analyzeMessage(TEXT.analyze.reading, state.sessions.get(sessionId));
  if (!analyzeView.data) return analyzeMessage(TEXT.analyze.cantRead(analyzeView.error), state.sessions.get(sessionId));
  const reportsKey = analyzeReports.list.map(listed => listed.kind + '@' + listed.savedAt + (isReportNew(sessionId, listed) ? '*' : '')).join(',');
  const waitingKey = [...analyzeWaiting].map(([key, { at }]) => key + '@' + at + (Date.now() - at < ANALYZE_COPIED_MS ? '!' : '')).join(',');
  const renderKey = [analyzeView.fetchedAt, analyzeChoice.sessionId, analyzeChoice.compaction, analyzeChoice.turn, reportsKey, waitingKey,
    analyzePromptShown, profilesVersion, Math.floor(Date.now() / ANALYZE_AGO_MS)].join('|');
  if (renderKey !== analyzeView.renderKey) {
    analyzeView.renderKey = renderKey;
    analyzeView.html = analyzeBodyHtml(sessionId, analyzeView.data);
  }
  return analyzeView.html;
}
