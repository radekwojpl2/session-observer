// The name Codex gives each session ("thread"): Codex keeps it in session_index.jsonl in its home folder, one line
// { id, thread_name, updated_at } per name it gives, the newest last. The home folder is the one above the "sessions"
// folder that holds the session's rollout file (CODEX_HOME, or ~/.codex, when the rollout is elsewhere).
'use strict';
const os = require('os');
const path = require('path');
const { FileTail } = require('../../building-blocks/file-tail');
const { sessionById, setAgentTitle } = require('../kit/sessions');

const INDEX_FILE = 'session_index.jsonl';
const ROLLOUT_FOLDERS = new Set(['sessions', 'archived_sessions']);

const indexes = new Map(); // index file → { tail, names: Map(thread id → its newest name) }

// the session index beside the folders that hold the rollout file
function indexFileOf(transcriptPath) {
  let dir = path.dirname(transcriptPath || '');
  for (let parent = path.dirname(dir); parent !== dir; dir = parent, parent = path.dirname(dir)) {
    if (ROLLOUT_FOLDERS.has(path.basename(dir))) return path.join(parent, INDEX_FILE);
  }
  return path.join(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), INDEX_FILE);
}

function indexOf(file) {
  let index = indexes.get(file);
  if (!index) {
    index = { tail: new FileTail(file), names: new Map() };
    indexes.set(file, index);
  }
  return index;
}

// reads the lines Codex added to the index since the last read, and gives the session its newest name. A new name of
// another session the server holds goes to that session too (the pages see it with that session's next change).
function readCodexThreadName(session) {
  const index = indexOf(indexFileOf(session.transcript_path));
  for (const line of index.tail.readNewLines()) {
    let row;
    try { row = JSON.parse(line); } catch { continue; }
    if (typeof row?.id !== 'string' || typeof row.thread_name !== 'string' || !row.thread_name.trim()) continue;
    index.names.set(row.id, row.thread_name);
    const other = row.id !== session.id && sessionById(row.id);
    if (other) setAgentTitle(other, row.thread_name);
  }
  const name = index.names.get(session.id);
  if (name) setAgentTitle(session, name);
}

const resetCodexThreadNames = () => indexes.clear();

module.exports = { readCodexThreadName, resetCodexThreadNames, indexFileOf };
