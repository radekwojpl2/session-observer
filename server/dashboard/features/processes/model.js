'use strict';
// Session Observer dashboard — Processes, its data: the programs the session on the Overview runs now, or left running
// (GET /api/sessions/<id>/processes). Each request makes the server read the machine's processes, so they are asked for
// only while the card is open and the page is in view: often while the agent runs, seldom once it stopped.
const PROCESSES_READ_MS = { first: 1000, running: 5000, stopped: 30000 }; // first: the CPU use needs a second reading

/** @type {ProcessesView} */
const processesView = { sessionId: null, readAt: 0, loading: false, data: null, error: null };
let isProcessesShut = storage.get(SETTING_KEYS.processes, '') === 'shut';

/** @param {boolean} isShut */
function setProcessesShut(isShut) {
  isProcessesShut = isShut;
  storage.set(SETTING_KEYS.processes, isShut ? 'shut' : '');
}

function processesReadEvery() {
  const { data } = processesView;
  if (data?.programs.length && data.programs.every(program => program.cpu === null)) return PROCESSES_READ_MS.first;
  return data?.state === 'running' ? PROCESSES_READ_MS.running : PROCESSES_READ_MS.stopped;
}

// asks for them when they are due; drawn() is called with each answer
/** @param {DashboardSession} session @param {() => void} drawn */
function refreshProcesses(session, drawn) {
  if (isProcessesShut || processesView.loading || document.hidden) return;
  const isSame = processesView.sessionId === session.id;
  if (isSame && (state.frozen || Date.now() - processesView.readAt < processesReadEvery())) return;
  processesView.loading = true;
  /** @param {Partial<ProcessesView>} fields */
  const loaded = fields => Object.assign(processesView, { sessionId: session.id, readAt: Date.now(), ...fields });
  readJson(`/api/sessions/${encodeURIComponent(session.id)}/processes`)
    .then(data => loaded({ data: /** @type {SessionPrograms} */ (data), error: null }), error => loaded({ data: null, error: String(error.message || error) }))
    .finally(() => { processesView.loading = false; drawn(); });
}
