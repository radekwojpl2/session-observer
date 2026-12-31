#!/usr/bin/env node
// Optional Claude Code status line filter: records the window metadata and the usage limits, and passes the original
// input through. scripts/setup-statusline.js puts it before the user's own status line command.
//   --quiet: prints nothing, for a user with no status line of their own
'use strict';

async function main() {
  /** @type {Buffer[]} */
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  const input = Buffer.concat(chunks);
  if (!process.argv.includes('--quiet')) process.stdout.write(input);
  // each on its own: the existing status line stays usable, and one that fails does not stop the other
  try {
    const { recordStatuslineContext } = require('../server/lib/features/sessions/observed-context-repository');
    recordStatuslineContext(JSON.parse(input.toString('utf8')));
  } catch { /* the next status line tries again */ }
  try {
    const { noteStatusLineLimits } = require('../server/lib/agents/claude/limits');
    noteStatusLineLimits(JSON.parse(input.toString('utf8')));
  } catch { /* the next status line tries again */ }
}

main().catch(() => {});
