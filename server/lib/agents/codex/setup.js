// Adds this copy's hooks to the Codex CLI's hooks file ($CODEX_HOME/hooks.json, by default ~/.codex/hooks.json), or
// takes them out. The Codex desktop app can load the hooks from the plugin itself (.codex-plugin/plugin.json) instead.
// CLIs: scripts/setup-codex.js, and `session-observer install codex` (scripts/cli.js) through `installer`.
//
// Other hooks in the file are kept as they are. Codex runs a new or changed hook only after you trust it in /hooks.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..', '..', '..'); // this copy of Session Observer
const HOOK_SCRIPT = path.join(ROOT, 'scripts', 'hook.js');
const PLUGIN_MANIFEST = path.join(ROOT, '.codex-plugin', 'plugin.json'); // its "hooks" are the Codex hooks
// our hook commands end with this, which is how a later run finds (and replaces) them
const OUR_COMMAND = /scripts[\\/]+hook\.js"?\s+\w+\s+--agent codex\s*$/;
const COPY_OF_COMMAND = /^node "(?<root>.+?)[\\/]+scripts[\\/]+hook\.js"/; // the copy an installed command runs

const codexHome = (env = process.env) => env.CODEX_HOME || path.join(os.homedir(), '.codex');
const hooksFile = (env = process.env) => path.join(codexHome(env), 'hooks.json');
const isOurHook = handler => handler && typeof handler.command === 'string' && OUR_COMMAND.test(handler.command);

// the plugin's Codex hooks, with ${PLUGIN_ROOT} replaced by this folder's real path (a user hooks file has no plugin root)
function ourHooks() {
  const pluginHooks = JSON.parse(fs.readFileSync(PLUGIN_MANIFEST, 'utf8')).hooks.hooks;
  const command = event => `node "${HOOK_SCRIPT}" ${event} --agent codex`;
  return Object.fromEntries(Object.entries(pluginHooks).map(([event, groups]) => [event,
    groups.map(group => ({ ...group, hooks: group.hooks.map(handler => ({ ...handler, command: command(event) })) }))]));
}

// the hooks file; a broken one throws, and is never overwritten
function readHooksFile(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { hooks: {} }; }
  let config;
  try { config = JSON.parse(text); } catch (error) { throw new Error(`Could not read ${file}: ${error.message}. Fix or move it, then run this again.`); }
  if (!config.hooks || typeof config.hooks !== 'object') config.hooks = {};
  return config;
}

// every group without our handlers; groups left empty are dropped, and so are events left with no groups
function withoutOurHooks(hooks) {
  const kept = {};
  for (const [event, groups] of Object.entries(hooks)) {
    const remaining = (Array.isArray(groups) ? groups : [])
      .map(group => ({ ...group, hooks: (group.hooks || []).filter(handler => !isOurHook(handler)) }))
      .filter(group => group.hooks.length);
    if (remaining.length) kept[event] = remaining;
  }
  return kept;
}

function writeHooks(env, withOurs) {
  const file = hooksFile(env);
  const config = readHooksFile(file);
  const hooks = withoutOurHooks(config.hooks);
  if (withOurs) for (const [event, groups] of Object.entries(ourHooks())) hooks[event] = [...(hooks[event] || []), ...groups];
  config.hooks = hooks;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
  return file;
}

// adds or updates our hooks; returns the hooks file
const install = (env = process.env) => writeHooks(env, true);
// takes our hooks out; returns the hooks file
const remove = (env = process.env) => writeHooks(env, false);

// the copy of Session Observer the installed hooks run ({ root }), or null when none of ours is there
function installed(env = process.env) {
  let config;
  try { config = readHooksFile(hooksFile(env)); } catch { return null; }
  for (const groups of Object.values(config.hooks)) {
    for (const group of Array.isArray(groups) ? groups : []) {
      for (const handler of group.hooks || []) {
        const match = isOurHook(handler) && COPY_OF_COMMAND.exec(handler.command);
        if (match) return { root: match.groups.root };
      }
    }
  }
  return null;
}

// what `session-observer install` and `update` use (scripts/cli.js); every agent installed that way has one
const installer = {
  isSetUp: (env = process.env) => fs.existsSync(codexHome(env)),
  installed,
  install: (env = process.env) => install(env),
  next: 'Start Codex, run /hooks and trust the Session Observer hooks.',
};

module.exports = { install, remove, installed, hooksFile, installer };
