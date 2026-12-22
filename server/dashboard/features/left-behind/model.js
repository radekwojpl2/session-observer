'use strict';
// Session Observer dashboard — Left behind, its data: what the session on the Overview left on disk, as the server finds it
// (GET /api/sessions/<id>/left-behind), and what all sessions left, for Storage (GET /api/storage/left-behind). The
// global packages that agents left installed come from requests of their own, as they can take longer. The session's is
// read when the Overview opens it, and again now and then while it shows: not on each event, as a folder can hold many
// files.
const LEFT_BEHIND_REMEASURE_MS = 60000;

const leftBehindView = { sessionId: null, measuredAt: 0, loading: false, data: null, error: null, packages: [] };
const allLeftBehindView = { data: null, error: null, packages: null, packagesError: null, showsAll: false };

function refreshLeftBehind(session) {
  if (leftBehindView.loading) return;
  const isSame = leftBehindView.sessionId === session.id;
  if (isSame && (state.frozen || Date.now() - leftBehindView.measuredAt < LEFT_BEHIND_REMEASURE_MS)) return;
  leftBehindView.loading = true;
  if (!isSame) leftBehindView.packages = [];
  void loadSessionPackages(session.id);
  const loaded = fields => Object.assign(leftBehindView, { sessionId: session.id, measuredAt: Date.now(), ...fields });
  readJson(`/api/sessions/${encodeURIComponent(session.id)}/left-behind`)
    .then(data => loaded({ data, error: null }), error => loaded({ data: null, error: String(error.message || error) }))
    .finally(() => { leftBehindView.loading = false; scheduleRender('mid'); });
}

async function loadSessionPackages(sessionId) {
  const packages = await readJson(`/api/sessions/${encodeURIComponent(sessionId)}/left-behind/packages`).catch(() => []);
  if (state.scope !== sessionId) return; // another session is open now
  leftBehindView.packages = packages;
  scheduleRender('mid');
}

async function loadAllLeftPackages() {
  try {
    Object.assign(allLeftBehindView, { packages: await readJson('/api/storage/left-behind/packages'), packagesError: null });
  } catch (error) {
    Object.assign(allLeftBehindView, { packages: null, packagesError: String(error.message || error) });
  }
}

// keeps a package, which hides it, or lists it again; both lists follow
async function keepLeftPackage(id, isKept) {
  const response = await fetch(`/api/storage/left-behind/packages/${encodeURIComponent(id)}/keep`, { method: isKept ? 'PUT' : 'DELETE' });
  if (!response.ok) return;
  for (const each of [...leftBehindView.packages, ...allLeftBehindView.packages || []]) if (each.id === id) each.kept = isKept;
}

// reads what all sessions left; the answer before shows until then
async function loadAllLeftBehind() {
  try {
    Object.assign(allLeftBehindView, { data: await readJson('/api/storage/left-behind'), error: null });
  } catch (error) {
    Object.assign(allLeftBehindView, { data: null, error: String(error.message || error) });
  }
}
