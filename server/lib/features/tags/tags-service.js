// Tags service: what kind of work each session is (feature, bug fix, docs…), from the model (features/model). The model
// tags a session after its first prompt ends, and again when the session ends: not on each event. Several sessions
// go in one request, in the model's queue (one request at a time); a request takes the sessions waiting when its turn
// comes, and the rest wait for the next one, so summaries never wait behind a long run of tags. A session with no
// prompt gets no tags and no request; neither does a subagent's session (the session that started it is tagged).
// Tags you set win: the model never changes them. With the model off, or Tag sessions off, nothing waits and no request
// goes out; tags already made stay.
'use strict';
const { broadcast } = require('../../building-blocks/live-updates');
const { sessions, sessionSummary } = require('../sessions/sessions');
const { parentOf } = require('../sessions/tracking/session-links');
const model = require('../model/model-service');
const repository = require('./tags-repository');
const prompt = require('./tags-prompt');

const TURN_ENDS = new Set(['Stop', 'StopFailure', 'Interrupt']);
const QUEUE_KEY = 'tags';
const DAY_MS = 24 * 3600000;
const RETAG_DAYS_MAX = 90;

const waiting = new Set(); // session ids that wait for tags, oldest first
const again = new Set();   // session ids Tag again asked for: tagged anew, their old tags kept until then

const isOn = () => model.isOn() && repository.tagSettings().on;
const offeredTags = () => { const hidden = repository.tagSettings().hidden; return prompt.TAG_IDS.filter(id => !hidden.includes(id)); };

// a session the model tags: one with a prompt whose turn has ended, and no subagent's
const isTaggable = session => !!session && !!session.turns && !session.busy && !parentOf(session, sessions);

// the stage the session is at: "end" once it ended, else "first"
const stageOf = session => (session.ended ? 'end' : 'first');

// whether the model should tag it now: never tagged, or tagged before it ended and it has ended since. Yours: never.
function needsTags(session) {
  if (!isTaggable(session)) return false;
  const entry = repository.tagsOf(session.id);
  if (!entry) return true;
  if (entry.by === 'model' && again.has(session.id)) return true;
  return entry.by === 'model' && entry.stage !== 'end' && session.ended;
}

function queueTags(sessionId) {
  waiting.add(sessionId);
  if (model.isQueued(QUEUE_KEY)) return;
  model.enqueue(QUEUE_KEY, tagWaiting).catch(() => { /* the model's status says why */ });
}

// the events just read from the log (live ones only): a turn that ended, or a session that ended, makes it wait
function noteEvents(events) {
  if (!isOn()) return;
  const touched = new Set();
  for (const event of events) {
    if ((TURN_ENDS.has(event.event) && event.data?.agent_id == null) || event.event === 'SessionEnd') touched.add(event.session_id);
  }
  for (const sessionId of touched) if (needsTags(sessions.get(sessionId))) queueTags(sessionId);
}

const announce = session => { if (sessions.has(session.id)) broadcast('session', sessionSummary(session)); };

// runs in the model's queue: the sessions that wait, as many as one request carries; the rest queue again
async function tagWaiting() {
  if (!isOn()) { waiting.clear(); return; }
  const { size } = prompt.batchShape(model.contextTokens());
  const batch = [];
  for (const sessionId of waiting) {
    waiting.delete(sessionId);
    const session = sessions.get(sessionId);
    if (needsTags(session)) batch.push(session);
    if (batch.length === size) break;
  }
  try {
    if (batch.length) await tagBatch(batch);
  } finally {
    if (waiting.size && isOn()) queueTags([...waiting][0]);
  }
}

async function tagBatch(batch) {
  const offered = offeredTags();
  const request = prompt.tagMessages(batch, { contextTokens: model.contextTokens(), offered });
  if (!request) return;
  const asked = new Map(batch.map(session => [session.id, { turn: session.turns, stage: stageOf(session) }]));
  const answer = await model.ask(request.messages, { maxTokens: prompt.replyTokens(request.numbers.length) });
  const found = prompt.tagsFromAnswer(answer.text, request.numbers, offered);
  for (const [sessionId, tags] of found) {
    const session = sessions.get(sessionId);
    if (!session || repository.tagsOf(sessionId)?.by === 'you') continue; // deleted, or you set its tags meanwhile
    repository.saveTags(sessionId, { tags, by: 'model', ...asked.get(sessionId), model: model.modelId() });
    again.delete(sessionId);
    announce(session);
  }
}

// ---------- what the page asks for ----------

// { on, hidden, tags: [{ id, definition }], other } for Settings → Model
function publicState() {
  const settings = repository.tagSettings();
  return { on: settings.on, hidden: settings.hidden, tags: prompt.BUILT_IN_TAGS, other: prompt.OTHER, waiting: waiting.size };
}

const announceSettings = () => broadcast('tags', publicState());

// { on?, hidden? } → { state } or { error }
function updateSettings(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'the body is the settings, as JSON' };
  const before = repository.tagSettings();
  const on = body.on ?? before.on;
  if (typeof on !== 'boolean') return { error: 'on: true or false' };
  const hidden = body.hidden ?? before.hidden;
  const builtIn = prompt.BUILT_IN_TAGS.map(tag => tag.id);
  if (!Array.isArray(hidden) || hidden.some(id => !builtIn.includes(id))) return { error: `hidden: a list of built-in tag ids (${builtIn.join(', ')})` };
  repository.saveTagSettings({ on, hidden: builtIn.filter(id => hidden.includes(id)) });
  if (!on) { waiting.clear(); again.clear(); }
  if (on && !before.on) catchUp();
  announceSettings();
  return { state: publicState() };
}

// Settings → Model → Tag again: the sessions active in the last `days` days get tags from the model again, all but
// those whose tags you set → { queued } or { error }
function tagAgain(body) {
  const days = body?.days ?? 7;
  if (!Number.isInteger(days) || days < 1 || days > RETAG_DAYS_MAX) return { error: `days: a whole number from 1 to ${RETAG_DAYS_MAX}` };
  if (!isOn()) return { error: 'the model is off, or Tag sessions is off' };
  const since = new Date(Date.now() - days * DAY_MS).toISOString();
  const chosen = [...sessions.values()]
    .filter(session => isTaggable(session) && (session.last || '') >= since && repository.tagsOf(session.id)?.by !== 'you')
    .sort((a, b) => (b.last || '').localeCompare(a.last || '')); // the newest first
  for (const session of chosen) {
    again.add(session.id);
    queueTags(session.id);
  }
  return { queued: chosen.length };
}

// the tags you set for a session → { tags } or { error } (404: no such session)
function setTags(sessionId, body) {
  const session = sessions.get(sessionId);
  if (!session) return { status: 404, error: 'unknown session' };
  if (!isOn()) return { status: 409, error: 'tags are off: turn the model and Tag sessions on in Settings → Model' };
  const list = body?.tags;
  if (!Array.isArray(list) || list.length > prompt.MAX_TAGS || list.some(id => !prompt.TAG_IDS.includes(id))) {
    return { status: 400, error: `tags: at most ${prompt.MAX_TAGS} of ${prompt.TAG_IDS.join(', ')}` };
  }
  const tags = [...new Set(list)];
  repository.saveTags(sessionId, { tags, by: 'you', turn: session.turns || 0, stage: stageOf(session) });
  waiting.delete(sessionId);
  again.delete(sessionId);
  announce(session);
  return { tags };
}

// The model was turned on or now runs elsewhere, or Tag sessions was turned on: the sessions in memory that need tags
// and still run wait now, not at their next turn
function catchUp() {
  if (!isOn()) return;
  for (const session of sessions.values()) if (!session.ended && needsTags(session)) queueTags(session.id);
}
model.onSettingsChange((settingsNow, before) => {
  if (['provider', 'url', 'model'].some(field => settingsNow[field] !== before[field])) catchUp();
});

module.exports = {
  noteEvents, publicState, updateSettings, tagAgain, setTags, catchUp,
  removeTagsOf: repository.removeTagsOf, removeTagsOfKeys: repository.removeTagsOfKeys, clearTags: repository.clearTags,
};
