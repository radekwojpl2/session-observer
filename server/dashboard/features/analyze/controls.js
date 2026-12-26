'use strict';
// Session Observer dashboard — Analyze view, the controls: Copy on each prompt (its report is then on its way), showing
// a prompt's text, picking the compaction or the turn a prompt names, and opening, closing and removing the reports
// agents sent back.

/** @param {HTMLButtonElement} button */
function copyAnalyzePrompt(button) {
  const prompt = button.closest('.anc')?.querySelector('.anpre')?.textContent;
  const sessionId = analyzeView.sessionId;
  if (!prompt || !sessionId) return;
  navigator.clipboard?.writeText(prompt).then(
    () => {
      markCopied(sessionId, /** @type {string} */ (button.dataset.reportKind));
      viewNeedsDrawing = true;
      setTimeout(() => { viewNeedsDrawing = true; }, ANALYZE_COPIED_MS); // "Copied" goes back to "Copy prompt"
    },
    () => { button.textContent = TEXT.copyFailed; });
}

// A pick redraws its card's prompt, Copy and status at once: the view itself is not redrawn while a menu in it has the
// focus (app/views.js)
/** @param {HTMLSelectElement} select */
function pickAnalyzeChoice(select) {
  const sessionId = analyzeView.sessionId, value = Number(select.value);
  if (!sessionId || !Number.isFinite(value)) return;
  const card = /** @type {'compaction' | 'turn'} */ (select.dataset.ans);
  analyzeChoice = { ...analyzeChoice, sessionId, [card]: value };
  const picked = card === 'compaction' && value ? { index: value } : null; // the compaction picker's 0: when to compact
  const profile = selectedProfile();
  const prompt = card === 'compaction' ? compactionCardPrompt(sessionId, picked, profile) : ANALYZE_PROMPTS.turn(sessionId, value, profile);
  const reportKind = card === 'compaction' ? compactionCardKind(picked) : `turn-${value}`;
  const box = select.closest('.anc');
  viewBox().querySelectorAll(`[data-anpre="${card}"]`).forEach(shown => { shown.textContent = prompt; });
  const copy = box?.querySelector('[data-anc]');
  if (copy) copy.dataset.reportKind = reportKind;
  const status = box?.querySelector('.anstat');
  if (status) status.outerHTML = analyzeStatusHtml(sessionId, reportKind);
  viewNeedsDrawing = true;
}

// Remove here, and on Home's reports (features/home)
/** @param {string | null | undefined} sessionId @param {string | null | undefined} kind @param {HTMLButtonElement} button */
function removeReport(sessionId, kind, button) {
  if (!sessionId || !kind) return;
  button.disabled = true;
  // the live 'analyses' message updates the lists, in every open page
  fetch(reportsPath(sessionId, kind), { method: 'DELETE' })
    .then(response => { if (!response.ok) throw new Error(String(response.status)); })
    .catch(() => { button.disabled = false; button.title = TEXT.analyze.reportRemoveFailed; button.classList.add('failed'); });
}

// &report=<kind> after #session=<id> (the link the server gives the agent that sent it): the report it names, or null.
// Read it before selectScope, which rewrites the address. When only the #… changes (the link followed in a tab that
// already shows the dashboard), app/view-controls.js reads it so.
function reportFromAddress() {
  const address = new URLSearchParams(location.hash.slice(1));
  const sessionId = address.get('session'), kind = address.get('report');
  return sessionId && kind ? { sessionId, kind } : null;
}

/** @param {OpenReport | null} report */
function openReportFrom(report) {
  if (!report) return;
  openReport = report;
  viewNeedsDrawing = true;
}

function initAnalyzeControls() {
  openReportFrom(reportFromAddress());
  // another tab opened a report: its "new" mark goes here too
  addEventListener('storage', event => {
    if (event.key !== SETTING_KEYS.reportsSeen) return;
    forgetSeenReports();
    viewNeedsDrawing = true;
  });
  viewBox().addEventListener('click', event => {
    if (state.view !== 'analyze') return;
    const target = /** @type {Element} */ (event.target).closest('[data-anc], [data-anshow], [data-anr-open], [data-anr-close], [data-anr-remove]');
    if (!target) return;
    if (target.dataset.anc) return copyAnalyzePrompt(/** @type {HTMLButtonElement} */ (target));
    if (target.dataset.anshow) analyzePromptShown = analyzePromptShown === target.dataset.anshow ? null : target.dataset.anshow;
    else if (target.dataset.anrOpen) openReport = { sessionId: /** @type {string} */ (analyzeReports.sessionId), kind: target.dataset.anrOpen };
    else if (target.hasAttribute('data-anr-close')) openReport = null;
    else if (target.dataset.anrRemove) removeReport(analyzeReports.sessionId, target.dataset.anrRemove, /** @type {HTMLButtonElement} */ (target));
    viewNeedsDrawing = true;
  });
  viewBox().addEventListener('change', event => {
    const select = state.view === 'analyze' && /** @type {Element} */ (event.target).closest('select[data-ans]');
    if (select) pickAnalyzeChoice(/** @type {HTMLSelectElement} */ (select));
  });
}
