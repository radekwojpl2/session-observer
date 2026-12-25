'use strict';
// Session Observer dashboard — Processes, the controls: opening and closing the card, and reading the programs again
// while it shows. Only the card is drawn again, not the Overview around it.
const PROCESSES_CHECK_MS = 1000;

const processesSession = () => (state.view === 'overview' ? state.sessions.get(state.scope) : null);

function drawProcessesCard() {
  const session = processesSession(), card = elementById('processesCard');
  if (!session || !card) return;
  if (pointerHeld) return scheduleRender('mid'); // a redraw now would lose the click
  card.outerHTML = processesCardHtml(session);
}

function checkProcesses() {
  const session = processesSession();
  if (session) refreshProcesses(session, drawProcessesCard);
}

function initProcessesControls() {
  elementById('mid').addEventListener('click', event => {
    if (!/** @type {Element} */ (event.target).closest('[data-processes-toggle]')) return;
    setProcessesShut(!isProcessesShut);
    processesView.sessionId = null; // opened again: what it showed is old
    drawProcessesCard();
    checkProcesses();
    elementById('mid').querySelector('[data-processes-toggle]')?.focus({ preventScroll: true });
  });
  setInterval(checkProcesses, PROCESSES_CHECK_MS);
}
