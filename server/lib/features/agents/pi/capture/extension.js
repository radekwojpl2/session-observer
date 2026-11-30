// The Session Observer extension, running inside pi or omp. Neither runs hook commands: they load extensions, which
// subscribe to events in the agent's own process. scripts/setup-pi.js writes a one-line ES module into the agent's
// extensions folder that requires this file and exports forAgent('pi' | 'omp'). Every event goes through
// translate.js into the same log as the hook commands (scripts/hook.js). Like a hook, it must never break the agent:
// every handler swallows its errors and returns nothing, so it never blocks a tool or changes a result.
'use strict';
const path = require('path');
const { createPiTranslator } = require('../translate');

const HOOK_SCRIPT = path.join(__dirname, '..', '..', '..', '..', '..', '..', 'scripts', 'hook.js');

const registered = new WeakSet(); // the extension APIs already subscribed to (both loaders may run in one process)

const quietly = fn => { try { fn(); } catch { /* never reach the agent */ } };

// the agent's own event as the log can hold it: one that can't be written as JSON keeps only its name
function safeNative(native) {
  if (!native) return null;
  try { JSON.stringify(native); return native; } catch { return { event: native.event }; }
}

function forAgent(agent) {
  let hook = null;
  let translator = null;
  function translatorOf() {
    if (translator) return translator;
    hook = require(HOOK_SCRIPT);
    translator = createPiTranslator({
      agent,
      emit: (eventName, sessionId, data, { native = null, parents = [] } = {}) =>
        hook.recordEvent({ ...data, session_id: sessionId, hook_event_name: eventName }, eventName, agent, parents, safeNative(native)),
      // the dashboard server runs on Node; omp runs on Bun, so it is started with the node on PATH
      onSessionStart: () => { hook.ensureServer(process.versions.bun ? 'node' : process.execPath).catch(() => {}); },
    });
    return translator;
  }

  return function sessionObserver(api) {
    if (!api || typeof api.on !== 'function' || registered.has(api)) return;
    registered.add(api);
    let handlers;
    try { handlers = translatorOf(); } catch { return; } // no observer: no handlers, the agent runs as usual
    for (const name of Object.keys(handlers)) {
      quietly(() => api.on(name, (event, ctx) => { quietly(() => handlers[name](event, ctx)); }));
    }
  };
}

module.exports = { forAgent };
