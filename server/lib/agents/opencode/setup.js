// Installs or removes the Session Observer plugin for OpenCode: a small ES module in OpenCode's global plugin folder
// ($XDG_CONFIG_HOME/opencode/plugin, else ~/.config/opencode/plugin) that loads capture/plugin.js from this copy.
// CLIs: scripts/setup-opencode.js, and `session-observer install opencode` (scripts/cli.js) through `installer`.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeOwnFile, removeOwnFile } = require('../kit/own-file');

const PLUGIN_FILE = 'session-observer.js';
const MARKER = 'session-observer: OpenCode plugin loader';
const PLUGIN_MODULE = path.join(__dirname, 'capture', 'plugin.js');
const isOurs = text => text.includes(MARKER);
const ROOT = path.join(__dirname, '..', '..', '..', '..'); // this copy of Session Observer
const MODULE_IN_COPY = path.relative(ROOT, PLUGIN_MODULE); // server/lib/agents/opencode/capture/plugin.js

const pluginDir = (env = process.env) => path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'opencode', 'plugin');

// the loader: OpenCode wants an ES module; this copy's plugin is CommonJS, so it is required through createRequire.
// If this copy has moved or gone, the loader exports a plugin that does nothing, so OpenCode still starts.
const loaderSource = (modulePath = PLUGIN_MODULE) => [
  `// ${MARKER}. Written by Session Observer (scripts/setup-opencode.js); remove with --remove.`,
  `// If ${path.basename(modulePath)} has moved, this plugin does nothing: run setup-opencode.js again from the new copy.`,
  "import { createRequire } from 'node:module';",
  'const require = createRequire(import.meta.url);',
  'let SessionObserver = async () => ({});',
  'try {',
  `  const { createOpencodePlugin } = require(${JSON.stringify(modulePath)});`,
  '  SessionObserver = createOpencodePlugin();',
  '} catch {}',
  'export { SessionObserver };',
  '',
].join('\n');

function install(env = process.env) {
  const file = path.join(pluginDir(env), PLUGIN_FILE);
  if (!writeOwnFile(file, loaderSource(), isOurs)) throw new Error(`${file} exists and was not written by Session Observer: not replacing it`);
  return file;
}

function remove(env = process.env) {
  const file = path.join(pluginDir(env), PLUGIN_FILE);
  const removed = removeOwnFile(file, isOurs);
  if (removed === 'not ours') throw new Error(`${file} was not written by Session Observer: leaving it`);
  return removed === 'removed' ? file : null;
}

// the copy of Session Observer the installed loader loads ({ root }), or null when there is no loader of ours
function installed(env = process.env) {
  let text;
  try { text = fs.readFileSync(path.join(pluginDir(env), PLUGIN_FILE), 'utf8'); } catch { return null; }
  const match = isOurs(text) && /require\((?<path>"(?:[^"\\]|\\.)*")\)/.exec(text);
  if (!match) return null;
  const modulePath = JSON.parse(match.groups.path);
  return modulePath.endsWith(MODULE_IN_COPY) ? { root: modulePath.slice(0, -MODULE_IN_COPY.length - 1) } : null;
}

// what `session-observer install` and `update` use (scripts/cli.js); every agent installed that way has one
const installer = {
  isSetUp: (env = process.env) => fs.existsSync(path.dirname(pluginDir(env))),
  installed,
  install: (env = process.env) => install(env),
  next: 'Restart OpenCode to load it.',
};

module.exports = { install, remove, installed, pluginDir, loaderSource, PLUGIN_FILE, installer };
