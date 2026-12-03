'use strict';
// Session Observer dashboard — Analyze view, the controls: Copy on each prompt, picking the compaction or the turn a
// prompt names, and opening, closing and removing the reports agents sent back.
const ANALYZE_COPIED_MS = 1200; // how long the button says "copied"

function copyAnalyzePrompt(button) {
  const prompt = button.closest('.anc')?.querySelector('.anpre')?.textContent;
  if (!prompt) return;
  navigator.clipboard?.writeText(prompt).then(
    () => { button.textContent = TEXT.copied; setTimeout(() => { button.textContent = TEXT.analyze.copyPrompt; }, ANALYZE_COPIED_MS); },
    () => { button.textContent = TEXT.copyFailed; });
}

// a pick redraws its prompt at once: the view itself is not redrawn while a menu in it has the focus (app/views.js)
function pickAnalyzeChoice(select) {
  const sessionId = analyzeView.sessionId, value = Number(select.value);
  if (!sessionId || !Number.isFinite(value)) return;
  const kind = select.dataset.ans;
  analyzeChoice = { ...analyzeChoice, sessionId, [kind]: value };
  const prompt = kind === 'compaction' ? ANALYZE_PROMPTS.compaction(sessionId, value) : ANALYZE_PROMPTS.turn(sessionId, value);
  const shown = select.closest('.anc')?.querySelector('.anpre');
  if (shown) shown.textContent = prompt;
  viewNeedsDrawing = true;
}

// Remove here, and on Home's reports (features/home)
function removeReport(sessionId, kind, button) {
  if (!sessionId || !kind) return;
  button.disabled = true;
  // the live 'analyses' message updates the list, in every open page
  fetch(reportsPath(sessionId, kind), { method: 'DELETE' })
    .then(response => { if (!response.ok) throw new Error(response.status); })
    .catch(() => { button.disabled = false; button.title = TEXT.analyze.reportRemoveFailed; if (button.dataset.anrRemove) button.textContent = TEXT.analyze.reportRemoveFailed; });
}

function initAnalyzeControls() {
  // &report=<kind> after #session=<id> (the link the server gives the agent that sent it): open that report
  const address = new URLSearchParams(location.hash.slice(1));
  if (address.get('session') && address.get('report')) openReport = { sessionId: address.get('session'), kind: address.get('report') };
  viewBox().addEventListener('click', event => {
    if (state.view !== 'analyze') return;
    const target = event.target.closest('[data-anc], [data-anr-open], [data-anr-close], [data-anr-remove]');
    if (!target) return;
    if (target.dataset.anc) copyAnalyzePrompt(target);
    else if (target.dataset.anrOpen) openReport = { sessionId: analyzeReports.sessionId, kind: target.dataset.anrOpen };
    else if (target.hasAttribute('data-anr-close')) openReport = null;
    else if (target.dataset.anrRemove) removeReport(analyzeReports.sessionId, target.dataset.anrRemove, target);
    viewNeedsDrawing = true;
  });
  viewBox().addEventListener('change', event => {
    const select = state.view === 'analyze' && event.target.closest('select[data-ans]');
    if (select) pickAnalyzeChoice(select);
  });
}
