'use strict';
// Session Observer dashboard — Limits, its data: the newest reading of each usage limit (GET /api/limits, then the live
// message "limits") and the agents on this machine (GET /api/limits/agents). The page asks an agent for
// nothing but with Read now: a click, on an agent it is turned on for in Settings → Limits.
const LIMIT_NEARLY_FULL = 75, LIMIT_ALMOST_OUT = 90; // percent used
/** @type {Record<string, string>} */
const LIMIT_PROVIDERS = { anthropic: 'Anthropic', openai: 'OpenAI', github: 'GitHub', opencode: 'OpenCode Zen', 'opencode-go': 'OpenCode Go' };
const LIMIT_ORDER = ['5h', '7d', 'month', 'spend'];

/** @type {LimitsView} */
const limitsView = { limits: null, agents: null, error: null, reading: new Set(), failures: new Map(), settingsError: null };

/** @param {{ limits: UsageLimit[] }} message */
function takeLimits({ limits }) {
  limitsView.limits = limits;
  checkLimitAlerts(); // features/alerts
  markViewDirty();
}

async function loadLimits() {
  try {
    const [limits, agents] = await Promise.all([answerOrThrow('GET /api/limits', {}), answerOrThrow('GET /api/limits/agents', {})]);
    Object.assign(limitsView, { agents, error: null });
    takeLimits({ limits });
  } catch (error) {
    limitsView.error = error instanceof Error ? error.message : String(error);
    markViewDirty();
  }
}

/** @param {string} agent */
async function readLimitsNow(agent) {
  if (limitsView.reading.has(agent)) return;
  limitsView.reading.add(agent);
  limitsView.failures.delete(agent);
  markViewDirty();
  try {
    const { limits, failure } = await answerOrThrow('POST /api/limits/read-now', {}, { agent });
    if (failure) limitsView.failures.set(agent, failure);
    takeLimits({ limits });
  } catch (error) {
    limitsView.failures.set(agent, { kind: 'failed', message: error instanceof Error ? error.message : String(error) });
  }
  limitsView.reading.delete(agent);
  markViewDirty();
}

/** @param {{ agent: string, on?: boolean, keyVariable?: string }} change */
async function changeReadNow(change) {
  try {
    const { agents } = await answerOrThrow('PUT /api/limits/read-now', {}, change);
    Object.assign(limitsView, { agents, settingsError: null });
    limitsView.failures.delete(change.agent);
  } catch (error) {
    limitsView.settingsError = error instanceof Error ? error.message : String(error);
  }
  markViewDirty();
}

// after its reset time a reading is not current: the server sends no percentage with it, and neither says so before the
// next message comes
/** @param {UsageLimit} limit */
const isLimitReset = limit => limit.resetsAt !== null && Date.parse(limit.resetsAt) <= Date.now();

// the limits that stop an agent, or soon will: reached first, then the fullest
/** @returns {UsageLimit[]} */
function pressingLimits() {
  const pressing = (limitsView.limits || []).filter(limit => !isLimitReset(limit) && (limit.reached || (limit.usedPercent ?? 0) >= LIMIT_NEARLY_FULL));
  return pressing.sort((a, b) => Number(b.reached) - Number(a.reached) || (b.usedPercent ?? 0) - (a.usedPercent ?? 0));
}

// '5h:Spark' → '5 hours · Spark'; an id with no name here is shown as the agent gives it
/** @param {string} id */
function limitName(id) {
  /** @type {Record<string, string>} */
  const names = TEXT.limits.names;
  const [window, ...rest] = id.split(':'), name = names[window];
  return name ? [name, ...rest].join(' · ') : id;
}
/** @param {string} provider */
const limitProviderName = provider => LIMIT_PROVIDERS[provider] || provider;

/** @param {string} id */
function limitRank(id) {
  const rank = LIMIT_ORDER.indexOf(id.split(':')[0]);
  return rank < 0 ? LIMIT_ORDER.length : rank;
}

// a card for each agent that is on this machine, has a loaded session or reported a limit, in the agents' order
/** @returns {LimitsCard[]} */
function limitsCards() {
  const limits = limitsView.limits || [], known = new Map((limitsView.agents || []).map(each => [each.agent, each]));
  const used = new Set([...known.keys(), ...limits.map(limit => limit.agent), ...[...state.sessions.values()].map(session => agentKey(session.agent))]);
  return [...AGENTS.keys()].filter(agent => used.has(agent)).map(agent => {
    const own = limits.filter(limit => limit.agent === agent), providers = [...new Set(own.map(limit => limit.provider))].sort();
    return {
      agent, setup: known.get(agent)?.setup ?? null, readNow: known.get(agent)?.readNow ?? null,
      providers: providers.map(provider => ({
        provider, limits: own.filter(limit => limit.provider === provider).sort((a, b) => limitRank(a.id) - limitRank(b.id) || a.id.localeCompare(b.id)),
      })),
    };
  });
}
