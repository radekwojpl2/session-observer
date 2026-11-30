// Installs or removes the Session Observer extension for pi and omp: a one-line ES module, extensions/
// session-observer.js in the agent's folder, that loads capture/extension.js from this copy with its agent's name.
// CLI: scripts/setup-pi.js.
//
// pi's folder follows PI_CODING_AGENT_DIR. An omp profile's follows OMP_PROFILE; OMP_AGENT_DIR names another.
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const EXTENSION = path.join(__dirname, 'capture', 'extension.js');
const FILE_NAME = 'session-observer.js';
const MARK = '// Session Observer extension, written by'; // how a later run knows the file is ours

// where each agent keeps its extensions, by this environment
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
// extension itself, a CommonJS file like the rest of this plugin, with require.
// `dataDir`: the log folder it sets before the extension loads, unless OBSERVER_DATA_DIR is set already.
const loaderSource = (agent, dataDir = null, writer = 'scripts/setup-pi.js') =>
  `${MARK} ${writer}.\r\n// Run it again after moving this copy of Session Observer, or with --remove to take this out.\r\n` +
  "import { createRequire } from 'node:module';\r\n" +
  (dataDir ? `process.env.OBSERVER_DATA_DIR ||= ${JSON.stringify(dataDir)};\r\n` : '') +
  `export default createRequire(import.meta.url)(${JSON.stringify(EXTENSION)}).forAgent(${JSON.stringify(agent)});\r\n`;

const isOurs = file => { try { return fs.readFileSync(file, 'utf8').startsWith(MARK); } catch { return false; } };
const targetOf = agent => path.join(agent.dir, 'extensions', FILE_NAME);

// writes the loader; throws when a file of that name is someone else's
function install(agent, dataDir = null) {
  const target = targetOf(agent);
  if (fs.existsSync(target) && !isOurs(target)) throw new Error(`${agent.name}: ${target} exists and is not Session Observer's. Move it, then run this again.`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, loaderSource(agent.name, dataDir));
  return target;
}

// takes the loader out; null when there was none; throws when the file is someone else's
function remove(agent) {
  const target = targetOf(agent);
  if (!fs.existsSync(target)) return null;
  if (!isOurs(target)) throw new Error(`${agent.name}: ${target} is not Session Observer's; left as it is.`);
  fs.unlinkSync(target);
  return target;
}

module.exports = { agentDirs, install, remove, loaderSource, FILE_NAME };
