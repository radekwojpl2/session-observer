// Event log service: takes the log's new events into the sessions in memory (features/sessions), tells the open pages,
// loads older days, deletes a session and clears the log, with everything kept beside them.
'use strict';
const { LOAD_DAYS } = require('../../building-blocks/config');
const { broadcast, startBroadcasting, withoutBroadcasting } = require('../../building-blocks/live-updates');
const { clearTranscriptRowsCache } = require('../../building-blocks/transcript-rows');
const { sessions, sessionSummary } = require('../sessions/sessions');
const { loadPins, setPin, clearPins, pinnedIds } = require('../sessions/pins-repository');
const { removeObservedContext, clearObservedContext } = require('../sessions/observed-context-repository');
const { refreshObservedContexts } = require('../sessions/tracking/observed-context');
const transcripts = require('../sessions/transcript-reader');
const analyses = require('../analyses/analyses-service');
const repository = require('./event-log-repository');

// the log's new events, into the sessions; open pages hear of each event and of each session it changed.
// includeOlderPins: read the pinned sessions' files even from day folders older than the loaded ones.
function readNewLogEvents(includeOlderPins = false) {
  const fresh = repository.readNewEvents(includeOlderPins ? pinnedIds() : []);
  for (const event of fresh) transcripts.ingestEvent(event);
  const touched = new Set();
  for (const event of fresh) {
    broadcast('event', event);
    const session = sessions.get(event.session_id);
    if (session) touched.add(session);
    // a session newly linked to its parent, or to the call that started it, may be a subagent the parent counts (omp's
    // task): the parent's summary changes too
    if (session?.parentsChanged) {
      session.parentsChanged = false;
      for (const parent of session.parentCandidates || []) if (sessions.has(parent.id)) touched.add(sessions.get(parent.id));
    }
  }
  for (const session of touched) broadcast('session', sessionSummary(session));
  return fresh.length;
}

// everything already in the log, then every transcript once, before any page is told about changes
function loadExistingEvents() {
  loadPins();
  readNewLogEvents(true);
  refreshObservedContexts(sessions.values());
  transcripts.cancelScheduledReads();
  for (const session of sessions.values()) {
    try { transcripts.readTranscripts(session); } catch { /* ignore */ }
  }
  startBroadcasting();
}

// live sessions: keep picking up model steps even between hook events
function pollBusyTranscripts() {
  for (const session of refreshObservedContexts(sessions.values())) broadcast('session', sessionSummary(session));
  for (const session of sessions.values()) {
    if (session.busy && session.transcript_path) transcripts.scheduleTranscriptRead(session, 0);
  }
}

// what is loaded, and whether older days are left
function logHistory() {
  return { loadedFrom: repository.loadedFromDay(), olderDays: repository.olderDays().length, loadDays: LOAD_DAYS };
}

// the next LOAD_DAYS day folders (that exist) before the loaded ones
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
  sessions.clear();
  transcripts.resetTranscriptState();
  clearTranscriptRowsCache();
  broadcast('reset', {});
}

// one session, its files and what is kept beside it; false when the server holds no such session
function deleteSession(sessionId) {
  const session = sessions.get(sessionId);
  if (!session) return false;
  readNewLogEvents(); // take in what was appended just before this delete, so it isn't read again afterwards
  setPin(sessionId, false);
  removeObservedContext(sessionId);
  analyses.removeReportsOf(sessionId);
  broadcast('analyses', { id: sessionId, reports: [] });
  repository.removeSessionFiles(sessionId);
  transcripts.clearSessionState(sessionId, session);
  clearTranscriptRowsCache(session);
  sessions.delete(sessionId);
  broadcast('session-deleted', { id: sessionId });
  return true;
}

module.exports = {
  protectDataDir: repository.protectDataDir,
  readNewLogEvents, loadExistingEvents, pollBusyTranscripts, logHistory, loadOlderDays, clearLog, deleteSession,
};
