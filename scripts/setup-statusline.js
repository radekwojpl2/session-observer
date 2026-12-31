#!/usr/bin/env node
// Puts Session Observer's filter before your Claude Code status line, so the dashboard gets your usage limits and the
// exact context window. Your status line shows the same text as before. It shows the change to settings.json and asks.
//
//   node scripts/setup-statusline.js            set it up
//   node scripts/setup-statusline.js --remove   take it out again
//   --yes                                       do not ask
//
// Also: npx session-observer@latest statusline [--remove] [--yes]
'use strict';
const readline = require('readline');
const { plannedChange, applyChange, writeLoader, removeLoader } = require('../server/lib/agents/claude/status-line');

/** @type {(question: string) => Promise<boolean>} */
function confirmed(question) {
  return new Promise(resolve => {
    const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
    prompt.once('close', () => resolve(false)); // Ctrl+C or the end of the input: no
    prompt.question(`${question} [y/N] `, answer => { resolve(/^y(?:es)?$/i.test(answer.trim())); prompt.close(); });
  });
}

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter(arg => arg !== '--remove' && arg !== '--yes');
  if (unknown.length) throw new Error(`Unknown option: ${unknown.join(', ')}. Use --remove or --yes.`);
  const removing = args.includes('--remove');
  const change = plannedChange(removing);
  if (!change) {
    if (removing) removeLoader();
    else writeLoader(); // for this copy, when the one before has moved
    console.log(removing ? 'The status line filter is not set up.' : 'The status line filter is set up already.');
    return;
  }
  console.log(`This changes "statusLine" in ${change.file}\n\n  Now:   ${change.before ?? '(none)'}\n  Then:  ${change.after ?? '(none)'}\n`);
  if (!args.includes('--yes') && !(await confirmed('Make this change?'))) {
    console.log('Nothing was changed.');
    process.exitCode = 1;
    return;
  }
  if (!removing) writeLoader(); // first: the command must never name a file that is not there
  applyChange(change);
  if (removing) removeLoader();
  console.log(removing ? 'Removed the status line filter.' : 'The status line filter is set up. The dashboard gets the limits after the next answer of Claude Code.');
}

main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
