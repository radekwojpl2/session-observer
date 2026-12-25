#!/usr/bin/env node
// session-observer for the Codex CLI: adds this plugin's hooks to the user's Codex hooks file
// ($CODEX_HOME/hooks.json, by default ~/.codex/hooks.json), so Codex sessions show up on the same dashboard as
// Claude Code's. The Codex desktop app can load the hooks from the plugin itself (.codex-plugin/plugin.json) instead.
// The installer is server/lib/agents/codex/setup.js.
//
//   node scripts/setup-codex.js           add or update the hooks (safe to run again, e.g. after moving this folder)
//   node scripts/setup-codex.js --remove  take them out again
//
// Other hooks in the file are kept as they are. Codex runs a new or changed hook only after you trust it: run /hooks
// in Codex once after this.
'use strict';
const { install, remove } = require('../server/lib/agents/codex/setup');

try {
  if (process.argv.includes('--remove')) {
    console.log(`Removed the Session Observer hooks from ${remove()}.`);
  } else {
    console.log(`Added the Session Observer hooks to ${install()}.`);
    console.log('Next: start Codex, run /hooks and trust the new hooks. Then open http://localhost:4777.');
    console.log('If you move or update this folder, run this script again from the new place.');
  }
} catch (error) {
  console.error(/** @type {Error} */ (error).message);
  process.exit(1);
}
