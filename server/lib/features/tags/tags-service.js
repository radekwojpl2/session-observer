// Tags service: what kind of work each session is (feature, bug fix, docs…), from the model (features/model). The model
// tags a session after its first prompt ends, and again when the session ends: not on each event. Several sessions
// go in one request, in the model's queue (one request at a time); a request takes the sessions waiting when its turn
// comes, and the rest wait for the next one, so summaries never wait behind a long run of tags. A session with no
// prompt gets no tags and no request; neither does a subagent's session (the session that started it is tagged).
// A session whose request failed waits for the model's next answer, and one that ended while the server was down for the
// next start. Tags you set win: the model never changes them. With the model off, or Tag sessions off, nothing waits and
// no request goes out; tags already made stay.
'use strict';
/**
 * @import { Session, SessionEvent } from '../sessions/session-types'
 * @import { TagState } from './tag-types'
 */
const { broadcast } = require('../web/live-messages');
const { isRecord, record } = require('../../building-blocks/json-guards');
const { sessions, sessionSummary } = require('../sessions/sessions');
const { parentOf } = require('../sessions/tracking/session-links');
const model = require('../model/model-service');
const repository = require('./tags-repository');
const prompt = require('./tags-prompt');

const TURN_ENDS = new Set(['Stop', 'StopFailure', 'Interrupt']);
const QUEUE_KEY = 'tags';
const DAY_MS = 24 * 3600000;
const RETAG_DAYS_MAX = 90;
/** @type {('provider' | 'url' | 'model')[]} */
const CONNECTION_FIELDS = ['provider', 'url', 'model']; // the settings that say which model answers
const MISSED_MAX = 3; // requests for one session that gave it no tags, until it waits for its next turn or end

/** @type {Set<string>} */
const waiting = new Set(); // session ids that wait for tags, oldest first
/** @type {Set<string>} */
const again = new Set();   // session ids Tag again asked for: tagged anew, their old tags kept until then
/** @type {Map<string, number>} */
const missed = new Map();  // session id → its requests that failed, or whose answer left it out

const isOn = () => model.isOn() && repository.tagSettings().on;
const offeredTags = () => { const hidden = repository.tagSettings().hidden; return prompt.TAG_IDS.filter(id => !hidden.includes(id)); };

// the turns of the session that have ended: the one that runs now is not one of them
/** @type {(session: Session) => number} */
const endedTurns = session => (session.busy ? session.turns - 1 : session.turns);

// a session the model tags: one with a prompt whose turn has ended, and no subagent's. It can be in its next turn by
// the time the model is free.
/**
 * @param {Session | undefined} session
 * @returns {session is Session}
 */
const isTaggable = session => !!session && endedTurns(session) > 0 && !parentOf(session, sessions);

// the stage the session is at: "end" once it ended, else "first"
/** @type {(session: Session) => 'end' | 'first'} */
const stageOf = session => (session.ended ? 'end' : 'first');

// whether the model should tag it now: never tagged, or it has ended and its tags are from before that (from its first
// turns, or from an earlier end: a session can be resumed). Yours: never.
/**
 * @param {Session | undefined} session
 * @returns {session is Session}
 */
function needsTags(session) {
  if (!isTaggable(session)) return false;
  const entry = repository.tagsOf(session.id);
  if (!entry) return true;
  if (entry.by === 'model' && again.has(session.id)) return true;
  return entry.by === 'model' && session.ended && (entry.stage !== 'end' || session.turns > (entry.turn ?? 0));
}

/** @type {(sessionId: string) => void} */
function queueTags(sessionId) {
  waiting.add(sessionId);
  if (model.isQueued(QUEUE_KEY)) return;
  model.enqueue(QUEUE_KEY, tagWaiting).catch(() => { /* the model's status says why */ });
}

// the events just read from the log (live ones only): a turn that ended, or a session that ended, makes it wait
/** @type {(events: SessionEvent[]) => void} */
function noteEvents(events) {
  if (!isOn()) return;
  /** @type {Set<string>} */
  const touched = new Set();
  for (const event of events) {
    if ((TURN_ENDS.has(event.event) && event.data?.agent_id == null) || event.event === 'SessionEnd') touched.add(event.session_id);
  }
  for (const sessionId of touched) {
    missed.delete(sessionId); // it did more: as many tries again
    if (needsTags(sessions.get(sessionId))) queueTags(sessionId);
  }
}

// the model answered a request (any feature's), so it works now: the sessions it gave no tags wait again, but not those
// it gave none MISSED_MAX times
function retryMissed() {
  if (!isOn()) return;
  for (const [sessionId, tries] of missed) {
    if (!needsTags(sessions.get(sessionId))) missed.delete(sessionId);
    else if (tries < MISSED_MAX) queueTags(sessionId);
  }
}
model.onAnswer(retryMissed);

/** @type {(session: Session) => void} */
const announce = session => { if (sessions.has(session.id)) broadcast('session', sessionSummary(session)); };

// runs in the model's queue: the sessions that wait, as many as one request carries; the rest queue again
async function tagWaiting() {
  if (!isOn()) { waiting.clear(); return; }
  const { size } = prompt.batchShape(model.contextTokens());
  /** @type {Session[]} */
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

/** @type {(batch: Session[]) => Promise<void>} */
async function tagBatch(batch) {
  const offered = offeredTags();
  const request = prompt.tagMessages(batch, { contextTokens: model.contextTokens(), offered });
  if (!request) return;
  const asked = new Map(batch.map(session => [session.id, { turn: endedTurns(session), stage: stageOf(session) }]));
  const triesBefore = new Map(request.numbers.map(sessionId => [sessionId, missed.get(sessionId) || 0]));
  for (const sessionId of request.numbers) missed.delete(sessionId); // asked now: this answer does not make them wait again
  /** @type {Map<string, string[]>} */
  let found = new Map();
  try {
    const answer = await model.ask(request.messages, { maxTokens: prompt.replyTokens(request.numbers.length) });
    found = prompt.tagsFromAnswer(answer.text, request.numbers, offered);
  } finally {
    // the request failed, or its answer left them out
    for (const [sessionId, tries] of triesBefore) if (!found.has(sessionId)) missed.set(sessionId, tries + 1);
  }
  for (const [sessionId, tags] of found) {
    const session = sessions.get(sessionId);
    if (!session || repository.tagsOf(sessionId)?.by === 'you') continue; // deleted, or you set its tags meanwhile
    const at = asked.get(sessionId) || { turn: endedTurns(session), stage: stageOf(session) };
    repository.saveTags(sessionId, { tags, by: 'model', ...at, model: model.modelId() });
    again.delete(sessionId);
    announce(session);
  }
}

// ---------- what the page asks for ----------

// { on, hidden, tags: [{ id, definition }], other } for Settings → Model
/** @type {() => TagState} */
function publicState() {
  const settings = repository.tagSettings();
  return { on: settings.on, hidden: settings.hidden, tags: prompt.BUILT_IN_TAGS, other: prompt.OTHER, waiting: waiting.size };
}

const announceSettings = () => broadcast('tags', publicState());

// { on?, hidden? } → { state } or { error }
/** @type {(body: unknown) => { state: TagState, error?: undefined } | { error: string }} */
function updateSettings(body) {
  if (!isRecord(body)) return { error: 'the body is the settings, as JSON' };
  const before = repository.tagSettings();
  const on = body.on ?? before.on;
  if (typeof on !== 'boolean') return { error: 'on: true or false' };
  const hidden = body.hidden ?? before.hidden;
  const builtIn = prompt.BUILT_IN_TAGS.map(tag => tag.id);
  if (!Array.isArray(hidden) || hidden.some(id => !builtIn.includes(id))) return { error: `hidden: a list of built-in tag ids (${builtIn.join(', ')})` };
  repository.saveTagSettings({ on, hidden: builtIn.filter(id => hidden.includes(id)) });
  if (!on) { waiting.clear(); again.clear(); missed.clear(); }
  noteTaggingSince();
  if (on && !before.on) catchUp();
  announceSettings();
  return { state: publicState() };
}

// Settings → Model → Tag again: the sessions active in the last `days` days get tags from the model again, all but
// those whose tags you set → { queued } or { error }
/** @type {(body: unknown) => { queued: number, error?: undefined } | { error: string }} */
function tagAgain(body) {
  const days = record(body).days ?? 7;
  if (typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > RETAG_DAYS_MAX) return { error: `days: a whole number from 1 to ${RETAG_DAYS_MAX}` };
  if (!isOn()) return { error: 'the model is off, or Tag sessions is off' };
  const since = new Date(Date.now() - days * DAY_MS).toISOString();
  const chosen = [...sessions.values()]
    .filter(session => isTaggable(session) && !session.busy && (session.last || '') >= since && repository.tagsOf(session.id)?.by !== 'you')
    .sort((a, b) => (b.last || '').localeCompare(a.last || '')); // the newest first
  for (const session of chosen) {
    again.add(session.id);
    queueTags(session.id);
  }
  return { queued: chosen.length };
}

// the tags you set for a session → { tags } or { error } (404: no such session)
/** @type {(sessionId: string, body: unknown) => { tags: string[], error?: undefined } | { error: string, status: number }} */
function setTags(sessionId, body) {
  const session = sessions.get(sessionId);
  if (!session) return { status: 404, error: 'unknown session' };
  if (!isOn()) return { status: 409, error: 'tags are off: turn the model and Tag sessions on in Settings → Model' };
  const list = record(body).tags;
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

// keeps when tagging was turned on, or that it is off
function noteTaggingSince() {
  if (!isOn()) repository.saveTaggingSince(null);
  else if (!repository.taggingSince()) repository.saveTaggingSince(new Date().toISOString());
}

// The model was turned on or now runs elsewhere, Tag sessions was turned on, or the server started: the sessions in
// memory that need tags wait now, not at their next turn. One that has ended waits only if it was active since tagging
// was turned on (the server was down when it ended): the others get tags from Tag again.
function catchUp() {
  if (!isOn()) return;
  const since = repository.taggingSince();
  for (const session of sessions.values()) {
    if (needsTags(session) && (!session.ended || (since !== null && (session.last || '') >= since))) queueTags(session.id);
  }
}

// once the server has read the log at start
function start() {
  noteTaggingSince();
  catchUp();
}

model.onSettingsChange((settingsNow, before) => {
  noteTaggingSince();
  if (CONNECTION_FIELDS.some(field => settingsNow[field] !== before[field])) catchUp();
});

module.exports = {
  start, noteEvents, publicState, updateSettings, tagAgain, setTags,
  removeTagsOf: repository.removeTagsOf, removeTagsOfKeys: repository.removeTagsOfKeys, clearTags: repository.clearTags,
};
