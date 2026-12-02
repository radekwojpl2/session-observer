'use strict';
// Session Observer dashboard — Analyze view: prompts that give the selected session's JSON-LD export to an agent to
// analyse — the whole session, a long one part by part, the turns around a compaction, or one turn — each with Copy.
const analyzeMessage = text => `<div class="ctxv"><div class="cempty">${escapeHtml(text)}</div></div>`;

// one prompt: its title, what it is for, the prompt itself, and Copy (data-anp names it for the controls)
function analyzePromptHtml(kind, title, about, prompt, { picker = '', note = '', suggested = false } = {}) {
  return `<section class="anc${suggested ? ' sug' : ''}" data-anp="${kind}">
    <div class="anh"><h3>${escapeHtml(title)}</h3>${suggested ? `<span class="anbadge">${escapeHtml(TEXT.analyze.suggested)}</span>` : ''}<span class="grow"></span>${picker}<button data-anc="${kind}">${escapeHtml(TEXT.analyze.copyPrompt)}</button></div>
    <p class="muted">${escapeHtml(about)}</p>${note ? `<p class="cxnote">${escapeHtml(note)}</p>` : ''}
    ${prompt === null ? '' : `<pre class="anpre">${escapeHtml(prompt)}</pre>`}
  </section>`;
}

const tokensText = tokens => (Number.isFinite(tokens) ? formatCompactNumber(tokens) : '?');

function compactionOptionText(compaction) {
  const tokens = Number.isFinite(compaction.tokensBefore) || Number.isFinite(compaction.contextTokensAfter)
    ? ` · ${tokensText(compaction.tokensBefore)} → ${tokensText(compaction.contextTokensAfter)}` : '';
  const turns = TEXT.analyze.turnsAround(compaction.turnBefore, compaction.turnAfter ?? compaction.turnBefore);
  return `#${compaction.index} · ${formatTime(compaction.startTime)}${compaction.trigger ? ` · ${compaction.trigger}` : ''}${tokens} · ${turns}`;
}

function analyzeCompactionHtml(sessionId, compactions, picked) {
  const title = TEXT.analyze.compactionTitle, about = TEXT.analyze.compactionAbout;
  if (!compactions.length) return analyzePromptHtml('compaction', title, about, null, { note: TEXT.analyze.noCompactions });
  const picker = `<select data-ans="compaction" aria-label="${escapeHtml(title)}">${compactions.map(compaction =>
    `<option value="${compaction.index}"${compaction === picked ? ' selected' : ''}>${escapeHtml(compactionOptionText(compaction))}</option>`).join('')}</select>`;
  return analyzePromptHtml('compaction', title, about, ANALYZE_PROMPTS.compaction(sessionId, picked.index), { picker });
}

function analyzeTurnHtml(sessionId, turns, picked) {
  const title = TEXT.analyze.turnTitle, about = TEXT.analyze.turnAbout;
  if (!turns) return analyzePromptHtml('turn', title, about, null, { note: TEXT.analyze.noTurns });
  const options = Array.from({ length: turns }, (_, index) => index + 1).reverse()
    .map(turn => `<option value="${turn}"${turn === picked ? ' selected' : ''}>${escapeHtml(TEXT.analyze.turnOption(turn))}</option>`).join('');
  const picker = `<select data-ans="turn" aria-label="${escapeHtml(title)}">${options}</select>`;
  return analyzePromptHtml('turn', title, about, ANALYZE_PROMPTS.turn(sessionId, picked), { picker });
}

function analyzeBodyHtml(sessionId, data) {
  const { compaction, turn } = analyzeChoiceFor(sessionId, data);
  const big = (data.eventCount || 0) > WHOLE_EXPORT_MAX_EVENTS;
  const stats = [countOf(data.turns || 0, 'turn'), countOf(data.toolCalls || 0, 'toolCall'), countOf(data.failures || 0, 'problem')];
  if (Number.isFinite(data.costUsd)) stats.push(formatUsd(data.costUsd));
  const link = (query, label) => `<a href="${escapeHtml(exportPath(sessionId, query))}" target="_blank" rel="noopener">${escapeHtml(label)} ↗</a>`;
  return `<div class="ctxv anv">
    <div class="cxbar"><strong class="antitle">${escapeHtml(shorten(data.name || sessionId, TITLE_PREVIEW_MAX))}</strong><span class="muted">${escapeHtml(stats.join(' · '))}</span>
      <span class="grow"></span>${link('', TEXT.analyze.openExport)}${link('&turns=0', TEXT.analyze.totalsOnly)}</div>
    <div class="cxs">
      <p class="cxnote muted">${escapeHtml(TEXT.analyze.intro)}</p>${isRemoteDashboard() ? `<p class="cxnote">${escapeHtml(TEXT.analyze.remote)}</p>` : ''}
      ${analyzePromptHtml('whole', TEXT.analyze.wholeTitle, TEXT.analyze.wholeAbout, ANALYZE_PROMPTS.whole(sessionId), { suggested: !big, note: big ? TEXT.analyze.big(data.eventCount) : '' })}
      ${analyzePromptHtml('parts', TEXT.analyze.partsTitle, TEXT.analyze.partsAbout, ANALYZE_PROMPTS.parts(sessionId), { suggested: big })}
      ${analyzeCompactionHtml(sessionId, data.compactions || [], compaction)}
      ${analyzeTurnHtml(sessionId, data.turns || 0, turn)}
    </div></div>`;
}

// the view is redrawn as the session goes on: keep its scroll, for the same session
function rememberAnalyzeScroll(box) {
  const scroller = state.view === 'analyze' && box.querySelector('.anv .cxs');
  return scroller ? { sessionId: analyzeView.sessionId, top: scroller.scrollTop } : null;
}

function restoreAnalyzeScroll(box, remembered) {
  const scroller = state.view === 'analyze' && box.querySelector('.anv .cxs');
  if (scroller && remembered && remembered.sessionId === analyzeView.sessionId) scroller.scrollTop = remembered.top;
}

function analyzeViewHtml() {
  const sessionId = analyzeSessionId();
  if (!sessionId) return analyzeMessage(TEXT.analyze.pickSession);
  const session = state.sessions.get(sessionId);
  const version = session ? `${session.eventCount}:${session.last}` : '';
  const isStale = analyzeView.version !== version && Date.now() - analyzeView.fetchedAt > ANALYZE_REFETCH_MS;
  if (analyzeView.sessionId !== sessionId || isStale) fetchAnalyzeSummary(sessionId, version);
  if (analyzeView.sessionId !== sessionId) return analyzeMessage(TEXT.analyze.reading);
  if (!analyzeView.data) return analyzeMessage(TEXT.analyze.cantRead(analyzeView.error));
  const renderKey = [analyzeView.fetchedAt, analyzeChoice.sessionId, analyzeChoice.compaction, analyzeChoice.turn].join('|');
  if (renderKey !== analyzeView.renderKey) {
    analyzeView.renderKey = renderKey;
    analyzeView.html = analyzeBodyHtml(sessionId, analyzeView.data);
  }
  return analyzeView.html;
}
