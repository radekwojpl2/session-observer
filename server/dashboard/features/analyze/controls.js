'use strict';
// Session Observer dashboard — Analyze view, the controls: Copy on each prompt, and picking the compaction or the turn
// a prompt names.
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

function initAnalyzeControls() {
  viewBox().addEventListener('click', event => {
    const button = state.view === 'analyze' && event.target.closest('[data-anc]');
    if (button) copyAnalyzePrompt(button);
  });
  viewBox().addEventListener('change', event => {
    const select = state.view === 'analyze' && event.target.closest('select[data-ans]');
    if (select) pickAnalyzeChoice(select);
  });
}
