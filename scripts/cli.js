#!/usr/bin/env node
// The session-observer command (the "bin" in package.json). Runs from a terminal with no clone:
//   npx session-observer@latest update        (also pnpm dlx, yarn dlx and bunx)
//   npx github:radekwojpl2/session-observer update
// and from the update skill. `update` updates the Claude Code plugin from its marketplace, then restarts the dashboard
// server with the new version. Zero dependencies: it ships alone in the npm package, so it requires nothing of this
// repository.
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const MARKETPLACE = 'session-observer-marketplace';
const PLUGIN = `session-observer@${MARKETPLACE}`;
const REPOSITORY = 'radekwojpl2/session-observer';
const PORT = Number(process.env.OBSERVER_PORT || 4777);
const SCOPES = ['user', 'project', 'local'];

const USAGE = `Usage: session-observer <command>

Commands:
  update   Update the Session Observer plugin in Claude Code and restart its dashboard

Examples:
  npx session-observer@latest update
  npx github:${REPOSITORY} update`;

// A failure to report: its message is printed, with no stack trace, and the command exits 1.
class CliError extends Error {}

// The file that runs `name` from the PATH, or null. On Windows npm installs claude as claude.cmd, so PATHEXT counts.
function findOnPath(name) {
  const windows = process.platform === 'win32';
  const extensions = windows ? (process.env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean) : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter).filter(Boolean)) {
    for (const extension of extensions) {
      const file = path.join(dir, name + extension);
      try {
        if (!fs.statSync(file).isFile()) continue;
        if (!windows) fs.accessSync(file, fs.constants.X_OK);
        return file;
      } catch { /* not in this folder */ }
    }
  }
  return null;
}

// Runs claude with fixed arguments. Its output goes to the terminal, or is returned with `capture`. A .cmd or .bat
// file runs only through the shell; the arguments are this file's constants, so joining them is safe.
function claude(bin, args, { capture = false } = {}) {
  const shell = /\.(cmd|bat)$/i.test(bin);
  const options = { encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', shell };
  const result = shell ? spawnSync(`"${bin}" ${args.join(' ')}`, options) : spawnSync(bin, args, options);
  const command = `claude ${args.join(' ')}`;
  if (result.error) throw new CliError(`"${command}" did not run: ${result.error.message}`);
  if (result.status !== 0) {
    if (capture) process.stderr.write(result.stderr || result.stdout || '');
    throw new CliError(`"${command}" failed (exit code ${result.status}). The dashboard server was not restarted.`);
  }
  return result.stdout;
}

// Session Observer as `claude plugin list --json` lists it ({ id, version, scope, installPath, … }), or null. Of more
// than one install, the user-scope one.
function installedPlugin(bin) {
  const output = claude(bin, ['plugin', 'list', '--json'], { capture: true });
  let plugins;
  try { plugins = JSON.parse(output.slice(output.indexOf('['))); } catch {
    throw new CliError('Could not read the plugin list from "claude plugin list --json". Update Claude Code and run this again.');
  }
  const installs = plugins.filter((plugin) => plugin.id === PLUGIN);
  return installs.find((plugin) => plugin.scope === 'user') || installs[0] || null;
}

function update() {
  const bin = findOnPath('claude');
  if (!bin) {
    throw new CliError('The Claude Code CLI ("claude") was not found on the PATH. Install Claude Code, or add it to the PATH, and run this again.');
  }
  const before = installedPlugin(bin);
  if (!before) {
    throw new CliError(['Session Observer is not installed in Claude Code. Install it with:',
      `  claude plugin marketplace add ${REPOSITORY}`, `  claude plugin install ${PLUGIN}`].join('\n'));
  }
  console.log(`Session Observer ${before.version} is installed. Updating…`);
  claude(bin, ['plugin', 'marketplace', 'update', MARKETPLACE]);
  claude(bin, ['plugin', 'update', PLUGIN]);
  let after = installedPlugin(bin);

  // Claude Code picks up an update only when the version changes. Reinstall to get the newest commit.
  const reinstall = after && after.version === before.version;
  if (reinstall) {
    console.log(`The version is still ${before.version}. Reinstalling to get the newest commit…`);
    const scope = SCOPES.includes(before.scope) ? ['--scope', before.scope] : [];
    claude(bin, ['plugin', 'uninstall', PLUGIN, '--keep-data', ...scope]);
    try {
      claude(bin, ['plugin', 'install', PLUGIN, ...scope]);
    } catch (error) {
      throw new CliError(`${error.message}\nSession Observer is now uninstalled. Install it again with:\n  claude plugin install ${PLUGIN} ${scope.join(' ')}`.trimEnd());
    }
    after = installedPlugin(bin);
  }
  if (!after || !after.installPath) throw new CliError('After the update, "claude plugin list" does not show where Session Observer is installed.');

  // The old server keeps running until it is stopped: restart.js of the new version stops it and starts the newest.
  const restart = spawnSync(process.execPath, [path.join(after.installPath, 'scripts', 'restart.js')], { stdio: 'inherit' });
  console.log('');
  console.log(reinstall ? `Session Observer was reinstalled at version ${after.version}.` : `Session Observer ${before.version} → ${after.version}`);
  if (restart.status !== 0) throw new CliError(`The plugin is updated, but the dashboard server did not restart (exit code ${restart.status}).`);
  console.log(`Dashboard: http://127.0.0.1:${PORT}`);
  console.log('Restart Claude Code so the new hooks load: it reads hooks when a session starts.');
}

function main(args) {
  const [command, ...rest] = args;
  if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
    console.log(USAGE);
    return;
  }
  if (command === 'update' && !rest.length) {
    update();
    return;
  }
  console.error(`Unknown command: ${args.join(' ')}\n\n${USAGE}`);
  process.exitCode = 1;
}

try {
  main(process.argv.slice(2));
} catch (error) {
  if (!(error instanceof CliError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
}
