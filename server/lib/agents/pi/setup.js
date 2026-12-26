// Installs or removes the Session Observer extension for pi and omp: a one-line ES module, extensions/
// session-observer.js in the agent's folder, that loads capture/extension.js from this copy with its agent's name.
// CLIs: scripts/setup-pi.js, and `session-observer install pi|omp` (scripts/cli.js) through `installerFor`.
//
// pi's folder follows PI_CODING_AGENT_DIR. An omp profile's follows OMP_PROFILE; OMP_AGENT_DIR names another.
'use strict';
/** @import { AgentInstaller } from '../kit/agent-types' */
const fs = require('fs');
const path = require('path');
const { writeOwnFile, removeOwnFile } = require('../kit/own-file');
const os = require('os');

/** @typedef {{ name: string, home: string, dir: string }} AgentDir */

const EXTENSION = path.join(__dirname, 'capture', 'extension.js');
const FILE_NAME = 'session-observer.js';
const MARK = '// Session Observer extension, written by'; // how a later run knows the file is ours

// where each agent keeps its extensions, by this environment
/** @type {(env?: NodeJS.ProcessEnv) => Record<'pi' | 'omp', AgentDir>} */
function agentDirs(env = process.env) {
  const home = os.homedir();
  const ompProfile = env.OMP_PROFILE || env.PI_PROFILE;
  const ompDir = ompProfile ? path.join(home, '.omp', 'profiles', ompProfile, 'agent') : path.join(home, '.omp', 'agent');
  return {
    pi: { name: 'pi', home: path.join(home, '.pi'), dir: env.PI_CODING_AGENT_DIR || path.join(home, '.pi', 'agent') },
    omp: { name: 'omp', home: path.join(home, '.omp'), dir: env.OMP_AGENT_DIR || ompDir },
  };
}

// An ES module: omp (Bun) takes an ES module's default export as the extension, pi (jiti) takes either. It loads the
// extension itself, a CommonJS file like the rest of this plugin, with require. If this copy has moved or gone (a
// plugin update deletes the old folder), the loader exports an extension that does nothing, so the agent still starts.
// `dataDir`: the log folder it sets before the extension loads, unless OBSERVER_DATA_DIR is set already.
/** @type {(agent: string, dataDir?: string | null, writer?: string, extension?: string) => string} */
const loaderSource = (agent, dataDir = null, writer = 'scripts/setup-pi.js', extension = EXTENSION) => [
  `${MARK} ${writer}.`,
  '// Run it again after moving this copy of Session Observer, or with --remove to take this out.',
  "import { createRequire } from 'node:module';",
  ...(dataDir ? [`process.env.OBSERVER_DATA_DIR ||= ${JSON.stringify(dataDir)};`] : []),
  'let sessionObserver = () => {};',
  `try { sessionObserver = createRequire(import.meta.url)(${JSON.stringify(extension)}).forAgent(${JSON.stringify(agent)}); } catch {}`,
  'export default sessionObserver;',
  '',
].join('\r\n');

/** @type {(text: string) => boolean} */
const isOurs = text => text.startsWith(MARK);
const ROOT = path.join(__dirname, '..', '..', '..', '..'); // this copy of Session Observer
const EXTENSION_IN_COPY = path.relative(ROOT, EXTENSION); // server/lib/agents/pi/capture/extension.js
/** @type {(agent: AgentDir) => string} */
const targetOf = agent => path.join(agent.dir, 'extensions', FILE_NAME);

// writes the loader; throws when a file of that name is someone else's
/** @type {(agent: AgentDir, dataDir?: string | null) => string} */
function install(agent, dataDir = null) {
  const target = targetOf(agent);
  if (!writeOwnFile(target, loaderSource(agent.name, dataDir), isOurs)) throw new Error(`${agent.name}: ${target} exists and is not Session Observer's. Move it, then run this again.`);
  return target;
}

// takes the loader out; null when there was none; throws when the file is someone else's
/** @type {(agent: AgentDir) => string | null} */
function remove(agent) {
  const target = targetOf(agent);
  const removed = removeOwnFile(target, isOurs);
  if (removed === 'not ours') throw new Error(`${agent.name}: ${target} is not Session Observer's; left as it is.`);
  return removed === 'removed' ? target : null;
}

// whether the agent is set up on this machine: its home or its agent folder exists
/** @type {(agent: AgentDir) => boolean} */
const isSetUp = agent => fs.existsSync(agent.home) || fs.existsSync(agent.dir);

// the copy of Session Observer the agent's loader loads, and the log folder it sets ({ root, dataDir }), or null when
// there is no loader of ours
/** @type {(agent: AgentDir) => { root: string, dataDir: string | null } | null} */
function installed(agent) {
  let text;
  try { text = fs.readFileSync(targetOf(agent), 'utf8'); } catch { return null; }
  const extension = isOurs(text) && /createRequire\(import\.meta\.url\)\((?<path>"(?:[^"\\]|\\.)*")\)/.exec(text);
  if (!extension) return null;
  const extensionPath = String(JSON.parse(extension[1]));
  if (!extensionPath.endsWith(EXTENSION_IN_COPY)) return null;
  const dataDir = /OBSERVER_DATA_DIR \|\|= (?<path>"(?:[^"\\]|\\.)*");/.exec(text);
  return { root: extensionPath.slice(0, -EXTENSION_IN_COPY.length - 1), dataDir: dataDir ? String(JSON.parse(dataDir[1])) : null };
}

// what `session-observer install` and `update` use (scripts/cli.js) for pi or omp: an update keeps the log folder
/** @param {'pi' | 'omp'} name */
const installerFor = name => /** @satisfies {AgentInstaller} */ ({
  /** @param {NodeJS.ProcessEnv} [env] */
  isSetUp: (env = process.env) => isSetUp(agentDirs(env)[name]),
  /** @param {NodeJS.ProcessEnv} [env] */
  installed: (env = process.env) => installed(agentDirs(env)[name]),
  /**
   * @param {NodeJS.ProcessEnv} [env]
   * @param {{ dataDir?: string | null }} [options]
   */
  install: (env = process.env, { dataDir = null } = {}) => install(agentDirs(env)[name], dataDir),
  next: `Restart ${name}, or run /reload in it, to load it.`,
});
const installer = installerFor('pi');

module.exports = { agentDirs, install, remove, installed, isSetUp, loaderSource, FILE_NAME, installerFor, installer };
