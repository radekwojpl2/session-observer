// Adds this copy's hooks to the Codex CLI's hooks file ($CODEX_HOME/hooks.json, by default ~/.codex/hooks.json), or
// takes them out. The Codex desktop app can load the hooks from the plugin itself (.codex-plugin/plugin.json) instead.
// CLIs: scripts/setup-codex.js, and `session-observer install codex` (scripts/cli.js) through `installer`.
//
// Other hooks in the file are kept as they are. Codex runs a new or changed hook only after you trust it in /hooks.
'use strict';
/** @import { AgentInstaller, Fields } from '../kit/agent-types' */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isRecord, list, record } = require('../../building-blocks/json-guards');

/** @typedef {Fields & { hooks: unknown[] }} HookGroup a matcher and its hook commands */

const ROOT = path.join(__dirname, '..', '..', '..', '..'); // this copy of Session Observer
const HOOK_SCRIPT = path.join(ROOT, 'scripts', 'hook.js');
const PLUGIN_MANIFEST = path.join(ROOT, '.codex-plugin', 'plugin.json'); // its "hooks" are the Codex hooks
// our hook commands end with this, which is how a later run finds (and replaces) them
const OUR_COMMAND = /scripts[\\/]+hook\.js"?\s+\w+\s+--agent codex\s*$/;
const COPY_OF_COMMAND = /^node "(?<root>.+?)[\\/]+scripts[\\/]+hook\.js"/; // the copy an installed command runs

/** @type {(env?: NodeJS.ProcessEnv) => string} */
const codexHome = (env = process.env) => env.CODEX_HOME || path.join(os.homedir(), '.codex');
/** @type {(env?: NodeJS.ProcessEnv) => string} */
const hooksFile = (env = process.env) => path.join(codexHome(env), 'hooks.json');
/**
 * @param {unknown} handler
 * @returns {handler is { command: string }}
 */
const isOurHook = handler => {
  const { command } = record(handler);
  return typeof command === 'string' && OUR_COMMAND.test(command);
};
/** @type {(groups: unknown) => HookGroup[]} */
const groupsOf = groups => list(groups).map(record).map(group => ({ ...group, hooks: list(group.hooks) }));

// the plugin's Codex hooks, with ${PLUGIN_ROOT} replaced by this folder's real path (a user hooks file has no plugin root)
/** @type {() => Record<string, HookGroup[]>} */
function ourHooks() {
  const pluginHooks = record(record(record(JSON.parse(fs.readFileSync(PLUGIN_MANIFEST, 'utf8'))).hooks).hooks);
  /** @type {(event: string) => string} */
  const command = event => `node "${HOOK_SCRIPT}" ${event} --agent codex`;
  return Object.fromEntries(Object.entries(pluginHooks).map(([event, groups]) => [event,
    groupsOf(groups).map(group => ({ ...group, hooks: group.hooks.map(handler => ({ ...record(handler), command: command(event) })) }))]));
}

// the hooks file; a broken one throws, and is never overwritten
/** @type {(file: string) => Fields & { hooks: Fields }} */
function readHooksFile(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return { hooks: {} }; }
  let config;
  try { config = JSON.parse(text); } catch (error) { throw new Error(`Could not read ${file}: ${/** @type {Error} */ (error).message}. Fix or move it, then run this again.`); }
  if (!isRecord(config)) throw new Error(`Could not read ${file}: it is not a JSON object. Fix or move it, then run this again.`);
  return Object.assign(config, { hooks: record(config.hooks) });
}

// every group without our handlers; groups left empty are dropped, and so are events left with no groups
/** @type {(hooks: Fields) => Record<string, HookGroup[]>} */
function withoutOurHooks(hooks) {
  /** @type {Record<string, HookGroup[]>} */
  const kept = {};
  for (const [event, groups] of Object.entries(hooks)) {
    const remaining = groupsOf(groups)
      .map(group => ({ ...group, hooks: group.hooks.filter(handler => !isOurHook(handler)) }))
      .filter(group => group.hooks.length);
    if (remaining.length) kept[event] = remaining;
  }
  return kept;
}

/** @type {(env: NodeJS.ProcessEnv, withOurs: boolean) => string} */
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
/** @type {(env?: NodeJS.ProcessEnv) => string} */
const install = (env = process.env) => writeHooks(env, true);
// takes our hooks out; returns the hooks file
/** @type {(env?: NodeJS.ProcessEnv) => string} */
const remove = (env = process.env) => writeHooks(env, false);

// the copy of Session Observer the installed hooks run ({ root }), or null when none of ours is there
/** @type {(env?: NodeJS.ProcessEnv) => { root: string } | null} */
function installed(env = process.env) {
  let config;
  try { config = readHooksFile(hooksFile(env)); } catch { return null; }
  for (const groups of Object.values(config.hooks)) {
    for (const group of groupsOf(groups)) {
      for (const handler of group.hooks) {
        const match = isOurHook(handler) && COPY_OF_COMMAND.exec(handler.command);
        if (match) return { root: match[1] };
      }
    }
  }
  return null;
}

// what `session-observer install` and `update` use (scripts/cli.js); every agent installed that way has one
const installer = /** @satisfies {AgentInstaller} */ ({
  /** @param {NodeJS.ProcessEnv} [env] */
  isSetUp: (env = process.env) => fs.existsSync(codexHome(env)),
  installed,
  /** @param {NodeJS.ProcessEnv} [env] */
  install: (env = process.env) => install(env),
  next: 'Start Codex, run /hooks and trust the Session Observer hooks.',
});

module.exports = { install, remove, installed, hooksFile, installer };
