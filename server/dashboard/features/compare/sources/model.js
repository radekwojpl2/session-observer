'use strict';
// Session Observer dashboard — Compare, what it reads beside the events: a source is one answer of the server for each
// compared session (what fills its context, what it left behind, what
// git has of it). It is read when it is first drawn, so only while its tab shows, and not on
// each event: once the session went on, its values stay and a Refresh button reads them again. One session's failure
// leaves the others as they are.
/** @type {CompareSources} */
const compareSources = { context: new Map(), left: new Map(), programs: new Map(), changes: new Map() };
/**
 * @param {string} name
 * @returns {name is CompareSourceName}
 */
const isCompareSourceName = name => Object.hasOwn(compareSources, name);

let contextRead = Promise.resolve(); // one context at a time: the server sends the whole conversation
/** @type {CompareSourceReads} */
const COMPARE_SOURCE_READS = {
  context: session => {
    const read = contextRead.then(() => answerOrThrow('GET /api/context', { session: session.id })).then(comparedContextOf);
    contextRead = read.then(() => {}, () => {});
    return read;
  },
  left: session => answerOrThrow('GET /api/sessions/<id>/left-behind', { id: session.id }),
  programs: session => answerOrThrow('GET /api/sessions/<id>/processes', { id: session.id }),
  changes: session => answerOrThrow('GET /api/changes', { session: session.id }).then(comparedChangesOf),
};

// reads it, also again (Retry, Refresh): the values it has stay until the new ones come
/** @type {<Name extends CompareSourceName>(name: Name, session: DashboardSession) => CompareSource<CompareSourceData[Name]>} */
function readCompareSource(name, session) {
  const entries = compareSources[name];
  const entry = entries.get(session.id) || { data: null, error: null, loading: false, last: null };
  entries.set(session.id, entry);
  if (entry.loading) return entry;
  Object.assign(entry, { loading: true, error: null, last: session.last });
  COMPARE_SOURCE_READS[name](session)
    .then(data => { entry.data = data; }, error => Object.assign(entry, { data: null, error: String(error.message || error) }))
    .finally(() => { entry.loading = false; markViewDirty(); });
  return entry;
}

// what is kept of a session's source; asks for it the first time. The sessions taken out of Compare go
/** @type {<Name extends CompareSourceName>(name: Name, session: DashboardSession) => CompareSource<CompareSourceData[Name]>} */
function compareSourceOf(name, session) {
  const known = compareSources[name].get(session.id);
  if (known) return known;
  for (const id of compareSources[name].keys()) if (!compareIds.includes(id)) compareSources[name].delete(id);
  return readCompareSource(name, session);
}

// the session went on after its values were read
/**
 * @param {CompareSource<unknown>} source
 * @param {DashboardSession} session
 */
const isCompareSourceOld = (source, session) => !source.loading && source.data !== null && source.last !== session.last;

// Retry and Refresh: what could not be read of the session, or was read before it went on
/** @param {DashboardSession} session */
function readCompareSourcesAgain(session) {
  const hadFailedDiffs = dropFailedDiffs(session.id);
  for (const name of Object.keys(compareSources).filter(isCompareSourceName)) {
    const source = compareSources[name].get(session.id);
    // (a diff can fail because its file is no longer as the list has it, such as one that was committed since)
    const isListOld = name === 'changes' && hadFailedDiffs;
    if (source && (source.error !== null || isListOld || isCompareSourceOld(source, session))) readCompareSource(name, session);
  }
}

// the server is back: what could not be read is asked for again when it is drawn
function retryCompareSources() {
  dropFailedDiffs();
  for (const entries of Object.values(compareSources)) {
    for (const [id, source] of entries) if (source.error !== null) entries.delete(id);
  }
}

// another server process, or a cleared log
function forgetCompareSources() {
  compareDiffs.clear();
  for (const entries of Object.values(compareSources)) entries.clear();
}
