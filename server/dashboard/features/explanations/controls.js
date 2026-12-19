'use strict';
// Session Observer dashboard — Explain, its controls: the Explain buttons, Stop, Ask again and ✕ on an answer, and the
// bar that shows above a text selected in Details or Chat. Clicks on them are taken before the page's own (they sit in
// rows and headings that open a turn or a row when clicked).
let explainSelection = null; // what the bar is for: { sessionId, seq, text, node }

// where a selection is: the event it was selected in (Details' rows and prompt / reply, Chat's bubbles) and its session
function selectionPlace(selection) {
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const text = selection.toString().trim();
  if (text.length < 2) return null;
  const elementOf = node => (node?.nodeType === 1 ? node : node?.parentElement);
  const start = elementOf(selection.anchorNode), end = elementOf(selection.focusNode);
  const anchorOf = element => element?.closest('[data-xpl-anchor], .chat .bub[data-seq]:not(.think)');
  const anchor = anchorOf(start);
  if (!anchor || anchor !== anchorOf(end) || start.closest('.xpl, .xpl-pop')) return null;
  const sessionId = anchor.closest('[data-xsession]')?.dataset.xsession;
  const seq = Number(anchor.dataset.xplAnchor ?? anchor.dataset.seq);
  return sessionId && Number.isInteger(seq) ? { sessionId, seq, text, node: selection.anchorNode } : null;
}

function explainBar() {
  let bar = elementById('xplBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'xplBar';
    bar.className = 'xpl-pop';
    bar.hidden = true;
    bar.addEventListener('mousedown', event => event.preventDefault()); // a press on it keeps the text selected
    document.body.append(bar);
  }
  return bar;
}

function hideExplainBar() {
  explainSelection = null;
  const bar = elementById('xplBar');
  if (bar) bar.hidden = true;
}

// a text selected where Explain can read it: the bar shows above it
function showExplainBar() {
  const selection = getSelection();
  const place = canExplain() ? selectionPlace(selection) : null;
  if (!place) return hideExplainBar();
  explainSelection = place;
  const bar = explainBar();
  bar.innerHTML = explainBarHtml();
  bar.hidden = false;
  const box = selection.getRangeAt(0).getBoundingClientRect();
  const left = Math.max(8, Math.min(innerWidth - bar.offsetWidth - 8, box.left + box.width / 2 - bar.offsetWidth / 2));
  const top = box.top - bar.offsetHeight - 8 >= 8 ? box.top - bar.offsetHeight - 8 : box.bottom + 8;
  bar.style.left = `${Math.round(left)}px`;
  bar.style.top = `${Math.round(top)}px`;
}

function takeSelectionClick(action) {
  const place = explainSelection;
  hideExplainBar();
  if (!place) return;
  if (action === 'copy') return void navigator.clipboard?.writeText(place.text).catch(() => {});
  getSelection()?.removeAllRanges();
  explain('text', place.sessionId, place.seq, place.text);
}

// a click on Explain, Stop, Ask again, ✕ or the bar → true when it was one of them
function takeExplainClick(target) {
  const button = target.closest('[data-explain], [data-xpl-stop], [data-xpl-again], [data-xpl-hide], [data-xpl-selection]');
  if (!button) return !!target.closest('.xpl'); // inside an answer: not a click on the row or turn around it
  const data = button.dataset;
  if (data.explain) explain(data.explain, data.xsession, Number(data.xseq));
  else if (data.xplStop) stopExplanation(data.xplStop);
  else if (data.xplAgain) explainAgain(data.xplAgain);
  else if (data.xplHide) hideExplanation(data.xplHide);
  else takeSelectionClick(data.xplSelection);
  return true;
}

function initExplanationControls() {
  // the capture phase: before the row's click opens it, or the turn heading's selects the turn
  document.addEventListener('click', event => {
    if (takeExplainClick(event.target)) event.stopPropagation();
  }, true);
  document.addEventListener('mouseup', event => {
    if (event.target.closest?.('.xpl-pop')) return;
    setTimeout(showExplainBar, 0); // the selection is final once the mouse is up
  });
  document.addEventListener('keyup', event => { if (event.shiftKey || event.key === 'Shift') showExplainBar(); });
  document.addEventListener('keydown', event => { if (event.key === 'Escape') hideExplainBar(); });
  // the person scrolls (a redraw that keeps the scroll position moves nothing they see)
  for (const name of ['wheel', 'touchmove']) document.addEventListener(name, hideExplainBar, { capture: true, passive: true });
  // The person cleared the selection. A redraw in a live session clears it too, as it replaces the text selected: then
  // the bar stays, as it knows the text, until they click elsewhere.
  document.addEventListener('selectionchange', () => {
    if (getSelection()?.isCollapsed && explainSelection?.node.isConnected !== false) hideExplainBar();
  });
}
