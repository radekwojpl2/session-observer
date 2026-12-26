'use strict';
// Session Observer dashboard — Explain, its controls: the Explain buttons on errors, and Stop, Ask again and ✕ on an
// answer.

// a click on one of them, or inside an answer → true: it is not a click on the turn around it
/** @param {Element} target */
function takeExplainClick(target) {
  const button = target.closest('[data-explain], [data-xpl-stop], [data-xpl-again], [data-xpl-hide]');
  if (!button) return !!target.closest('.xpl');
  const data = button.dataset;
  if (data.explain) explain(/** @type {string} */ (data.xsession), Number(data.explain));
  else if (data.xplStop) stopExplanation(data.xplStop);
  else if (data.xplAgain) explainAgain(data.xplAgain);
  else hideExplanation(/** @type {string} */ (data.xplHide));
  return true;
}

function initExplanationControls() {
  // the capture phase: before the click selects the turn around the button
  document.addEventListener('click', event => {
    const target = targetOf(event, Element);
    if (target && takeExplainClick(target)) event.stopPropagation();
  }, true);
}
