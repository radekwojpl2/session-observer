'use strict';
// Session Observer dashboard — Left behind, its data: the scratchpad folder of the session on the Overview, as the
// server measures it (GET /api/sessions/<id>/left-behind). It is measured when the Overview opens the session, and again
// now and then while it shows: not on each event, as a folder can hold many files.
const LEFT_BEHIND_REMEASURE_MS = 60000;

const leftBehindView = { sessionId: null, measuredAt: 0, loading: false, data: null, error: null };

function refreshLeftBehind(session) {
  if (!session.scratchpad || leftBehindView.loading) return;
  const isSame = leftBehindView.sessionId === session.id;
  if (isSame && (state.frozen || Date.now() - leftBehindView.measuredAt < LEFT_BEHIND_REMEASURE_MS)) return;
  leftBehindView.loading = true;
  const loaded = fields => Object.assign(leftBehindView, { sessionId: session.id, measuredAt: Date.now(), ...fields });
  readJson(`/api/sessions/${encodeURIComponent(session.id)}/left-behind`)
    .then(data => loaded({ data, error: null }), error => loaded({ data: null, error: String(error.message || error) }))
    .finally(() => { leftBehindView.loading = false; scheduleRender('mid'); });
}
