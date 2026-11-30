#!/usr/bin/env node
// Adds the Session Observer extension to pi and omp (oh-my-pi), or removes it (--remove). Their sessions then show on
// the same dashboard as Claude Code's, Codex's and OpenCode's. The installer is server/lib/features/agents/pi/setup.js.
//
//   node scripts/setup-pi.js            install for each of pi and omp that is set up here (~/.pi, ~/.omp)
//   node scripts/setup-pi.js pi omp     install for these, set up or not
//   node scripts/setup-pi.js --remove   take it out again (of both, unless named)
//   node scripts/setup-pi.js omp --data-dir ~/.omp/session-observer
//                                       log to this folder instead of ~/.claude/session-observer, however the agent
//                                       starts (a sandbox that hides ~/.claude, a scheduled run without your shell's
//                                       variables). OBSERVER_DATA_DIR still wins when it is set. Give the dashboard
//                                       server the same folder.
//
// The file points at this copy: run this again after moving it. Restart pi / omp, or run /reload, to load it.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { agentDirs, install, remove } = require('../server/lib/features/agents/pi/setup');

// a folder as given on the command line: ~ is the home folder, and a relative path is from here
const expandHome = dir => path.resolve(dir === '~' || /^~[\\/]/.test(dir) ? path.join(os.homedir(), dir.slice(1)) : dir);

function main() {
  const AGENTS = agentDirs();
  const args = process.argv.slice(2);
  const removing = args.includes('--remove');
  const dataDirAt = args.indexOf('--data-dir');
  if (dataDirAt >= 0 && (!args[dataDirAt + 1] || args[dataDirAt + 1].startsWith('--'))) {
    console.error('--data-dir needs a folder, e.g. --data-dir ~/.omp/session-observer');
    process.exit(1);
  }
  const dataDir = dataDirAt >= 0 ? expandHome(args[dataDirAt + 1]) : null;
  const named = args.filter((arg, index) => !arg.startsWith('--') && (dataDirAt < 0 || index !== dataDirAt + 1));
  const unknown = named.filter(name => !AGENTS[name]);
  if (unknown.length) {
    console.error(`Unknown agent: ${unknown.join(', ')}. Use pi, omp or both.`);
    process.exit(1);
  }
  let agents = named.length ? named.map(name => AGENTS[name]) : Object.values(AGENTS);
  if (!named.length && !removing) {
    agents = agents.filter(agent => fs.existsSync(agent.home) || fs.existsSync(agent.dir));
    if (!agents.length) {
      console.error('Neither pi (~/.pi) nor omp (~/.omp) is set up here. Name one to install anyway: node scripts/setup-pi.js pi');
      process.exit(1);
    }
  }
  let ok = true;
  for (const agent of agents) {
    try {
      if (removing) {
        const file = remove(agent);
        if (file) console.log(`${agent.name}: removed ${file}`);
      } else {
        console.log(`${agent.name}: installed ${install(agent, dataDir)}${dataDir ? `, logging to ${dataDir}` : ''}`);
      }
    } catch (error) {
      console.error(error.message);
      ok = false;
    }
  }
  if (!removing && ok) console.log('Restart pi / omp (or run /reload) to load it. The dashboard starts with the first session.');
  if (!removing && ok && dataDir) console.log(`Start the dashboard server with OBSERVER_DATA_DIR=${dataDir} so it reads the same folder.`);
  process.exit(ok ? 0 : 1);
}

if (require.main === module) main();
