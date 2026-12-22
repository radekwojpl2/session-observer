'use strict';
// Session Observer dashboard — Left behind, its data: what the session on the Overview left on disk, as the server finds it
// (GET /api/sessions/<id>/left-behind), and what all sessions left, for Storage (GET /api/storage/left-behind). The
// session's is read when the Overview opens it, and again now and then while it shows: not on each event, as a folder
// can hold many files.
const LEFT_BEHIND_REMEASURE_MS = 60000;

const leftBehindView = { sessionId: null, measuredAt: 0, loading: false, data: null, error: null };
const allLeftBehindView = { data: null, error: null };

function refreshLeftBehind(session) {
  if (leftBehindView.loading) return;
  const isSame = leftBehindView.sessionId === session.id;
  if (isSame && (state.frozen || Date.now() - leftBehindView.measuredAt < LEFT_BEHIND_REMEASURE_MS)) return;
  leftBehindView.loading = true;
  const loaded = fields => Object.assign(leftBehindView, { sessionId: session.id, measuredAt: Date.now(), ...fields });
  readJson(`/api/sessions/${encodeURIComponent(session.id)}/left-behind`)
    .then(data => loaded({ data, error: null }), error => loaded({ data: null, error: String(error.message || error) }))
    .finally(() => { leftBehindView.loading = false; scheduleRender('mid'); });
}

// reads what all sessions left; the answer before shows until then
async function loadAllLeftBehind() {
  try {
    Object.assign(allLeftBehindView, { data: await readJson('/api/storage/left-behind'), error: null });
  } catch (error) {
    Object.assign(allLeftBehindView, { data: null, error: String(error.message || error) });
  }
}
