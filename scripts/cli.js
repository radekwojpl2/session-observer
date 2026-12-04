#!/usr/bin/env node
// The session-observer command (the "bin" in package.json). Runs from a terminal with no clone:
//   npx session-observer@latest install [agent…]   (also pnpm dlx, yarn dlx and bunx)
//   npx session-observer@latest update
//   npx github:radekwojpl2/session-observer update
// and from the update skill.
//
// Claude Code gets Session Observer as a plugin, through `claude plugin`. Every other agent loads it from a copy:
// `install` downloads the latest release into ~/.claude/session-observer/app/<version> and runs the agent's installer
// from there (server/lib/agents/<agent>/setup.js, found through the copy's agents/registry.js). `update` updates the
// plugin, moves each agent that loads one of these copies onto the latest release, and restarts the dashboard once,
// from the newest version. An agent that loads another copy (a clone) is reported and left alone.
//
// Zero dependencies: it ships alone in the npm package, so it requires nothing of this repository.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const https = require('https');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { spawnSync } = require('child_process');

const REPOSITORY = 'radekwojpl2/session-observer';
const MARKETPLACE = 'session-observer-marketplace';
const PLUGIN = `session-observer@${MARKETPLACE}`;
const AGENT_IDS = ['claude', 'codex', 'opencode', 'pi', 'omp']; // test/check.js: the same as agents/registry.js
const PORT = Number(process.env.OBSERVER_PORT || 4777);
const SCOPES = ['user', 'project', 'local'];
// the GitHub releases page; tests point it at a local server
const RELEASES = (process.env.SESSION_OBSERVER_RELEASES || `https://github.com/${REPOSITORY}/releases`).replace(/\/+$/, '');
const APP_DIR = path.join(os.homedir(), '.claude', 'session-observer', 'app'); // one folder per version
const RESTART_CLAUDE = 'Restart Claude Code so the new hooks load: it reads hooks when a session starts.';
const INSTALL_HINT = 'npx session-observer@latest install';

const USAGE = `Usage: session-observer <command>

Commands:
  install [agent…]  Install Session Observer for these agents, or for every agent set up on this machine
  update            Update Session Observer for every agent it is installed for, and restart its dashboard

Agents: ${AGENT_IDS.join(', ')}

Examples:
  npx session-observer@latest install
  npx session-observer@latest install codex opencode
  npx session-observer@latest update
  npx github:${REPOSITORY} update`;

// A failure to report: its message is printed, with no stack trace, and the command exits 1.
class CliError extends Error {}

// ---- versions and copies

const VERSION = /^\d+\.\d+\.\d+$/;
const compareVersions = (a, b) => {
  const [pa, pb] = [a, b].map((version) => version.split('.').map(Number));
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
};

// the versions in APP_DIR, newest first
function copies() {
  let names;
  try { names = fs.readdirSync(APP_DIR); } catch { return []; }
  return names.filter((name) => VERSION.test(name) && fs.existsSync(path.join(APP_DIR, name, 'scripts', 'start.js')))
    .sort(compareVersions).reverse();
}

// a folder with its links resolved: a loader names its copy as Node found it (macOS's /var is /private/var, say)
const realPath = (folder) => { try { return fs.realpathSync(folder); } catch { return path.resolve(folder); } };

const isInAppDir = (root) => {
  const relative = path.relative(realPath(APP_DIR), realPath(root));
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
};

// a copy's agents/registry.js, or null when it has none with installers (a version from before them)
function registryOf(root) {
  try {
    const registry = require(path.join(root, 'server', 'lib', 'agents', 'registry.js'));
    return typeof registry.agentInstaller === 'function' ? registry : null;
  } catch { return null; }
}

const agentName = (registry, id) => (id === 'claude' ? 'Claude Code' : (registry && registry.agentById(id) || { name: id }).name);

// ---- downloads

// GET `url`: { status, headers, body }. Follows redirects unless `follow` is false.
function request(url, { follow = true } = {}, redirects = 5) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https:') ? https : http;
    const req = client.get(url, { headers: { 'User-Agent': 'session-observer-cli' } }, (res) => {
      const { statusCode: status, headers } = res;
      if (follow && status >= 300 && status < 400 && headers.location) {
        res.resume();
        if (!redirects) { reject(new CliError(`Too many redirects from ${url}.`)); return; }
        resolve(request(new URL(headers.location, url).href, { follow }, redirects - 1));
        return;
      }
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status, headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.setTimeout(60000, () => req.destroy(new Error('no answer for 60 s')));
    req.on('error', (error) => reject(new CliError(`Could not reach ${url}: ${error.message}`)));
  });
}

async function download(url) {
  const { status, body } = await request(url);
  if (status !== 200) throw new CliError(`Could not download ${url} (HTTP ${status}).`);
  return body;
}

// the latest release's version: GitHub redirects …/releases/latest to …/releases/tag/v<version>
async function latestVersion() {
  const { status, headers } = await request(`${RELEASES}/latest`, { follow: false });
  const match = /\/tag\/v(?<version>\d+\.\d+\.\d+)\/?$/.exec(headers.location || '');
  if (!match) throw new CliError(`Could not find the latest release at ${RELEASES}/latest (HTTP ${status}).`);
  return match.groups.version;
}

// The files of a zip archive, as [{ name, data }], from its central directory. A release archive (`git archive
// --format=zip`) stores or deflates each file and needs no zip64.
function unzip(zip) {
  let end = zip.length - 22;
  while (end >= 0 && zip.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new CliError('The download is not a zip archive.');
  const files = [];
  let at = zip.readUInt32LE(end + 16);
  for (let count = zip.readUInt16LE(end + 10); count > 0; count--) {
    if (zip.readUInt32LE(at) !== 0x02014b50) throw new CliError('The zip archive is damaged.');
    const method = zip.readUInt16LE(at + 10);
    const size = zip.readUInt32LE(at + 20);
    const nameLength = zip.readUInt16LE(at + 28);
    const local = zip.readUInt32LE(at + 42);
    const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
    at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
    if (name.endsWith('/')) continue;
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const raw = zip.subarray(start, start + size);
    if (method !== 0 && method !== 8) throw new CliError(`The zip archive packs ${name} in a way this command cannot read.`);
    files.push({ name, data: method === 8 ? zlib.inflateRawSync(raw) : raw });
  }
  return files;
}

// The release's copy in APP_DIR, downloaded, checked against its .sha256 and unpacked unless it is there already.
async function copyOf(version) {
  const dir = path.join(APP_DIR, version);
  if (fs.existsSync(path.join(dir, 'scripts', 'start.js'))) return dir;
  const archive = `session-observer-v${version}.zip`;
  const url = `${RELEASES}/download/v${version}/${archive}`;
  console.log(`Downloading Session Observer ${version}…`);
  const [zip, checksum] = await Promise.all([download(url), download(`${url}.sha256`)]);
  if (crypto.createHash('sha256').update(zip).digest('hex') !== checksum.toString('utf8').trim().split(/\s+/)[0].toLowerCase()) {
    throw new CliError(`${archive} does not match its checksum (${archive}.sha256). Nothing was installed.`);
  }
  const temp = path.join(APP_DIR, `.${version}-${process.pid}`); // unpacked here, then renamed: never half a copy
  fs.rmSync(temp, { recursive: true, force: true });
  try {
    for (const { name, data } of unzip(zip)) {
      const parts = name.split('/').slice(1); // every file is under session-observer/
      if (!parts.length || parts.some((part) => !part || part === '.' || part === '..' || /[\\:]/.test(part))) {
        throw new CliError(`The archive holds a file outside its folder (${name}). Nothing was installed.`);
      }
      const file = path.join(temp, ...parts);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, data);
    }
    if (!fs.existsSync(path.join(temp, 'scripts', 'start.js'))) throw new CliError(`${archive} holds no Session Observer.`);
    fs.renameSync(temp, dir);
  } finally {
    fs.rmSync(temp, { recursive: true, force: true });
  }
  return dir;
}

// removes the copies in APP_DIR other than these versions
function removeCopiesExcept(versions) {
  for (const version of copies()) {
    if (!versions.includes(version)) fs.rmSync(path.join(APP_DIR, version), { recursive: true, force: true });
  }
}

// ---- Claude Code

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
  const shell = /\.(?:cmd|bat)$/i.test(bin);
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

// `claude … --json` output as JSON: the array it prints, after any notice before it
function claudeJson(bin, args) {
  const output = claude(bin, args, { capture: true });
  try { return JSON.parse(output.slice(output.indexOf('['))); } catch {
    throw new CliError(`Could not read the output of "claude ${args.join(' ')}". Update Claude Code and run this again.`);
  }
}

// Session Observer as `claude plugin list --json` lists it (with its id, version, scope and installPath), or null. Of
// more than one install, the user-scope one.
function installedPlugin(bin) {
  const installs = claudeJson(bin, ['plugin', 'list', '--json']).filter((plugin) => plugin.id === PLUGIN);
  return installs.find((plugin) => plugin.scope === 'user') || installs[0] || null;
}

function installClaude(bin) {
  const before = installedPlugin(bin);
  if (before) {
    console.log(`Claude Code: Session Observer ${before.version} is installed already. To update it: npx session-observer@latest update`);
    return null;
  }
  if (!claudeJson(bin, ['plugin', 'marketplace', 'list', '--json']).some((marketplace) => marketplace.name === MARKETPLACE)) {
    claude(bin, ['plugin', 'marketplace', 'add', REPOSITORY]);
  }
  claude(bin, ['plugin', 'install', PLUGIN]);
  const after = installedPlugin(bin);
  if (!after) throw new CliError('After "claude plugin install", "claude plugin list" does not show Session Observer.');
  console.log(`Claude Code: installed Session Observer ${after.version}.`);
  return after;
}

// Updates the plugin; reinstalls it when the version did not change (Claude Code picks up an update only when the
// version changes, so this gets the newest commit). { before, after, reinstalled }
function updateClaude(bin, before) {
  console.log(`Claude Code: Session Observer ${before.version} is installed. Updating…`);
  claude(bin, ['plugin', 'marketplace', 'update', MARKETPLACE]);
  claude(bin, ['plugin', 'update', PLUGIN]);
  let after = installedPlugin(bin);
  const reinstalled = Boolean(after) && after.version === before.version;
  if (reinstalled) {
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
  return { before, after, reinstalled };
}

// ---- the dashboard server

// runs a copy's scripts/start.js (starts the server unless one is running) or restart.js (stops it and starts this
// version's); the error to report when it fails, else null
function tryServerScript(root, script) {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', script)], { stdio: 'inherit' });
  if (result.status === 0) return null;
  return new CliError(`Session Observer is installed, but the dashboard server did not ${script === 'start.js' ? 'start' : 'restart'} (exit code ${result.status}).`);
}

function printNext(steps) {
  console.log(`Dashboard: http://127.0.0.1:${PORT}`);
  for (const step of new Set(steps)) console.log(`Next: ${step}`);
}

// ---- commands

async function install(names) {
  const unknown = names.filter((name) => !AGENT_IDS.includes(name));
  if (unknown.length) throw new CliError(`Unknown agent: ${unknown.join(', ')}. Agents: ${AGENT_IDS.join(', ')}.`);
  const bin = findOnPath('claude');
  const others = (names.length ? [...new Set(names)] : AGENT_IDS).filter((id) => id !== 'claude');
  let copy = null, registry = null;
  if (others.length) {
    copy = await copyOf(await latestVersion());
    registry = registryOf(copy);
    if (!registry) throw new CliError(`The release in ${copy} has no installers for the agents.`);
  }
  // with no names: Claude Code when its CLI is here, and each other agent whose folder is
  const chosen = names.length ? [...new Set(names)]
    : [...(bin ? ['claude'] : []), ...others.filter((id) => registry.agentInstaller(id) && registry.agentInstaller(id).isSetUp(process.env))];
  if (!chosen.length) {
    throw new CliError(`None of the agents Session Observer supports (${AGENT_IDS.join(', ')}) is set up on this machine. To install for one anyway, name it: ${INSTALL_HINT} codex`);
  }

  const next = [];
  let failed = false;
  if (chosen.includes('claude')) {
    if (!bin) throw new CliError('The Claude Code CLI ("claude") was not found on the PATH. Install Claude Code, or add it to the PATH, and run this again.');
    if (installClaude(bin)) next.push('Restart Claude Code so its hooks load: it reads hooks when a session starts.');
  }
  for (const id of chosen.filter((name) => name !== 'claude')) {
    const installer = registry?.agentInstaller(id);
    if (!installer) {
      console.error(`${agentName(registry, id)}: this version of Session Observer cannot install it (${copy})`);
      failed = true;
      continue;
    }
    try {
      console.log(`${agentName(registry, id)}: installed ${installer.install(process.env)}`);
      next.push(installer.next);
    } catch (error) {
      console.error(`${agentName(registry, id)}: ${error.message}`);
      failed = true;
    }
  }
  const serverError = copy && next.length ? tryServerScript(copy, 'start.js') : null;
  console.log('');
  printNext(next);
  if (serverError) throw serverError;
  if (failed) process.exitCode = 1;
}

async function update() {
  const bin = findOnPath('claude');
  const plugin = bin ? installedPlugin(bin) : null;

  // which agents load Session Observer, and from where: read by any copy's installers
  const found = copies();
  const probe = registryOf(found.length ? path.join(APP_DIR, found[0]) : (plugin && plugin.installPath) || '');
  const managed = [], elsewhere = [];
  for (const id of probe ? probe.AGENT_IDS : []) {
    const installer = probe.agentInstaller(id);
    const at = installer && installer.installed(process.env);
    if (at) (isInAppDir(at.root) ? managed : elsewhere).push({ id, name: agentName(probe, id), at, version: path.basename(at.root) });
  }
  const leftAlone = elsewhere.map(({ id, name, at }) => `${name} loads Session Observer from ${at.root}, which this command did not install, `
    + `so it was left alone. Update it there (git pull), or let this command keep it current: ${INSTALL_HINT} ${id}`);
  if (!plugin && !managed.length) {
    throw new CliError([`Session Observer is not installed for any agent through this command. Install it with:\n  ${INSTALL_HINT}`, ...leftAlone].join('\n'));
  }

  // the download comes first: when it fails, nothing has changed
  let latest = null, copy = null, registry = null;
  if (managed.length) {
    latest = await latestVersion();
    copy = await copyOf(latest);
    registry = registryOf(copy);
    if (!registry) throw new CliError(`The release in ${copy} has no installers for the agents.`);
  }
  const claudeUpdate = plugin ? updateClaude(bin, plugin) : null;

  const report = [], next = [];
  let failed = false;
  if (claudeUpdate) {
    const { before, after, reinstalled } = claudeUpdate;
    report.push(reinstalled ? `Claude Code: Session Observer was reinstalled at version ${after.version}.` : `Claude Code: Session Observer ${before.version} → ${after.version}`);
    next.push(RESTART_CLAUDE);
  }
  for (const agent of managed) {
    const installer = registry?.agentInstaller(agent.id);
    if (!installer) {
      report.push(`${agent.name}: not updated: version ${latest} cannot install it`);
      failed = true;
      continue;
    }
    try {
      installer.install(process.env, agent.at);
      report.push(agent.version === latest ? `${agent.name}: Session Observer ${latest} (the latest)` : `${agent.name}: Session Observer ${agent.version} → ${latest}`);
      if (agent.version !== latest) next.push(installer.next);
    } catch (error) {
      report.push(`${agent.name}: not updated: ${error.message}`);
      failed = true;
    }
  }

  // one server for every agent, from the newest version
  const servers = [
    ...(claudeUpdate ? [{ root: claudeUpdate.after.installPath, version: claudeUpdate.after.version }] : []),
    ...(copy ? [{ root: copy, version: latest }] : []),
  ];
  const newest = servers.reduce((best, server) => (compareVersions(server.version, best.version) > 0 ? server : best));
  const serverError = tryServerScript(newest.root, 'restart.js');
  if (copy) removeCopiesExcept([latest, ...managed.map((agent) => agent.version)]);

  console.log('');
  for (const line of [...report, ...leftAlone]) console.log(line);
  printNext(next);
  if (serverError) throw serverError; // after the report: the agents are updated all the same
  if (failed) process.exitCode = 1;
}

async function main(args) {
  const [command, ...rest] = args;
  if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
    console.log(USAGE);
    return;
  }
  if (command === 'install') return install(rest);
  if (command === 'update' && !rest.length) return update();
  console.error(`Unknown command: ${args.join(' ')}\n\n${USAGE}`);
  process.exitCode = 1;
}

main(process.argv.slice(2)).catch((error) => {
  if (!(error instanceof CliError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
});
