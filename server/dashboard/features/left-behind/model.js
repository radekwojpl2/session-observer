'use strict';
// Session Observer dashboard — Left behind, its data: what the session on the Overview left on disk, as the server finds it
// (GET /api/sessions/<id>/left-behind), and what all sessions left, for the Left behind page: it is read when the page
// opens and with Check again, and not while it shows, as it is much work. The global packages that agents left installed come from
// requests of their own, as they can take longer. The session's is read when the Overview opens it, and again now and then while it shows: not on each event, as a folder can hold many
// files.
const LEFT_BEHIND_REMEASURE_MS = 60000;

/** @type {LeftBehindView} */
const leftBehindView = { sessionId: null, measuredAt: 0, loading: false, data: null, error: null, packages: [] };
// the page: a part is null until it was read. opened: the sections that show all their rows
/** @type {AllLeftBehindView} */
const allLeftBehindView = {
  loading: false, checkedAt: 0, opened: new Set(),
  running: null, runningError: null, // GET /api/processes/left-running
  data: null, error: null,           // GET /api/storage/left-behind
  packages: null, packagesError: null,
};

/** @param {DashboardSession} session */
function refreshLeftBehind(session) {
  if (leftBehindView.loading) return;
  const isSame = leftBehindView.sessionId === session.id;
  if (isSame && (state.frozen || Date.now() - leftBehindView.measuredAt < LEFT_BEHIND_REMEASURE_MS)) return;
  leftBehindView.loading = true;
  if (!isSame) leftBehindView.packages = [];
  void loadSessionPackages(session.id);
  /** @param {Partial<LeftBehindView>} fields */
  const loaded = fields => Object.assign(leftBehindView, { sessionId: session.id, measuredAt: Date.now(), ...fields });
  answerOrThrow('GET /api/sessions/<id>/left-behind', { id: session.id })
    .then(data => loaded({ data, error: null }), error => loaded({ data: null, error: String(error.message || error) }))
    .finally(() => { leftBehindView.loading = false; scheduleRender('mid'); });
}

/** @param {string} sessionId */
async function loadSessionPackages(sessionId) {
  const packages = await answerOrThrow('GET /api/sessions/<id>/left-behind/packages', { id: sessionId }).catch(() => []);
  if (state.scope !== sessionId) return; // another session is open now
  leftBehindView.packages = packages;
  scheduleRender('mid');
}

// keeps a package, which hides it, or lists it again; both lists follow
/**
 * @param {string} id
 * @param {boolean} isKept
 */
async function keepLeftPackage(id, isKept) {
  const route = isKept ? 'PUT /api/storage/left-behind/packages/<id>/keep' : 'DELETE /api/storage/left-behind/packages/<id>/keep';
  if ((await askServer(route, { id })).error !== null) return;
  for (const each of [...leftBehindView.packages, ...allLeftBehindView.packages || []]) if (each.id === id) each.kept = isKept;
}

// reads one part of the page; the answer before shows until then
/**
 * @template {'running' | 'data' | 'packages'} Field
 * @param {Field} field
 * @param {'runningError' | 'error' | 'packagesError'} errorField
 * @param {() => Promise<AllLeftBehindView[Field]>} read
 */
async function loadLeftPart(field, errorField, read) {
  try {
    Object.assign(allLeftBehindView, { [field]: await read(), [errorField]: null });
  } catch (error) {
    Object.assign(allLeftBehindView, { [field]: null, [errorField]: String(/** @type {Error} */ (error).message || error) });
  }
  markViewDirty();
}

const LEFT_CPU_AFTER_MS = 1000; // the CPU use needs a second reading of the programs

async function loadLeftBehindPage() {
  if (allLeftBehindView.loading) return;
  allLeftBehindView.loading = true;
  markViewDirty();
  const loadRunning = () => loadLeftPart('running', 'runningError', () => answerOrThrow('GET /api/processes/left-running', {}));
  await Promise.all([
    loadRunning(),
    loadLeftPart('data', 'error', () => answerOrThrow('GET /api/storage/left-behind', {})),
    loadLeftPart('packages', 'packagesError', () => answerOrThrow('GET /api/storage/left-behind/packages', {})),
  ]);
  Object.assign(allLeftBehindView, { loading: false, checkedAt: Date.now() });
  markViewDirty();
  if (allLeftBehindView.running?.sessions.some(({ programs }) => programs.some(program => program.cpu === null))) setTimeout(loadRunning, LEFT_CPU_AFTER_MS);
}
