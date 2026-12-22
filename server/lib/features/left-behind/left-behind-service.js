// Left behind service: what sessions left on disk: their scratchpad folders, git worktrees, and files in a repository that
// git does not track. It is read when the Overview's card or Storage asks, and never on an event. It only reads. Requests
// for the same thing while it is being read share the answer.
'use strict';
const path = require('path');
const { sessions, isAgentOpen } = require('../sessions/sessions');
const { measureFolder } = require('./left-behind-repository');
const { leftWorktrees, untrackedFilesOf, mapFew } = require('./worktrees');

const reading = new Map(); // what is read → its promise
function shared(key, read) {
  if (!reading.has(key)) reading.set(key, read().finally(() => reading.delete(key)));
  return reading.get(key);
}

// the session's scratchpad, measured (left-behind-repository.js); null: it has none
function scratchpadOf(session) {
  const folder = session.scratchpad;
  return folder && path.isAbsolute(folder) ? shared('folder ' + folder, () => measureFolder(folder)) : Promise.resolve(null);
}

// { scratchpad: { path, files, bytes, lastChange, largest } or null, worktrees, untracked: { count, files } } (worktrees.js)
const sessionLeftBehind = session => shared('session ' + session.id, async () => {
  const [scratchpad, worktrees] = await Promise.all([scratchpadOf(session), leftWorktrees([session], [...sessions.values()])]);
  return { scratchpad, worktrees, untracked: await untrackedFilesOf(session, worktrees) };
});

// What all the loaded sessions left: { scratchpads: [{ session, open, last, path, files, moreFiles?, bytes }], worktrees }.
// The largest scratchpads come first, and empty ones are left out. session: its id, of the last active one when a folder is
// of several; open: its agent runs
const allLeftBehind = () => shared('all', async () => {
  const all = [...sessions.values()], byFolder = new Map();
  for (const session of all) if (session.scratchpad && !(byFolder.get(session.scratchpad)?.last > session.last)) byFolder.set(session.scratchpad, session);
  const [measured, worktrees] = await Promise.all([
    mapFew([...byFolder.values()], async session => ({ session, folder: await scratchpadOf(session).catch(() => null) })),
    leftWorktrees(all, all),
  ]);
  const scratchpads = measured.filter(({ folder }) => folder?.files).map(({ session, folder: { path: folder, files, moreFiles, bytes } }) =>
    ({ session: session.id, open: isAgentOpen(session), last: session.last, path: folder, files, ...(moreFiles && { moreFiles }), bytes }));
  return { scratchpads: scratchpads.sort((a, b) => b.bytes - a.bytes), worktrees };
});

module.exports = { sessionLeftBehind, allLeftBehind };
