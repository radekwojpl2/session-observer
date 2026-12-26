'use strict';
// Session Observer dashboard — Home, its data: every session in the range as a tree (project folder → session →
// its subagents), and the sessions waiting on you. Home shows every session, whatever session is selected; the tree
// follows the range, agent and project filters and search, and the sessions waiting on you don't.
const HOME_LINK_DEPTH_MAX = 4; // sessions started by started sessions nest this deep; deeper ones stay at the top

// the sessions Home shows: while the page is frozen, as they were then. What waits on you stays live, so a session that
// waits now, or waited then, is taken as it is now: it never shows both as waiting and as working.
function homeSessions() {
  if (!state.frozen || !state.frozenSessions) return [...state.sessions.values()];
  return [...state.frozenSessions.values()].flatMap(held => {
    const now = state.sessions.get(held.id);
    if (!now) return []; // deleted
    return [waitsOf(now).length || waitsOf(held).length ? now : held];
  });
}

// the running agents of every loaded session: the header of Home and its Running section count these
const runningSessions = () => homeSessions().filter(isSessionRunning);

// Search, agent and project filters apply to both the project tree and pinned sessions.
function homeMatchingSessions() {
  return homeSessions()
    .filter(session => isAgentShown(session.agent || DEFAULT_AGENT) && isProjectShown(session))
    .filter(session => sessionMatchesSearch(session));
}

// which shown sessions nest under the shown session that started them (links.js): { top, startedUnder } — the sessions
// at the top of their project, and parent id → the started sessions under it, oldest first. A current session never
// nests under a past one, so it never hides in a closed "+N more"; and none nests more than HOME_LINK_DEPTH_MAX deep or
// in a loop: those stay at the top, so no shown session is left out.
/** @param {DashboardSession[]} shown */
function homeStartedTree(shown) {
  const shownById = new Map(shown.map(session => [session.id, session]));
  /** @param {DashboardSession} session */
  const parentShown = session => {
    const parent = session.parent && shownById.get(session.parent.id);
    return parent && (isSessionRunning(parent) || !isSessionRunning(session)) ? parent : null;
  };
  /** @param {DashboardSession} session */
  const nests = session => {
    const seen = new Set([session.id]);
    let depth = 0;
    for (let parent = parentShown(session); parent; parent = parentShown(parent)) {
      if (seen.has(parent.id) || ++depth > HOME_LINK_DEPTH_MAX) return false;
      seen.add(parent.id);
    }
    return depth > 0;
  };
  const top = [], startedUnder = new Map();
  for (const session of [...shown].sort((a, b) => (a.started || '').localeCompare(b.started || ''))) {
    if (!nests(session)) { top.push(session); continue; }
    const parentId = /** @type {NonNullable<DashboardSession['parent']>} */ (session.parent).id;
    if (!startedUnder.has(parentId)) startedUnder.set(parentId, []);
    startedUnder.get(parentId).push(session);
  }
  return { top, startedUnder };
}

// "D:\repo\" and "D:\repo" are one folder
/** @param {string | null | undefined} cwd */
const projectKey = cwd => String(cwd || '').replace(/[\\/]+$/, '');

// [{ path, name, isTwin, sessions }]: the projects A–Z as the sessions list has them (no folder last), so none moves when
// an agent changes its state; each one's sessions in the order given. isTwin: another one has the same folder name.
/** @type {(sessions: DashboardSession[]) => HomeProject[]} */
function projectTree(sessions) {
  /** @type {Map<string, DashboardSession[]>} */
  const byProject = new Map();
  for (const session of sessions) {
    const key = projectKey(session.cwd);
    if (!byProject.has(key)) byProject.set(key, []);
    byProject.get(key)?.push(session);
  }
  const projects = [...byProject].map(([path, list]) => ({ path, name: baseName(path) || path || TEXT.noProject, sessions: list }))
    .sort((a, b) => byFolder({ cwd: a.path }, { cwd: b.path }));
  /** @type {Map<string, number>} */
  const sameName = new Map();
  for (const { name } of projects) sameName.set(name.toLowerCase(), (sameName.get(name.toLowerCase()) || 0) + 1);
  return projects.map(project => ({ ...project, isTwin: (sameName.get(project.name.toLowerCase()) || 0) > 1 }));
}
