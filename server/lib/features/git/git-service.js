// Git service: finds the commits each `git commit` call of a session made (git-calls.js keeps the calls) and adds them
// to the session; open pages hear of it. Its commits are those that the repository's reflogs list with a commit time
// between the call's start and its result. Each repository is read once per round, and one round runs at a time.
'use strict';
/**
 * @import { Session } from '../sessions/session-types'
 * @import { GitLookup, ReflogCommit } from './git-types'
 */
const { broadcast } = require('../../building-blocks/live-updates');
const { sessionSummary } = require('../sessions/sessions');
const { takeWaitingSessions, gitOf } = require('./git-calls');
const { reflogCommits } = require('./git-repository');

/** @type {Promise<void> | null} */
let round = null; // the round that runs, until it ends

// the commits of one call: those made from the second it started to the second its result came
/** @type {(lookup: GitLookup, commits: ReflogCommit[]) => ReflogCommit[]} */
function commitsOfCall(lookup, commits) {
  const from = Math.floor(Date.parse(lookup.from) / 1000), to = Math.ceil(Date.parse(lookup.to) / 1000);
  return commits.filter(commit => commit.time >= from && commit.time <= to);
}

// adds the commits to the session, each once, oldest first; true when any was new
/** @type {(session: Session, lookup: GitLookup, commits: ReflogCommit[]) => boolean} */
function addCommits(session, lookup, commits) {
  const known = session.git?.commits || [];
  let added = false;
  for (const commit of commits) {
    if (known.some(each => each.sha === commit.sha)) continue;
    gitOf(session).commits.push({ sha: commit.sha, subject: commit.subject, branch: commit.branch, time: new Date(commit.time * 1000).toISOString(), folder: lookup.folder, seq: lookup.seq });
    added = true;
  }
  if (added) gitOf(session).commits.sort((a, b) => a.time.localeCompare(b.time));
  return added;
}

async function lookUpWaiting() {
  const waiting = takeWaitingSessions().map(session => ({ session, lookups: session.gitLookups.splice(0) }));
  /** @type {Map<string, ReflogCommit[]>} */
  const commitsByFolder = new Map();
  for (const { lookups } of waiting) for (const lookup of lookups) commitsByFolder.set(lookup.folder, []);
  for (const folder of commitsByFolder.keys()) commitsByFolder.set(folder, await reflogCommits(folder));
  for (const { session, lookups } of waiting) {
    let changed = false;
    for (const lookup of lookups) if (addCommits(session, lookup, commitsOfCall(lookup, commitsByFolder.get(lookup.folder) || []))) changed = true;
    if (changed) broadcast('session', sessionSummary(session));
  }
}

// looks up the commit calls that wait; resolves when they are done. While a round runs, the calls that come wait for
// the next one (the log's next read starts it).
/** @type {() => Promise<void>} */
function resolveGitWork() {
  if (round) return round;
  round = lookUpWaiting().catch(() => { /* a repository that cannot be read keeps no commits */ }).finally(() => { round = null; });
  return round;
}

module.exports = { resolveGitWork };
