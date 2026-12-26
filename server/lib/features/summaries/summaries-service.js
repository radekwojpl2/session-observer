// Summaries service: what each session does, from the model (features/model), in three parts:
//   progress  while a turn runs: what the agent does now, the turn's task and its steps. Made every SUMMARY_REFRESH_MS
//             (15 s by default) if the agent did something since, so Home follows a long turn as fast as the model
//             keeps up. A turn shorter than that makes none.
//   result    when a turn ends: whether the session finished or stopped, one line and a short paragraph
//   turn name when a turn ends: a short name for that turn, made once
// Each waits in the model's queue (one request at a time) and reads the session as it is when its turn comes, so turns
// that end while it waits make one request. A session that did nothing since gets no new request: opening the Overview
// or restarting the server sends none. Open pages hear of each part. With the model off, nothing waits and no request
// goes out.
'use strict';
/**
 * @import { Session, SessionEvent } from '../sessions/session-types'
 * @import { Message, PromptOptions } from '../model/model-types'
 * @import { SummaryProgress, SummaryResult, WrittenBy } from './summary-types'
 */
const { SUMMARY_REFRESH_MS } = require('../../building-blocks/config');
const { broadcast } = require('../web/live-messages');
const { sessions, sessionSummary } = require('../sessions/sessions');
const { parentOf } = require('../sessions/tracking/session-links');
const model = require('../model/model-service');
const repository = require('./summaries-repository');
const prompt = require('./summaries-prompt');

const TURN_ENDS = new Set(['Stop', 'StopFailure', 'Interrupt']);
const REFRESH_CHECK_MS = 1000; // how often busy sessions are looked at (cheap: no request unless one is due)

// a session the model sums up: one with a prompt, and no subagent's (the session that started it says what it does)
/**
 * @param {Session | undefined} session
 * @returns {session is Session}
 */
const isSummed = session => !!session && !!session.turns && !parentOf(session, sessions);
/** @type {(session: Session, part: SummaryProgress | SummaryResult | undefined) => boolean} */
const isNewer = (session, part) => !part || part.turn !== session.turns || (!!session.last && (!part.upTo || session.last > part.upTo));

// a session whose turn has ended and that did something its result does not tell
/**
 * @param {Session | undefined} session
 * @returns {session is Session}
 */
const needsResult = session => isSummed(session) && !session.busy && isNewer(session, repository.summaryOf(session.id)?.result);

// a session in a turn that did something its progress does not tell
/**
 * @param {Session | undefined} session
 * @returns {session is Session}
 */
const needsProgress = session => isSummed(session) && session.busy && !session.ended && isNewer(session, repository.summaryOf(session.id)?.progress);

// a turn that ended and has no name yet
/**
 * @param {Session | undefined} session
 * @param {number} turn
 * @returns {session is Session}
 */
const needsName = (session, turn) => isSummed(session) && turn >= 1 && !(repository.summaryOf(session.id)?.turns || []).some(known => known.turn === turn);

// a busy session whose progress is at least SUMMARY_REFRESH_MS old (counted from its prompt in a new turn)
/** @type {(session: Session) => boolean} */
function progressDue(session) {
  if (!SUMMARY_REFRESH_MS || !needsProgress(session)) return false;
  const progress = repository.summaryOf(session.id)?.progress;
  const since = [progress?.turn === session.turns ? progress.at : null, session.promptAt].filter(Boolean).sort().pop();
  return !!since && Date.now() - Date.parse(since) >= SUMMARY_REFRESH_MS;
}

// Queued once: a part being made now is queued again, so the next one reads what came after
/** @type {(key: string, run: () => Promise<void>) => void} */
function queue(key, run) {
  if (model.isQueued(key)) return;
  model.enqueue(key, run).catch(() => { /* the model's status says why */ });
}
/** @type {(sessionId: string) => void} */
const queueResult = sessionId => queue('result ' + sessionId, () => makeResult(sessionId));
/** @type {(sessionId: string) => void} */
const queueProgress = sessionId => queue('progress ' + sessionId, () => makeProgress(sessionId));
/** @type {(sessionId: string, turn: number) => void} */
const queueName = (sessionId, turn) => queue(`name ${sessionId} ${turn}`, () => makeName(sessionId, turn));

// a turn that ended: its result, then its name
/** @type {(session: Session) => void} */
function noteTurnEnd(session) {
  if (needsResult(session)) queueResult(session.id);
  if (!session.busy && needsName(session, session.turns)) queueName(session.id, session.turns);
}

// the events just read from the log (live ones only: not those read at start): a turn that ended makes its session wait
/** @type {(events: SessionEvent[]) => void} */
function noteTurnEnds(events) {
  if (!model.isOn()) return;
  for (const event of events) {
    const session = sessions.get(event.session_id);
    if (session && TURN_ENDS.has(event.event) && event.data?.agent_id == null) noteTurnEnd(session);
  }
}

// every REFRESH_CHECK_MS (server.js): the busy sessions whose progress is due wait in the queue
function refreshBusySessions() {
  if (!model.isOn()) return;
  for (const session of sessions.values()) if (progressDue(session)) queueProgress(session.id);
}

// how the last turn of the session ended, as the model reads it
/** @type {(session: Session) => string} */
function endingOf(session) {
  const last = [...session.events].reverse().find(event => TURN_ENDS.has(event.event) && event.data?.agent_id == null);
  if (last?.event === 'StopFailure') return 'it failed with an error';
  if (last?.event === 'Interrupt') return 'the person interrupted the agent';
  return session.ended ? 'the agent ended its reply, and the session was closed' : 'the agent ended its reply';
}

// the time of the prompt that opened the turn (counted as the export counts them)
/** @type {(session: Session, turn: number) => string | null} */
function promptTimeOf(session, turn) {
  let count = 0;
  for (const event of session.events) if (event.event === 'UserPromptSubmit' && ++count === turn) return event.ts;
  return null;
}

/** @type {() => WrittenBy} */
const by = () => ({ model: model.modelId(), language: model.language() });
/** @type {() => PromptOptions} */
const settings = () => ({ contextTokens: model.contextTokens(), language: model.language() });

// what the model answers to these messages, or null (a request that fails keeps the last part, until the next one)
/** @type {(messages: Message[] | null, kind: 'progress' | 'result' | 'name') => Promise<string | null>} */
async function answerTo(messages, kind) {
  if (!messages) return null;
  const answer = await model.ask(messages, { maxTokens: prompt.replyTokens(kind) });
  return answer.text;
}

// the session's parts as the pages show them
/** @type {(session: Session) => void} */
const announce = session => { if (sessions.has(session.id)) broadcast('session', sessionSummary(session)); };

// runs in the model's queue: what the session got done, as it is now
/** @type {(sessionId: string) => Promise<void>} */
async function makeResult(sessionId) {
  const session = sessions.get(sessionId);
  if (!model.isOn() || !needsResult(session)) return;
  const turn = session.turns, upTo = session.last;
  const result = prompt.resultFromAnswer(await answerTo(prompt.resultMessages(session, { ...settings(), ending: endingOf(session) }), 'result'));
  if (!result || !sessions.has(sessionId)) return; // no LINE, or the session was deleted meanwhile
  repository.saveResult(sessionId, { turn, upTo, ...result }, by());
  announce(session);
}

// runs in the model's queue: what the agent does now
/** @type {(sessionId: string) => Promise<void>} */
async function makeProgress(sessionId) {
  const session = sessions.get(sessionId);
  if (!model.isOn() || !needsProgress(session)) return;
  const turn = session.turns, upTo = session.last;
  const progress = prompt.progressFromAnswer(await answerTo(prompt.progressMessages(session, settings()), 'progress'));
  // no HEADLINE, the session was deleted, or the turn ended meanwhile (its result says the rest)
  if (!progress || !sessions.has(sessionId) || !session.busy || session.turns !== turn) return;
  repository.saveProgress(sessionId, { turn, upTo, ...progress }, by());
  announce(session);
}

// runs in the model's queue: a name for a turn that ended
/** @type {(sessionId: string, turn: number) => Promise<void>} */
async function makeName(sessionId, turn) {
  const session = sessions.get(sessionId);
  if (!model.isOn() || !needsName(session, turn)) return;
  const promptAt = promptTimeOf(session, turn);
  if (!promptAt) return;
  const name = prompt.nameFromAnswer(await answerTo(prompt.nameMessages(session, turn, settings()), 'name'));
  if (!name || !sessions.has(sessionId)) return;
  repository.saveTurnName(sessionId, { turn, promptAt, name }, by());
  announce(session);
}

// The model was turned on, or now runs elsewhere: the sessions that still run get their parts now, not at their next turn
model.onSettingsChange((settingsNow, before) => {
  /** @type {('provider' | 'url' | 'model')[]} */
  const connection = ['provider', 'url', 'model'];
  if (!model.isOn() || connection.every(field => settingsNow[field] === before[field])) return;
  for (const session of sessions.values()) {
    if (session.ended) continue;
    if (needsProgress(session)) queueProgress(session.id);
    noteTurnEnd(session);
  }
});

// a deleted session takes its summary with it
/** @type {(sessionId: string) => void} */
const removeSummaryOf = sessionId => repository.removeSummaryOf(sessionId);

module.exports = { REFRESH_CHECK_MS, refreshBusySessions, noteTurnEnds, removeSummaryOf, removeSummariesOfKeys: repository.removeSummariesOfKeys, clearSummaries: repository.clearSummaries };
