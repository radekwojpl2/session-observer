#!/usr/bin/env node
// Type-checks the JavaScript with the TypeScript of tools/typecheck/package-lock.json: it reads the JSDoc types and
// writes no files. CI and people run the same command: node scripts/typecheck.js. Once before it, install the checker:
// npm install --prefix tools/typecheck
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
// each lists, in "include", the folders that are typed: the Node code, and the dashboard's browser scripts
const CONFIGS = ['tsconfig.json', 'server/dashboard/tsconfig.json'];
const COMPILER = path.join(ROOT, 'tools', 'typecheck', 'node_modules', 'typescript', 'bin', 'tsc');

function main() {
  if (!fs.existsSync(COMPILER)) {
    console.error('✘ TypeScript is not installed: run "npm install --prefix tools/typecheck" first');
    return 1;
  }
  let failed = false;
  for (const config of CONFIGS) {
    const result = spawnSync(process.execPath, [COMPILER, '--project', config], { cwd: ROOT, stdio: 'inherit' });
    if (result.error) console.error(`✘ ${config}: ${result.error.message}`);
    if (result.status !== 0) failed = true;
    else console.log(`✔ ${config}: no type errors`);
  }
  return failed ? 1 : 0;
}

process.exitCode = main();
