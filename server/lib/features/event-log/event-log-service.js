// Event log service: takes the log's new events into the sessions in memory (features/sessions), tells the open pages,
// loads older days, deletes a session and clears the log, with everything kept beside them.
'use strict';
/**
 * @import { DeletedDays, LogHistory } from './event-log-types'
 * @import { Session } from '../sessions/session-types'
 */
const { LOAD_DAYS, KEEP_DAYS } = require('../../building-blocks/config');
const { sessionLogName, today, addDays } = require('../../building-blocks/session-logs');
const { startBroadcasting, withoutBroadcasting, isLive } = require('../../building-blocks/live-updates');
const { broadcast } = require('../web/live-messages');
const { clearTranscriptRowsCache } = require('../../building-blocks/transcript-rows');
const { sessions, sessionSummary } = require('../sessions/sessions');
const { loadPins, setPin, clearPins, pinnedIds } = require('../sessions/pins-repository');
const { removeObservedContext, removeObservedContextOfKey, clearObservedContext } = require('../sessions/observed-context-repository');
const { refreshObservedContexts } = require('../sessions/tracking/observed-context');
const transcripts = require('../sessions/transcript-reader');
const analyses = require('../analyses/analyses-service');
const { resolveGitWork } = require('../git/git-service');
const summaries = require('../summaries/summaries-service');
const tags = require('../tags/tags-service');
const repository = require('./event-log-repository');

// the log's new events, into the sessions; open pages hear of each event and of each session it changed.
// includeOlderPins: read the pinned sessions' files even from day folders older than the loaded ones.
function readNewLogEvents(includeOlderPins = false) {
  const fresh = repository.readNewEvents(includeOlderPins ? pinnedIds() : []);
  for (const event of fresh) transcripts.ingestEvent(event);
  /** @type {Set<Session>} */
  const touched = new Set();
  for (const event of fresh) {
    broadcast('event', event);
    const session = sessions.get(event.session_id);
    if (session) touched.add(session);
    // a session newly linked to its parent, or to the call that started it, may be a subagent the parent counts (omp's
    // task): the parent's summary changes too
    if (session?.parentsChanged) {
      session.parentsChanged = false;
      for (const { id } of session.parentCandidates || []) {
        const parent = sessions.get(id);
        if (parent) touched.add(parent);
      }
    }
  }
  for (const session of touched) broadcast('session', sessionSummary(session));
  resolveGitWork(); // the commits of its `git commit` calls, found in their repositories (features/git)
  if (isLive()) {
    summaries.noteTurnEnds(fresh); // a session whose turn ended waits for a summary (features/summaries)
    tags.noteEvents(fresh); // and, after its first turn and when it ends, for its tags (features/tags)
  }
  return fresh.length;
}

// everything already in the log, then every transcript once, before any page is told about changes
function loadExistingEvents() {
  loadPins();
  applyRetention({ atStart: true }); // OBSERVER_KEEP_DAYS, after the pins (they are kept) and before the older days are read
  readNewLogEvents(true);
  refreshObservedContexts(sessions.values());
  transcripts.cancelScheduledReads();
  for (const session of sessions.values()) {
    try { transcripts.readTranscripts(session); } catch { /* ignore */ }
  }
  startBroadcasting();
  tags.start(); // the sessions that ended a turn, or ended, while the server was down (features/tags)
}

// live sessions: keep picking up model steps even between hook events
function pollBusyTranscripts() {
  for (const session of refreshObservedContexts(sessions.values())) broadcast('session', sessionSummary(session));
  for (const session of sessions.values()) {
    if (session.busy && session.transcript_path) transcripts.scheduleTranscriptRead(session, 0);
  }
}

// what is loaded, and whether older days are left
/** @type {() => LogHistory} */
function logHistory() {
  return { loadedFrom: repository.loadedFromDay(), olderDays: repository.olderDays().length, loadDays: LOAD_DAYS };
}

// the next LOAD_DAYS day folders (that exist) before the loaded ones
/** @type {() => LogHistory} */
function loadOlderDays() {
  const older = repository.olderDays();
  if (!older.length) return logHistory();
  readNewLogEvents(); // live events that came just before: these still go out one by one
  const known = new Set(sessions.keys());
  repository.loadOlderDayFolders(older);
  // The older days go out as one 'history' message, not event by event: each page then reloads its sessions and
  // the events of its scope and range once. (The reads other sessions have scheduled stay: a live Stop waits on one.)
  withoutBroadcasting(() => {
    readNewLogEvents();
    refreshObservedContexts(sessions.values());
    for (const session of sessions.values()) {
      if (known.has(session.id)) continue;
      try { transcripts.readTranscripts(session); } catch { /* ignore */ }
    }
  });
  broadcast('history', logHistory());
  return logHistory();
}

// every session, its files and what is kept beside them; open pages start again
function clearLog() {
  clearPins();
  clearObservedContext();
  repository.removeAllFiles();
  try { analyses.removeAllReports(); } catch { /* ignore */ } // the sessions' reports
  summaries.clearSummaries();
  tags.clearTags();
  sessions.clear();
  transcripts.resetTranscriptState();
  clearTranscriptRowsCache();
  broadcast('reset', {});
}

// one session, its files and what is kept beside it; false when the server holds no such session
/** @type {(sessionId: string) => boolean} */
function deleteSession(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) return false;
  readNewLogEvents(); // take in what was appended just before this delete, so it isn't read again afterwards
  setPin(sessionId, false);
  removeObservedContext(sessionId);
  analyses.removeReportsOf(sessionId);
  summaries.removeSummaryOf(sessionId);
  tags.removeTagsOf(sessionId);
  broadcast('analyses', { id: sessionId, reports: [] });
  repository.removeSessionFiles(sessionId);
  transcripts.clearSessionState(sessionId, session);
  clearTranscriptRowsCache(session);
  sessions.delete(sessionId);
  broadcast('session-deleted', { id: sessionId });
  return true;
}

// The day folders before `day` (YYYY-MM-DD, at most today: today's folder always stays), with their sessions and what
// is kept beside them (reports, context windows), but the pinned sessions. Open pages start again when a session they
// hold went, or else hear the history changed, when anything did. Only the sessions with no file left go from memory,
// with their reports and context windows. Returns { days, sessions, bytes, keptPinned, failed }. readFirst: false at
// start, where nothing is read yet (the old days are deleted unread).
/** @type {(day: string, options?: { readFirst?: boolean }) => DeletedDays} */
function deleteDaysBefore(day, { readFirst = true } = {}) {
  if (readFirst) readNewLogEvents(); // take in what was appended just before, so it isn't read again afterwards
  const keep = new Set(pinnedIds().map(sessionLogName));
  const removed = repository.removeDaysBefore(day, keep);
  const removedNames = new Set(removed.names);
  let pagesHoldAny = false;
  for (const name of removed.names) {
    const key = name.replace(/[.]jsonl$/, '');
    if (analyses.removeReportsOfKey(key)) pagesHoldAny = true; // Home lists every session's reports
    removeObservedContextOfKey(key);
  }
  const removedKeys = removed.names.map(name => name.replace(/[.]jsonl$/, ''));
  summaries.removeSummariesOfKeys(removedKeys);
  tags.removeTagsOfKeys(removedKeys);
  for (const [sessionId, session] of sessions) {
    if (!removedNames.has(sessionLogName(sessionId))) continue;
    transcripts.clearSessionState(sessionId, session);
    clearTranscriptRowsCache(session);
    sessions.delete(sessionId);
    pagesHoldAny = true;
  }
  if (removed.failed.length) console.error(`session-observer: could not delete ${removed.failed.length} session files (kept, tried again next time): ${removed.failed.join(', ')}`);
  if (pagesHoldAny) broadcast('reset', {});
  else if (removed.names.length || removed.days.length) broadcast('history', logHistory());
  return { days: removed.days.length, sessions: removed.names.length, bytes: removed.bytes, keptPinned: removed.keptPinned, failed: removed.failed.length };
}

// OBSERVER_KEEP_DAYS: the day folders older than that many days go (at start, before they are read, and once a day)
const keptFromDay = () => (KEEP_DAYS ? addDays(today(), 1 - KEEP_DAYS) : null);
/** @type {(options?: { atStart?: boolean }) => DeletedDays | null} */
function applyRetention({ atStart = false } = {}) {
  const from = keptFromDay();
  if (!from) return null;
  try {
    const result = deleteDaysBefore(from, { readFirst: !atStart });
    if (result.sessions) console.log(`session-observer: removed ${result.sessions} sessions logged before ${from} (OBSERVER_KEEP_DAYS=${KEEP_DAYS})`);
    return result;
  } catch (error) {
    console.error('session-observer: removing old days failed:', /** @type {Error} */ (error).message);
    return null;
  }
}

module.exports = {
  protectDataDir: repository.protectDataDir,
  readNewLogEvents, loadExistingEvents, pollBusyTranscripts, logHistory, loadOlderDays, clearLog, deleteSession,
  deleteDaysBefore, applyRetention, keptFromDay,
};
