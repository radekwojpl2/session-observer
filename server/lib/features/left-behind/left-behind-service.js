// Left behind service: what sessions left on disk: their scratchpad folders, git worktrees, and files in a repository that
// git does not track. It is read when the Overview's card or Storage asks, and never on an event. It only reads. Requests
// for the same thing while it is being read share the answer.
'use strict';
/**
 * @import { Session } from '../sessions/session-types'
 * @import { LeftScratchpad, LeftWorktree, MeasuredFolder, UntrackedFiles } from './left-behind-types'
 */
const path = require('path');
const { sessions, isAgentOpen } = require('../sessions/sessions');
const { measureFolder } = require('./left-behind-repository');
const { leftWorktrees, untrackedFilesOf, mapFew } = require('./worktrees');

/** @type {Map<string, Promise<unknown>>} */
const reading = new Map(); // what is read → its promise
/**
 * @template Result
 * @param {string} key
 * @param {() => Promise<Result>} read
 * @returns {Promise<Result>}
 */
function shared(key, read) {
  if (!reading.has(key)) reading.set(key, read().finally(() => reading.delete(key)));
  return /** @type {Promise<Result>} */ (reading.get(key));
}

// the session's scratchpad, measured (left-behind-repository.js); null: it has none
/** @type {(session: Session) => Promise<MeasuredFolder | null>} */
function scratchpadOf(session) {
  const folder = session.scratchpad;
  return folder && path.isAbsolute(folder) ? shared('folder ' + folder, () => measureFolder(folder)) : Promise.resolve(null);
}

// { scratchpad: { path, files, bytes, lastChange, largest } or null, worktrees, untracked: { count, files } } (worktrees.js)
/** @type {(session: Session) => Promise<{ scratchpad: MeasuredFolder | null, worktrees: LeftWorktree[], untracked: UntrackedFiles }>} */
const sessionLeftBehind = session => shared('session ' + session.id, async () => {
  const [scratchpad, worktrees] = await Promise.all([scratchpadOf(session), leftWorktrees([session], [...sessions.values()])]);
  return { scratchpad, worktrees, untracked: await untrackedFilesOf(session, worktrees) };
});

// What all the loaded sessions left: { scratchpads: [{ session, open, last, path, files, moreFiles?, bytes }], worktrees }.
// The largest scratchpads come first, and empty ones are left out. session: its id, of the last active one when a folder is
// of several; open: its agent runs
/** @type {() => Promise<{ scratchpads: LeftScratchpad[], worktrees: LeftWorktree[] }>} */
const allLeftBehind = () => shared('all', async () => {
  const all = [...sessions.values()];
  /** @type {Map<string, Session>} */
  const byFolder = new Map();
  for (const session of all) if (session.scratchpad && !((byFolder.get(session.scratchpad)?.last ?? '') > (session.last ?? ''))) byFolder.set(session.scratchpad, session);
  const [measured, worktrees] = await Promise.all([
    mapFew([...byFolder.values()], async session => ({ session, folder: await scratchpadOf(session).catch(() => null) })),
    leftWorktrees(all, all),
  ]);
  const scratchpads = measured.flatMap(({ session, folder }) => {
    if (!folder?.files) return [];
    const { path: folderPath, files, moreFiles, bytes } = folder;
    return [{ session: session.id, open: isAgentOpen(session), last: session.last, path: folderPath, files, ...(moreFiles && { moreFiles }), bytes }];
  });
  return { scratchpads: scratchpads.sort((a, b) => b.bytes - a.bytes), worktrees };
});

module.exports = { sessionLeftBehind, allLeftBehind };
