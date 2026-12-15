// The name pi or omp gives a session, from its session file. pi writes a `session_info` row { name } when you name the
// session (/name); omp writes a `title_change` row { title, source } each time it names it (on its own after the first
// prompt, or when you rename it), and keeps the newest in a fixed slot on the file's first line too. The newest row counts.
'use strict';
const { setAgentTitle } = require('../kit/sessions');

// omp puts an icon from a symbol font (Nerd Font) before its names ("\u{F0DC8} DATA: Create data.txt"): a private-use
// character, which shows as an empty box on the page
const PRIVATE_USE = /[\u{E000}-\u{F8FF}\u{F0000}-\u{FFFFD}\u{100000}-\u{10FFFD}]/gu;

function sessionNameOf(row) {
  if (row?.type === 'session_info') return row.name;
  if (row?.type === 'title_change') return row.title;
  return null;
}

// one row of the session file: a new name of the session, or nothing. (An empty name, pi's way to clear it, keeps
// the last one.)
function readPiSessionName(session, row) {
  const name = sessionNameOf(row);
  if (typeof name === 'string') setAgentTitle(session, name.replace(PRIVATE_USE, ''));
}

module.exports = { readPiSessionName, sessionNameOf };
