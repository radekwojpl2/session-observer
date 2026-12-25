'use strict';
// Session Observer dashboard — Tags, their data: what kind of work each session is (feature, bug fix, docs…), from the
// optional model (session.tags, made on the server by features/tags), or set by you. The built-in tags and the
// settings come from GET /api/tags; a session's tags are saved with PUT /api/sessions/<id>/tags. With the model off,
// or Tag sessions off, no tag shows anywhere and Usage has no Topic group: the dashboard looks as it did before.
const TAG_OTHER = 'other'; // no tag fits: not a spoke of the radar, last in Usage → By topic
const TAG_RECENT_DAYS = 7;  // Settings → Model → Tag again: the sessions of these last days

/** @type {TagView} */
const tagView = {
  answer: null, // GET /api/tags: { on, hidden, tags: [{ id, definition }], other, waiting }
  busy: false,  // a change of the settings, or Tag again, runs
  result: null, // { ok, text } of the last Tag again
  filter: '',   // the session list shows only the sessions with this tag ('' every session): Usage → By topic sets it
};

// whether tags show: the model is on (features/model) and it tags sessions
const tagsShown = () => !!modelConnectionView.answer?.on && !!tagView.answer?.on;

// the built-in tag ids, in the order of the radar's spokes; and those not hidden in Settings
const builtInTagIds = () => (tagView.answer?.tags || []).map(tag => tag.id);
const shownTagIds = () => builtInTagIds().filter(id => !(tagView.answer?.hidden || []).includes(id));

// the session's tags as the page shows them: none while tags don't show
/** @param {DashboardSession | null | undefined} session */
const sessionTags = session => (tagsShown() && Array.isArray(session?.tags) ? session.tags : []);

// a tag in the dashboard's language (its id when the page has no name for it)
/** @param {string} id */
const tagLabel = id => /** @type {Record<string, string>} */ (TEXT.tags.names)[id] || id;

// the session list's tag filter: a session with the tag, or every session when there is none
/** @param {DashboardSession} session */
const sessionMatchesTag = session => !tagView.filter || !tagsShown() || sessionTags(session).includes(tagView.filter);

/** @param {string} id */
function setTagFilter(id) {
  tagView.filter = tagView.filter === id ? '' : id;
  scheduleRender('sessions');
}

/** @param {string} path @param {unknown} [body] */
async function tagRequest(path, method = 'GET', body) {
  const response = await fetch(path, body === undefined ? { method } : { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const answer = await response.json();
  if (!response.ok) throw new Error(String(/** @type {{ error?: string }} */ (answer).error || response.status));
  return answer;
}

// what changes when tags start or stop showing: the list, the Overview, Usage's groups, the Settings dialog
function tagsShownChanged() {
  scheduleRender('sessions', 'mid');
  if (state.view === 'usage') markViewDirty();
  renderModelDialog();
}

async function loadTagSettings() {
  try {
    takeTagSettings(/** @type {TagState} */ (await tagRequest('/api/tags')));
  } catch { /* an older server: no tags */ }
}

// the server's message (or the answer of GET /api/tags): the settings some page saved
/** @param {TagState} answer */
function takeTagSettings(answer) {
  const wasShown = tagsShown(), hiddenBefore = JSON.stringify(tagView.answer?.hidden || []);
  tagView.answer = answer;
  if (wasShown !== tagsShown() || hiddenBefore !== JSON.stringify(answer.hidden || [])) tagsShownChanged();
  else renderModelDialog();
}

// Settings → Model: { on?, hidden? }, saved at once
/** @param {Partial<Pick<TagState, 'on' | 'hidden'>>} change */
async function saveTagSettings(change) {
  tagView.busy = true;
  renderModelDialog();
  try {
    takeTagSettings(/** @type {TagState} */ (await tagRequest('/api/tags', 'PUT', change)));
  } catch (error) {
    tagView.result = { ok: false, text: TEXT.modelSettings.saveFailed(/** @type {Error} */ (error).message) };
  }
  tagView.busy = false;
  renderModelDialog();
}

// the sessions Tag again would tag: active in the last TAG_RECENT_DAYS days, with a prompt, not working, not a subagent's, and not
// tagged by you
function sessionsToTagAgain() {
  const since = new Date(Date.now() - TAG_RECENT_DAYS * 24 * 3600000).toISOString();
  return [...state.sessions.values()].filter(session => (session.last || '') >= since && session.turns && !session.busy && !session.parent && session.tagInfo?.by !== 'you');
}

async function tagRecentSessionsAgain() {
  tagView.busy = true;
  tagView.result = null;
  renderModelDialog();
  try {
    const answer = /** @type {{ queued: number }} */ (await tagRequest('/api/tags/again', 'POST', { days: TAG_RECENT_DAYS }));
    tagView.result = { ok: true, text: TEXT.tags.settings.againDone(answer.queued) };
  } catch (error) {
    tagView.result = { ok: false, text: TEXT.tags.settings.againFailed(/** @type {Error} */ (error).message) };
  }
  tagView.busy = false;
  renderModelDialog();
}

// your tags for a session: the model never changes them
/** @param {string} sessionId @param {string[]} tags */
async function saveSessionTags(sessionId, tags) {
  try {
    await tagRequest(`/api/sessions/${encodeURIComponent(sessionId)}/tags`, 'PUT', { tags });
  } catch (error) {
    console.warn('session-observer: could not save the tags:', /** @type {Error} */ (error).message);
  }
}
