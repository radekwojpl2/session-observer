#!/usr/bin/env node
// session-observer for GitHub Copilot CLI: writes this copy's hooks to a file of their own,
// $COPILOT_HOME/hooks/session-observer.json (by default ~/.copilot/hooks), so Copilot sessions show up on the same
// dashboard. The installer is server/lib/agents/copilot/setup.js.
//
//   node scripts/setup-copilot.js           add or update the hooks (run it again after moving this folder)
//   node scripts/setup-copilot.js --remove  take them out again
'use strict';
const { install, remove, installer } = require('../server/lib/agents/copilot/setup');

try {
  if (process.argv.includes('--remove')) {
    const removed = remove();
    console.log(removed ? `Removed ${removed}.` : 'There are no Session Observer hooks for Copilot CLI.');
  } else {
    console.log(`Added the Session Observer hooks: ${install()}.`);
    console.log(`Next: ${installer.next} Then open http://localhost:4777.`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
