// The Session Observer extension, running inside pi or omp. Neither runs hook commands: they load extensions, which
// subscribe to events in the agent's own process. scripts/setup-pi.js writes a one-line ES module into the agent's
// extensions folder that requires this file and exports forAgent('pi' | 'omp'). Every event goes through
// translate.js into the same log as the hook commands (scripts/hook.js). Like a hook, it must never break the agent:
// every handler swallows its errors and returns nothing, so it never blocks a tool or changes a result.
//   The extension runs in the agent's process, so a SessionStart keeps that process as the agent's (for Focus and
// Screens), with no walk up the parents as a hook command needs. omp starts it under its launcher, omp.exe; the agent
// is the Bun process it starts, attached to the same terminal.
'use strict';
const path = require('path');
const { createPiTranslator } = require('../translate');

const HOOK_SCRIPT = path.join(__dirname, '..', '..', '..', '..', '..', 'scripts', 'hook.js');

const registered = new WeakSet(); // the extension APIs already subscribed to (both loaders may run in one process)

const quietly = fn => { try { fn(); } catch { /* never reach the agent */ } };

// the agent's own event as the log can hold it: one that can't be written as JSON keeps only its name
function safeNative(native) {
  if (!native) return null;
  try { JSON.stringify(native); return native; } catch { return { event: native.event }; }
}

// this process, as the agent's: { pid, started } (when it started, ms since 1970: Node and Bun give it as
// performance.timeOrigin, within milliseconds of what the system says), or { missing } where Focus is not supported
function ownProcess() {
  const { canFocusWindows } = require('../../../building-blocks/agent-window');
  if (!canFocusWindows) return { missing: 'unsupported' };
  return { pid: process.pid, started: Math.round(performance.timeOrigin || Date.now() - process.uptime() * 1000) };
}

// the extension for one agent ('pi' or 'omp'): what pi and omp call with their extension API, once per session that
// loads extensions (omp: each subagent too). One translator serves all of them, so a subagent's session can be linked
// to the call that started it; each event is handled with the API of the session it came from.
function forAgent(agent) {
  let handlers = null;
  function handlersOf() {
    if (handlers) return handlers;
    const hook = require(HOOK_SCRIPT);
    handlers = createPiTranslator({
      agent,
      emit: (eventName, sessionId, data, { native = null, parents = [] } = {}) =>
        hook.recordEvent({ ...data, session_id: sessionId, hook_event_name: eventName }, eventName, agent, parents, safeNative(native), null,
          eventName === 'SessionStart' ? ownProcess() : null),
      // the dashboard server runs on Node; omp runs on Bun, so it is started with the node on PATH
      onSessionStart: () => { hook.ensureServer(process.versions.bun ? 'node' : process.execPath).catch(() => {}); },
    });
    return handlers;
  }

  return function sessionObserver(api) {
    if (!api || typeof api.on !== 'function' || registered.has(api)) return;
    registered.add(api);
    let all;
    try { all = handlersOf(); } catch { return; } // no observer: no handlers, the agent runs as usual
    for (const name of Object.keys(all)) {
      quietly(() => api.on(name, (event, ctx) => { quietly(() => all[name](event, ctx, api)); }));
    }
  };
}

module.exports = { forAgent };
