// What each package manager has installed now for this user, and when: read from the files it keeps. A command runs only
// where the files cannot be found without it: it is fixed, only reads, and runs with no shell and no network.
// installed[manager]() → Map key → { name, version (null: not known), at (ms, null: not known) }, or null: not on this machine
'use strict';
/** @import { InstalledPackage, InstalledPackages } from './left-behind-types' */
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { list, num, record, str } = require('../../building-blocks/json-guards');

const COMMAND_TIMEOUT_MS = 15000;
const IS_WINDOWS = process.platform === 'win32';
/** @type {(name: string) => string} */
const keyOf = name => name.toLowerCase();

/** @type {(...parts: string[]) => string} */
const home = (...parts) => path.join(os.homedir(), ...parts);
/** @type {(file: string) => Promise<boolean>} */
const isThere = file => fs.promises.access(file).then(() => true, () => false);
/** @type {(file: string) => Promise<unknown>} */
const readJson = file => fs.promises.readFile(file, 'utf8').then(JSON.parse).catch(() => null);
/** @type {(folder: string) => Promise<string[]>} */
const foldersIn = folder => fs.promises.readdir(folder, { withFileTypes: true }).then(entries => entries.filter(entry => entry.isDirectory() && !entry.name.startsWith('.')).map(entry => entry.name), () => []);
// when a file or folder was made; its last change on a disk that does not keep that
/** @type {(file: string) => Promise<number | null>} */
const madeAt = file => fs.promises.lstat(file).then(stat => stat.birthtimeMs || stat.mtimeMs, () => null);

/** @type {(entries: (InstalledPackage | null)[]) => InstalledPackages} */
const asMap = entries => new Map(entries.filter(entry => entry !== null).map(entry => [keyOf(entry.name), entry]));
/** @type {<Item>(list: Item[], work: (item: Item) => Promise<InstalledPackage | null>) => Promise<InstalledPackages>} */
const mapAll = async (items, work) => asMap(await Promise.all(items.map(work)));

// the file that runs a program from the PATH, or null
/** @type {(name: string, extensions?: string[]) => Promise<string | null>} */
async function programOf(name, extensions = IS_WINDOWS ? ['.exe'] : ['']) {
  for (const folder of (process.env.PATH || '').split(path.delimiter).filter(folder => path.isAbsolute(folder))) {
    for (const extension of extensions) {
      const file = path.join(folder, name + extension);
      if (await isThere(file)) return file;
    }
  }
  return null;
}

// what it prints, or null when it fails. It runs in the home folder: a project can have settings of its own
/** @type {(file: string, args: string[]) => Promise<string | null>} */
const run = (file, args) => new Promise(resolve => {
  /** @type {NodeJS.ProcessEnv} */
  const env = { ...process.env, PIP_DISABLE_PIP_VERSION_CHECK: '1', PIP_NO_INPUT: '1', UV_OFFLINE: '1', NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1' };
  delete env.VIRTUAL_ENV;
  execFile(file, args, { cwd: os.homedir(), env, timeout: COMMAND_TIMEOUT_MS, windowsHide: true, maxBuffer: 64 * 1024 * 1024 }, (error, stdout) => resolve(error ? null : stdout.trim()));
});

// the packages of a node_modules folder; only: these names
/** @type {(folder: string, only?: string[] | null) => Promise<InstalledPackages>} */
async function nodeModules(folder, only = null) {
  const names = only || (await Promise.all((await foldersIn(folder)).map(async name => (name.startsWith('@') ? (await foldersIn(path.join(folder, name))).map(each => `${name}/${each}`) : [name])))).flat();
  return mapAll(names, async name => {
    const at = await madeAt(path.join(folder, name));
    return at ? { name, version: str(record(await readJson(path.join(folder, name, 'package.json'))).version) || null, at } : null;
  });
}

// `npm root -g`. On Windows npm is npm.cmd, which only a shell runs: Node runs the script behind it
/** @type {() => Promise<InstalledPackages | null>} */
async function npm() {
  const file = await programOf('npm', IS_WINDOWS ? ['.cmd'] : ['']);
  const script = file && IS_WINDOWS ? path.join(path.dirname(file), 'node_modules', 'npm', 'bin', 'npm-cli.js') : null;
  const root = file && await (script ? run(process.execPath, [script, 'root', '-g']) : run(file, ['root', '-g']));
  return root ? nodeModules(root) : null;
}

/** @type {() => Promise<InstalledPackages | null>} */
async function bun() {
  const folder = process.env.BUN_INSTALL_GLOBAL_DIR || path.join(process.env.BUN_INSTALL || home('.bun'), 'install', 'global');
  const wanted = await readJson(path.join(folder, 'package.json')); // what was asked for; node_modules has what they need too
  if (wanted) return nodeModules(path.join(folder, 'node_modules'), Object.keys(record(record(wanted).dependencies)));
  return await programOf('bun') ? new Map() : null;
}

/** @type {() => Promise<InstalledPackages | null>} */
async function pip() {
  const file = await programOf('pip3') || await programOf('pip');
  const text = file && await run(file, ['inspect', '--local']);
  if (!text) return null;
  let found;
  try { found = list(record(JSON.parse(text)).installed); } catch { return null; }
  return mapAll(found, async each => {
    const { metadata, metadata_location: folder } = record(each), { name, version } = record(metadata);
    return typeof name === 'string' ? { name: name.replace(/[-_.]+/g, '-'), version: str(version) || null, at: typeof folder === 'string' && folder ? await madeAt(folder) : null } : null;
  });
}

// each tool in a folder of its own
/** @type {(folder: string) => Promise<InstalledPackages>} */
const toolFolders = async folder => mapAll(await foldersIn(folder), async name => ({ name, version: null, at: await madeAt(path.join(folder, name)) }));

/** @type {() => Promise<InstalledPackages | null>} */
async function pipx() {
  const file = await programOf('pipx');
  const folder = file && await run(file, ['environment', '--value', 'PIPX_LOCAL_VENVS']);
  if (!folder) return null;
  const tools = await toolFolders(folder);
  for (const tool of tools.values()) tool.version = str(record(record(await readJson(path.join(folder, tool.name, 'pipx_metadata.json'))).main_package).package_version) || null;
  return tools;
}

/** @type {() => Promise<InstalledPackages | null>} */
async function uv() {
  const file = await programOf('uv');
  const folder = file && await run(file, ['tool', 'dir']);
  return folder ? toolFolders(folder) : null;
}

// .crates.toml has a line for each crate: "ripgrep 14.1.0 (registry+…)" = ["rg.exe"]
/** @type {() => Promise<InstalledPackages | null>} */
async function cargo() {
  const folder = process.env.CARGO_HOME || home('.cargo');
  const text = await fs.promises.readFile(path.join(folder, '.crates.toml'), 'utf8').catch(() => null);
  if (text === null) return await programOf('cargo') || await isThere(path.join(folder, 'bin', IS_WINDOWS ? 'cargo.exe' : 'cargo')) ? new Map() : null;
  return mapAll([...text.matchAll(/^"(?<name>\S+) (?<version>\S+) [^"]*" = \["(?<program>[^"]+)"/gm)], async ([, name, version, program]) => ({ name, version, at: await madeAt(path.join(folder, 'bin', program)) }));
}

// a folder for each package, with one for its version in it. ignored: a version folder that is a link to the one in use
/** @type {(folder: string, timeOf?: (folder: string) => Promise<number | null>) => Promise<InstalledPackages>} */
async function versionFolders(folder, timeOf = madeAt) {
  return mapAll(await foldersIn(folder), async name => {
    const made = (await Promise.all((await foldersIn(path.join(folder, name))).map(async version => ({ version, at: await timeOf(path.join(folder, name, version)) })))).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))[0];
    return made ? { name, ...made } : null;
  });
}

/** @type {() => Promise<InstalledPackages | null>} */
async function dotnet() {
  const folder = path.join(process.env.DOTNET_CLI_HOME || os.homedir(), '.dotnet', 'tools', '.store');
  return await isThere(folder) || await programOf('dotnet') ? versionFolders(folder) : null;
}

// Only the programs winget unpacks itself are here (<id>_<source>). One with an installer of its own is known to Windows by
// another name, and asking winget can go to the network.
/** @type {() => Promise<InstalledPackages | null>} */
async function winget() {
  if (!IS_WINDOWS) return null;
  const folder = path.join(process.env.LOCALAPPDATA || home('AppData', 'Local'), 'Microsoft', 'WinGet', 'Packages');
  return mapAll(await foldersIn(folder), async name => ({ name: name.replace(/_[^_]*(?:_[a-z0-9]{13})?$/, ''), version: null, at: await madeAt(path.join(folder, name)) }));
}

/** @type {() => Promise<InstalledPackages | null>} */
async function scoop() {
  const folder = path.join(process.env.SCOOP || home('scoop'), 'apps');
  return IS_WINDOWS && await isThere(folder) ? versionFolders(folder) : null;
}

/** @type {() => Promise<InstalledPackages | null>} */
async function brew() {
  const prefixes = [process.env.HOMEBREW_PREFIX, '/opt/homebrew', '/usr/local', '/home/linuxbrew/.linuxbrew'].flatMap(prefix => prefix || []);
  for (const prefix of IS_WINDOWS ? [] : prefixes) {
    if (!await isThere(path.join(prefix, 'Cellar'))) continue;
    /** @type {(folder: string) => Promise<number | null>} */
    const receiptTime = async folder => (num(record(await readJson(path.join(folder, 'INSTALL_RECEIPT.json'))).time) ?? 0) * 1000 || madeAt(folder);
    return new Map([...await versionFolders(path.join(prefix, 'Cellar'), receiptTime), ...await versionFolders(path.join(prefix, 'Caskroom'))]);
  }
  return null;
}

/** @type {Record<string, () => Promise<InstalledPackages | null>>} */
const installed = { npm, bun, pip, pipx, uv, cargo, dotnet, winget, scoop, brew };

/** @type {Record<string, string>} */
const UNINSTALL = {
  npm: 'npm uninstall -g', bun: 'bun remove -g', pip: 'pip uninstall', pipx: 'pipx uninstall', uv: 'uv tool uninstall', cargo: 'cargo uninstall',
  dotnet: 'dotnet tool uninstall -g', winget: 'winget uninstall -e --id', scoop: 'scoop uninstall', brew: 'brew uninstall',
};
/** @type {(manager: string, name: string) => string} */
const uninstallCommand = (manager, name) => `${UNINSTALL[manager]} ${name}`;

module.exports = { installed, uninstallCommand, keyOf };
