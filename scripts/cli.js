#!/usr/bin/env node
// The session-observer command (the "bin" in package.json). Runs from a terminal with no clone:
//   npx session-observer@latest install [agent…]
//   npx session-observer@latest update
//   npx session-observer@latest statusline [--remove]
//   npx github:radekwojpl2/session-observer update
// and from the update skill.
//
// Claude Code gets Session Observer as a plugin, through `claude plugin`. Every other agent loads it from a copy:
// `install` downloads the latest release into ~/.claude/session-observer/app/<version> and runs the agent's installer
// from there (server/lib/agents/<agent>/setup.js, found through the copy's agents/registry.js). `update` updates the
// plugin, moves each agent that loads one of these copies onto the latest release, and restarts the dashboard once,
// from the newest version. An agent that loads another copy (a clone) is reported and left alone.
//
// Two channels: stable (the releases) and dev (also the dev builds, GitHub prereleases that dev-build.yml makes of main
// and the pull requests with the label "dev"). --dev and --stable choose one; the command keeps it in CHANNEL_FILE for
// the next install and update. With no file, the installed plugin or copies tell the channel. Each channel has its own
// Claude Code plugin in the marketplace, and only one is installed: two would record each event two times.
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

/** @typedef {'stable' | 'dev'} Channel */
/** @typedef {typeof import('../server/lib/agents/registry')} Registry a copy's agents/registry.js */
/** @typedef {{ status: number, headers: import('http').IncomingHttpHeaders, body: Buffer }} Answer */
/** @typedef {{ id: string, version: string, scope?: string | undefined, installPath?: string | undefined, channel: Channel }} Plugin the installed Claude Code plugin */
/** @typedef {Plugin & { installPath: string }} LocatedPlugin */
/** @typedef {{ id: string, name: string, at: { root: string }, version: string }} AgentOnCopy at: what its installer's installed() gave */

const REPOSITORY = 'radekwojpl2/session-observer';
const MARKETPLACE = 'session-observer-marketplace';
const PLUGIN = `session-observer@${MARKETPLACE}`;
const DEV_PLUGIN = `session-observer-dev@${MARKETPLACE}`; // the dev-release ref (.claude-plugin/marketplace.json)
/** @type {Record<Channel, string>} */
const PLUGINS = { stable: PLUGIN, dev: DEV_PLUGIN };
const AGENT_IDS = ['claude', 'codex', 'opencode', 'pi', 'omp', 'copilot']; // test/check.js: the same as agents/registry.js
const PORT = Number(process.env.OBSERVER_PORT || 4777);
const SCOPES = ['user', 'project', 'local'];
// the GitHub releases page; tests point it at a local server
const RELEASES = (process.env.SESSION_OBSERVER_RELEASES || `https://github.com/${REPOSITORY}/releases`).replace(/\/+$/, '');
// The files of the dev build that passed its smoke test: dev-build.yml moves the dev-release ref only then. The smoke
// test points it at the build's own tag; tests point it at a local server.
const DEV_RELEASE = (process.env.SESSION_OBSERVER_DEV_RELEASE || `https://raw.githubusercontent.com/${REPOSITORY}/dev-release`).replace(/\/+$/, '');
const APP_DIR = path.join(os.homedir(), '.claude', 'session-observer', 'app'); // one folder per version
// the channel: "dev" or "stable" (the dashboard server reads it too: features/updates)
const CHANNEL_FILE = path.join(os.homedir(), '.claude', 'session-observer', 'channel');
const RESTART_CLAUDE = 'Restart Claude Code so the new hooks load: it reads hooks when a session starts.';
const INSTALL_HINT = 'npx session-observer@latest install';

const USAGE = `Usage: session-observer <command> [--dev | --stable]

Commands:
  install [agent…]  Install Session Observer for these agents, or for every agent set up on this machine
  update            Update Session Observer for every agent it is installed for, and restart its dashboard
  statusline        Record the usage limits from Claude Code's status line. Shows the change to your settings and asks
                    first (--yes: does not ask). --remove takes it out again

Channels:
  --stable          The releases. The default.
  --dev             Also the dev builds: main and the pull requests with the label "dev", before their release
                    The command keeps the channel for the next install and update.

Agents: ${AGENT_IDS.join(', ')}

Examples:
  npx session-observer@latest install
  npx session-observer@latest install codex opencode
  npx session-observer@latest install --dev
  npx session-observer@latest update
  npx github:${REPOSITORY} update`;

// A failure to report: its message is printed, with no stack trace, and the command exits 1.
class CliError extends Error {}

// what comes from outside (claude's output, a download) is unknown until checked. This file ships alone, so it has its
// own guards instead of server/lib/building-blocks/json-guards.js.
/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
/** @type {(value: unknown) => Record<string, unknown>} */
const fieldsOf = (value) => (isRecord(value) ? value : {});
/** @type {(error: unknown) => string} */
const messageOf = (error) => /** @type {Error} */ (error).message;

// ---- versions and copies

// a release (0.31.0) or a dev build (0.31.0-dev.7)
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

// Semver order, as server/lib/building-blocks/versions.js has it: a dev build comes before its release
// (0.31.0-dev.7 < 0.31.0), and numbers in it compare as numbers (dev.12 > dev.3).
/** @type {(a: string, b: string) => number} */
function compareVersions(a, b) {
  /** @type {(version: string) => [core: number[], prerelease: string[]]} */
  const split = (version) => {
    const dash = version.indexOf('-');
    return [(dash < 0 ? version : version.slice(0, dash)).split('.').map(Number), dash < 0 ? [] : version.slice(dash + 1).split('.')];
  };
  const [[coreA, preA], [coreB, preB]] = [split(a), split(b)];
  for (let i = 0; i < 3; i++) if (coreA[i] !== coreB[i]) return coreA[i] - coreB[i];
  if (!preA.length || !preB.length) return preB.length - preA.length; // no prerelease is the higher
  for (let i = 0; i < Math.max(preA.length, preB.length); i++) {
    const [x, y] = [preA[i], preB[i]];
    if (x === y) continue;
    if (x === undefined || y === undefined) return x === undefined ? -1 : 1; // fewer parts is the lower
    const [numberX, numberY] = [/^\d+$/.test(x), /^\d+$/.test(y)];
    if (numberX && numberY) return Number(x) - Number(y);
    if (numberX !== numberY) return numberX ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

// ---- the channel

// the kept channel, or null when there is none
/** @type {() => Channel | null} */
function savedChannel() {
  try { return fs.readFileSync(CHANNEL_FILE, 'utf8').trim() === 'dev' ? 'dev' : 'stable'; } catch { return null; }
}

/** @type {(channel: Channel) => void} */
function keepChannel(channel) {
  fs.mkdirSync(path.dirname(CHANNEL_FILE), { recursive: true });
  fs.writeFileSync(CHANNEL_FILE, `${channel}\n`);
}

// the arguments without their options, and the channel they name (null: none)
/** @type {(args: string[]) => { names: string[], given: Channel | null }} */
function parseOptions(args) {
  const options = args.filter((arg) => arg.startsWith('-'));
  const unknown = options.filter((option) => option !== '--dev' && option !== '--stable');
  if (unknown.length) throw new CliError(`Unknown option: ${unknown.join(', ')}\n\n${USAGE}`);
  if (options.includes('--dev') && options.includes('--stable')) throw new CliError('Give --dev or --stable, not both.');
  const given = options.includes('--dev') ? 'dev' : options.includes('--stable') ? 'stable' : null;
  return { names: args.filter((arg) => !arg.startsWith('-')), given };
}

// the versions in APP_DIR, newest first
/** @type {() => string[]} */
function copies() {
  let names;
  try { names = fs.readdirSync(APP_DIR); } catch { return []; }
  return names.filter((name) => VERSION.test(name) && fs.existsSync(path.join(APP_DIR, name, 'scripts', 'start.js')))
    .sort(compareVersions).reverse();
}

// a folder with its links resolved: a loader names its copy as Node found it (macOS's /var is /private/var, say)
/** @type {(folder: string) => string} */
const realPath = (folder) => { try { return fs.realpathSync(folder); } catch { return path.resolve(folder); } };

/** @type {(root: string) => boolean} */
const isInAppDir = (root) => {
  const relative = path.relative(realPath(APP_DIR), realPath(root));
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
};

// a copy's agents/registry.js, or null when it has none with installers (a version from before them)
/** @type {(root: string) => Registry | null} */
function registryOf(root) {
  try {
    const registry = require(path.join(root, 'server', 'lib', 'agents', 'registry.js'));
    return typeof registry.agentInstaller === 'function' ? registry : null;
  } catch { return null; }
}

/** @type {(registry: Registry | null, id: string) => string} */
const agentName = (registry, id) => (id === 'claude' ? 'Claude Code' : (registry && registry.agentById(id) || { name: id }).name);

// ---- downloads

// GET `url`: { status, headers, body }. Follows redirects unless `follow` is false.
/** @type {(url: string, options?: { follow?: boolean }, redirects?: number) => Promise<Answer>} */
function request(url, { follow = true } = {}, redirects = 5) {
  return new Promise((resolve, reject) => {
    const client = url.startsWith('https:') ? https : http;
    const req = client.get(url, { headers: { 'User-Agent': 'session-observer-cli' } }, (res) => {
      const { statusCode: status = 0, headers } = res;
      if (follow && status >= 300 && status < 400 && headers.location) {
        res.resume();
        if (!redirects) { reject(new CliError(`Too many redirects from ${url}.`)); return; }
        resolve(request(new URL(headers.location, url).href, { follow }, redirects - 1));
        return;
      }
      /** @type {Buffer[]} */
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => resolve({ status, headers, body: Buffer.concat(chunks) }));
      res.on('error', reject);
    });
    req.setTimeout(60000, () => req.destroy(new Error('no answer for 60 s')));
    req.on('error', (error) => reject(new CliError(`Could not reach ${url}: ${error.message}`)));
  });
}

/** @type {(url: string) => Promise<Buffer>} */
async function download(url) {
  const { status, body } = await request(url);
  if (status !== 200) throw new CliError(`Could not download ${url} (HTTP ${status}).`);
  return body;
}

// The version the channel installs. Stable: the latest release (GitHub redirects …/releases/latest, which skips
// prereleases, to …/releases/tag/v<version>). Dev: the newer of that and the dev build in DEV_RELEASE.
/** @type {(channel: Channel) => Promise<string>} */
async function latestVersion(channel) {
  const { status, headers } = await request(`${RELEASES}/latest`, { follow: false });
  const match = /\/tag\/v(?<version>\d+\.\d+\.\d+)\/?$/.exec(headers.location || '');
  if (!match) throw new CliError(`Could not find the latest release at ${RELEASES}/latest (HTTP ${status}).`);
  const release = match[1];
  if (channel !== 'dev') return release;
  const build = await devBuildVersion();
  return build && compareVersions(build, release) > 0 ? build : release;
}

// the version in the dev build's package.json, or null before the first dev build; asked once per command
/** @type {Promise<string | null> | null} */
let devBuild = null;
const devBuildVersion = () => (devBuild ??= readDevBuildVersion());

/** @type {() => Promise<string | null>} */
async function readDevBuildVersion() {
  const url = `${DEV_RELEASE}/package.json`;
  const { status, body } = await request(url);
  if (status === 404) {
    console.log('There is no dev build yet. Using the latest release.');
    return null;
  }
  /** @type {unknown} */
  let version = null;
  try { version = fieldsOf(JSON.parse(body.toString('utf8'))).version; } catch { /* reported below */ }
  if (status !== 200 || !VERSION.test(String(version))) throw new CliError(`Could not read the version of the dev build at ${url} (HTTP ${status}).`);
  return String(version);
}

// The files of a zip archive, as [{ name, data }], from its central directory. A release archive (`git archive
// --format=zip`) stores or deflates each file and needs no zip64.
/** @type {(zip: Buffer) => { name: string, data: Buffer }[]} */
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
/** @type {(version: string) => Promise<string>} */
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
/** @type {(versions: string[]) => void} */
function removeCopiesExcept(versions) {
  for (const version of copies()) {
    if (!versions.includes(version)) fs.rmSync(path.join(APP_DIR, version), { recursive: true, force: true });
  }
}

// ---- Claude Code

// The file that runs `name` from the PATH, or null. On Windows npm installs claude as claude.cmd, so PATHEXT counts.
/** @type {(name: string) => string | null} */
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

// A command line for cmd.exe, which a .cmd or .bat file runs through: each part in double quotes, where & | < > ^ and
// spaces are plain text. A part that could still leave its quotes or expand (" % or a line break) is refused.
/** @type {(parts: string[]) => string} */
function cmdLine(parts) {
  const unsafe = parts.find((part) => /["%\r\n]/.test(part));
  if (unsafe !== undefined) throw new CliError(`"${unsafe}" cannot be passed to claude through cmd.exe.`);
  return parts.map((part) => '"' + part + '"').join(' ');
}

// Runs claude with fixed arguments. Its output goes to the terminal, or is returned with `capture`. A .cmd or .bat
// file runs only through the shell, with every part quoted (cmdLine).
/** @type {(bin: string, args: string[], options?: { capture?: boolean }) => string} */
function claude(bin, args, { capture = false } = {}) {
  const shell = /\.(?:cmd|bat)$/i.test(bin);
  /** @type {import('child_process').SpawnSyncOptionsWithStringEncoding} */
  const options = { encoding: 'utf8', stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit', shell };
  const result = shell ? spawnSync(cmdLine([bin, ...args]), options) : spawnSync(bin, args, options);
  const command = `claude ${args.join(' ')}`;
  if (result.error) throw new CliError(`"${command}" did not run: ${result.error.message}`);
  if (result.status !== 0) {
    if (capture) process.stderr.write(result.stderr || result.stdout || '');
    throw new CliError(`"${command}" failed (exit code ${result.status}). The dashboard server was not restarted.`);
  }
  return result.stdout;
}

// `claude … --json` output as JSON: the array it prints, after any notice before it
/** @type {(bin: string, args: string[]) => Record<string, unknown>[]} */
function claudeJson(bin, args) {
  const output = claude(bin, args, { capture: true });
  /** @type {unknown} */
  let parsed;
  try { parsed = JSON.parse(output.slice(output.indexOf('['))); } catch { /* the error below */ }
  if (!Array.isArray(parsed)) {
    throw new CliError(`Could not read the output of "claude ${args.join(' ')}". Update Claude Code and run this again.`);
  }
  return parsed.map(fieldsOf);
}

// Session Observer as `claude plugin list --json` lists it (with its id, version, scope and installPath, and the
// channel of its plugin), or null. Of more than one install, the user-scope one.
/** @type {(bin: string) => Plugin | null} */
function installedPlugin(bin) {
  const installs = claudeJson(bin, ['plugin', 'list', '--json']).filter((plugin) => plugin.id === PLUGIN || plugin.id === DEV_PLUGIN);
  const plugin = installs.find((install) => install.scope === 'user') || installs[0] || null;
  if (!plugin) return null;
  const { id, version, scope, installPath } = plugin;
  return {
    id: String(id),
    version: String(version),
    scope: typeof scope === 'string' ? scope : undefined,
    installPath: typeof installPath === 'string' ? installPath : undefined,
    channel: id === DEV_PLUGIN ? 'dev' : 'stable',
  };
}

/** @type {(plugin: Plugin | null) => string[]} */
const scopeOf = (plugin) => (plugin?.scope && SCOPES.includes(plugin.scope) ? ['--scope', plugin.scope] : []);

// Uninstalls the plugin and installs it, or the other channel's, again in the same scope. The plugin's id stays in the
// error, so the user can install it by hand.
/** @type {(bin: string, before: Plugin, id: string) => void} */
function reinstallClaude(bin, before, id) {
  const scope = scopeOf(before);
  claude(bin, ['plugin', 'uninstall', before.id, '--keep-data', ...scope]);
  try {
    claude(bin, ['plugin', 'install', id, ...scope]);
  } catch (error) {
    throw new CliError(`${messageOf(error)}\nSession Observer is now uninstalled. Install it again with:\n  claude plugin install ${id} ${scope.join(' ')}`.trimEnd());
  }
}

// Installs the channel's plugin. A plugin of the other channel gives way to it; one of this channel stays as it is.
/** @type {(bin: string, channel: Channel) => Plugin | null} */
function installClaude(bin, channel) {
  const before = installedPlugin(bin);
  if (before && before.channel === channel) {
    console.log(`Claude Code: Session Observer ${before.version} is installed already. To update it: npx session-observer@latest update`);
    return null;
  }
  if (!claudeJson(bin, ['plugin', 'marketplace', 'list', '--json']).some((marketplace) => marketplace.name === MARKETPLACE)) {
    claude(bin, ['plugin', 'marketplace', 'add', REPOSITORY]);
  } else if (before || channel === 'dev') {
    claude(bin, ['plugin', 'marketplace', 'update', MARKETPLACE]); // a marketplace from before may not list the dev plugin
  }
  if (before) {
    console.log(`Claude Code: Session Observer ${before.version} is on the ${before.channel} channel. Moving it to the ${channel} channel…`);
    reinstallClaude(bin, before, PLUGINS[channel]);
  } else {
    claude(bin, ['plugin', 'install', PLUGINS[channel]]);
  }
  const after = installedPlugin(bin);
  if (!after) throw new CliError('After "claude plugin install", "claude plugin list" does not show Session Observer.');
  console.log(`Claude Code: installed Session Observer ${after.version}${channel === 'dev' ? ' (dev channel)' : ''}.`);
  return after;
}

// the plugin after an update, which must name its folder
/** @type {(plugin: Plugin | null) => LocatedPlugin} */
function withInstallPath(plugin) {
  if (!plugin || !plugin.installPath) throw new CliError('After the update, "claude plugin list" does not show where Session Observer is installed.');
  return { ...plugin, installPath: plugin.installPath };
}

// Updates the plugin, or moves it to the channel's plugin; reinstalls it when the version did not change (Claude Code
// picks up an update only when the version changes, so this gets the newest commit). { before, after, reinstalled }
/** @type {(bin: string, before: Plugin, channel: Channel) => { before: Plugin, after: LocatedPlugin, reinstalled: boolean }} */
function updateClaude(bin, before, channel) {
  console.log(`Claude Code: Session Observer ${before.version} is installed. Updating…`);
  claude(bin, ['plugin', 'marketplace', 'update', MARKETPLACE]);
  if (before.channel !== channel) {
    console.log(`Moving it from the ${before.channel} channel to the ${channel} channel…`);
    reinstallClaude(bin, before, PLUGINS[channel]);
    return { before, after: withInstallPath(installedPlugin(bin)), reinstalled: false };
  }
  claude(bin, ['plugin', 'update', before.id]);
  let after = installedPlugin(bin);
  const reinstalled = after !== null && after.version === before.version;
  if (reinstalled) {
    console.log(`The version is still ${before.version}. Reinstalling to get the newest commit…`);
    reinstallClaude(bin, before, before.id);
    after = installedPlugin(bin);
  }
  return { before, after: withInstallPath(after), reinstalled };
}

// ---- the dashboard server

// runs a copy's scripts/start.js (starts the server unless one is running) or restart.js (stops it and starts this
// version's); the error to report when it fails, else null
/** @type {(root: string, script: 'start.js' | 'restart.js') => CliError | null} */
function tryServerScript(root, script) {
  const result = spawnSync(process.execPath, [path.join(root, 'scripts', script)], { stdio: 'inherit' });
  if (result.status === 0) return null;
  return new CliError(`Session Observer is installed, but the dashboard server did not ${script === 'start.js' ? 'start' : 'restart'} (exit code ${result.status}).`);
}

/** @type {(steps: string[]) => void} */
function printNext(steps) {
  console.log(`Dashboard: http://127.0.0.1:${PORT}`);
  for (const step of new Set(steps)) console.log(`Next: ${step}`);
}

// ---- commands

// Which agents load Session Observer from a copy, and from where, read by any copy's installers (or else the plugin's):
// { managed: in APP_DIR, elsewhere: another copy, such as a clone }, each [{ id, name, at, version }].
/** @type {(plugin: Plugin | null) => { managed: AgentOnCopy[], elsewhere: AgentOnCopy[] }} */
function agentsOnCopies(plugin) {
  const found = copies();
  const probe = registryOf(found.length ? path.join(APP_DIR, found[0]) : (plugin && plugin.installPath) || '');
  /** @type {AgentOnCopy[]} */
  const managed = [];
  /** @type {AgentOnCopy[]} */
  const elsewhere = [];
  if (!probe) return { managed, elsewhere };
  for (const id of probe.AGENT_IDS) {
    const installer = probe.agentInstaller(id);
    const at = installer && installer.installed(process.env);
    if (at) (isInAppDir(at.root) ? managed : elsewhere).push({ id, name: agentName(probe, id), at, version: path.basename(at.root) });
  }
  return { managed, elsewhere };
}

// The channel before this command: the kept one; else the installed plugin's (it may have been installed by hand);
// else dev when an agent runs a dev build (a version with a "-"); else stable.
/** @type {(plugin: Plugin | null, managed: AgentOnCopy[]) => Channel} */
const channelBefore = (plugin, managed) => savedChannel() || (plugin && plugin.channel)
  || (managed.some((agent) => agent.version.includes('-')) ? 'dev' : 'stable');

// The plugin for the channel: the dev plugin follows dev-release, which is missing before the first dev build. Then the
// stable plugin stays, as the agents get the latest release.
/** @type {(channel: Channel, plugin: Plugin | null) => Promise<Channel>} */
async function pluginChannel(channel, plugin) {
  if (channel !== 'dev' || (plugin && plugin.channel === 'dev')) return channel;
  return (await devBuildVersion()) ? 'dev' : 'stable';
}

/** @type {(args: string[]) => Promise<void>} */
async function install(args) {
  const { names, given } = parseOptions(args);
  const unknown = names.filter((name) => !AGENT_IDS.includes(name));
  if (unknown.length) throw new CliError(`Unknown agent: ${unknown.join(', ')}. Agents: ${AGENT_IDS.join(', ')}.`);
  const bin = findOnPath('claude');
  let before = savedChannel();
  if (!before) {
    // an old or broken claude only costs the guess: installing another agent needs no Claude Code
    /** @type {Plugin | null} */
    let plugin = null;
    try { plugin = bin ? installedPlugin(bin) : null; } catch { /* guessed without it */ }
    before = channelBefore(plugin, agentsOnCopies(plugin).managed);
  }
  const channel = given || before;
  const others = (names.length ? [...new Set(names)] : AGENT_IDS).filter((id) => id !== 'claude');
  /** @type {string | null} */
  let copy = null;
  /** @type {Registry | null} */
  let registry = null;
  if (others.length) {
    copy = await copyOf(await latestVersion(channel));
    registry = registryOf(copy);
    if (!registry) throw new CliError(`The release in ${copy} has no installers for the agents.`);
  }
  // with no names: Claude Code when its CLI is here, and each other agent whose folder is
  const chosen = names.length ? [...new Set(names)]
    : [...(bin ? ['claude'] : []), ...others.filter((id) => registry?.agentInstaller(id)?.isSetUp(process.env))];
  if (!chosen.length) {
    throw new CliError(`None of the agents Session Observer supports (${AGENT_IDS.join(', ')}) is set up on this machine. To install for one anyway, name it: ${INSTALL_HINT} codex`);
  }

  if (chosen.includes('claude') && !bin) {
    throw new CliError('The Claude Code CLI ("claude") was not found on the PATH. Install Claude Code, or add it to the PATH, and run this again.');
  }

  /** @type {string[]} */
  const next = [];
  let failed = false;
  const claudePlugin = bin && chosen.includes('claude') ? installClaude(bin, await pluginChannel(channel, null)) : null;
  if (claudePlugin) next.push('Restart Claude Code so its hooks load: it reads hooks when a session starts.');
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
      console.error(`${agentName(registry, id)}: ${messageOf(error)}`);
      failed = true;
    }
  }
  // kept once something is on it: a failed switch keeps the channel before
  if (given && (claudePlugin || next.length)) keepChannel(given);
  // a new channel replaces the running server, from the copy or else the plugin; else it starts one unless one runs
  /** @type {CliError | null} */
  let serverError = null;
  if (copy && next.length) serverError = tryServerScript(copy, channel === before ? 'start.js' : 'restart.js');
  else if (claudePlugin && claudePlugin.installPath && channel !== before) serverError = tryServerScript(claudePlugin.installPath, 'restart.js');
  console.log('');
  printNext(next);
  if (serverError) throw serverError;
  if (failed) process.exitCode = 1;
}

/** @type {(args: string[]) => Promise<void>} */
async function update(args) {
  const { names, given } = parseOptions(args);
  if (names.length) throw new CliError(`Unknown command: update ${names.join(' ')}\n\n${USAGE}`);
  const bin = findOnPath('claude');
  const plugin = bin ? installedPlugin(bin) : null;

  const { managed, elsewhere } = agentsOnCopies(plugin);
  const leftAlone = elsewhere.map(({ id, name, at }) => `${name} loads Session Observer from ${at.root}, which this command did not install, `
    + `so it was left alone. Update it there (git pull), or let this command keep it current: ${INSTALL_HINT} ${id}`);
  if (!plugin && !managed.length) {
    throw new CliError([`Session Observer is not installed for any agent through this command. Install it with:\n  ${INSTALL_HINT}`, ...leftAlone].join('\n'));
  }
  const channel = given || channelBefore(plugin, managed);

  // the download comes first: when it fails, nothing has changed
  /** @type {string | null} */
  let latest = null;
  /** @type {string | null} */
  let copy = null;
  /** @type {Registry | null} */
  let registry = null;
  if (managed.length) {
    latest = await latestVersion(channel);
    copy = await copyOf(latest);
    registry = registryOf(copy);
    if (!registry) throw new CliError(`The release in ${copy} has no installers for the agents.`);
  }
  const claudeUpdate = bin && plugin ? updateClaude(bin, plugin, await pluginChannel(channel, plugin)) : null;

  /** @type {string[]} */
  const report = [];
  /** @type {string[]} */
  const next = [];
  let failed = false;
  if (claudeUpdate) {
    const { before, after, reinstalled } = claudeUpdate;
    report.push(reinstalled ? `Claude Code: Session Observer was reinstalled at version ${after.version}.` : `Claude Code: Session Observer ${before.version} → ${after.version}`
      + (after.channel !== before.channel ? ` (${after.channel} channel)` : ''));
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
      report.push(`${agent.name}: not updated: ${messageOf(error)}`);
      failed = true;
    }
  }
  if (given) keepChannel(given); // after the plugin and the agents: a failed switch keeps the channel before

  // one server for every agent, from the newest version
  const servers = [
    ...(claudeUpdate ? [{ root: claudeUpdate.after.installPath, version: claudeUpdate.after.version }] : []),
    ...(copy && latest ? [{ root: copy, version: latest }] : []),
  ];
  const newest = servers.reduce((best, server) => (compareVersions(server.version, best.version) > 0 ? server : best));
  const serverError = tryServerScript(newest.root, 'restart.js');
  if (copy && latest) removeCopiesExcept([latest, ...managed.map((agent) => agent.version)]);

  console.log('');
  for (const line of [...report, ...leftAlone]) console.log(line);
  printNext(next);
  if (serverError) throw serverError; // after the report: the agents are updated all the same
  if (failed) process.exitCode = 1;
}

// Sets up the status line filter of Claude Code with the installed version's own script (scripts/setup-statusline.js),
// or takes it out. The script asks before it changes the settings.
/** @type {(args: string[]) => void} */
function statusline(args) {
  const unknown = args.filter((arg) => arg !== '--remove' && arg !== '--yes');
  if (unknown.length) throw new CliError(`Unknown option: ${unknown.join(', ')}\n\n${USAGE}`);
  const bin = findOnPath('claude');
  const plugin = bin ? installedPlugin(bin) : null;
  const roots = [...(plugin?.installPath ? [plugin.installPath] : []), ...copies().map((version) => path.join(APP_DIR, version))];
  if (!roots.length) throw new CliError(`Session Observer is not installed. Install it with:\n  ${INSTALL_HINT}`);
  const script = roots.map((root) => path.join(root, 'scripts', 'setup-statusline.js')).find((file) => fs.existsSync(file));
  if (!script) throw new CliError('The installed version has no status line setup. Update it first:\n  npx session-observer@latest update');
  const { status } = spawnSync(process.execPath, [script, ...args], { stdio: 'inherit' });
  if (status !== 0) process.exitCode = 1;
}

/** @type {(args: string[]) => Promise<void>} */
async function main(args) {
  const [command, ...rest] = args;
  if (command === undefined || command === '--help' || command === '-h' || command === 'help') {
    console.log(USAGE);
    return;
  }
  if (command === 'install') return install(rest);
  if (command === 'update') return update(rest);
  if (command === 'statusline') return statusline(rest);
  console.error(`Unknown command: ${args.join(' ')}\n\n${USAGE}`);
  process.exitCode = 1;
}

main(process.argv.slice(2)).catch((error) => {
  if (!(error instanceof CliError)) throw error;
  console.error(error.message);
  process.exitCode = 1;
});
