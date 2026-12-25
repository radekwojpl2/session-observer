'use strict';
// Session Observer dashboard — what a model runs as: its name, and the thinking level (low, medium, high, xhigh,
// max…), as the agents record it: Claude Code on its hook events ({ level }), Codex on its model steps (from its
// session file), OpenCode on its prompts and steps (the model variant you picked).

// the main agent's model in a turn: the one its last model step names ('' when no step names one)
/** @param {DashboardTurn} turn */
function turnModel(turn) {
  for (let index = turn.events.length - 1; index >= 0; index--) {
    const event = turn.events[index];
    if (event.event !== 'ModelStep' || event.data?.subagent || event.data?.agent_id != null) continue;
    // (Claude Code names a step it made up itself, such as an error, <synthetic>: not a model)
    if (event.data?.model && !/^<.*>$/.test(event.data.model)) return event.data.model;
  }
  return '';
}

// how high a level is, 0–5, for the badge's bars (a level an agent names that isn't here: 0, shown by its name only)
/** @type {Record<string, number>} */
const EFFORT_RANKS = { none: 0, minimal: 1, low: 1, medium: 2, high: 3, xhigh: 4, max: 5 };
/** @param {string | null | undefined} level */
const effortRank = level => EFFORT_RANKS[String(level).toLowerCase()] || 0;

// an event's thinking level: a name, or Claude Code's { level }; '' when it names none
/** @param {DashboardEvent | null | undefined} event */
function effortOfEvent(event) {
  const effort = event?.data?.effort;
  return (typeof effort === 'string' ? effort : effort?.level) || '';
}

// the main agent's thinking level in a turn: the last one its events name ('' when none does; a subagent can run at
// its own)
/** @param {DashboardTurn} turn */
function turnEffort(turn) {
  for (let index = turn.events.length - 1; index >= 0; index--) {
    const event = turn.events[index];
    if (event.data?.subagent || event.data?.agent_id != null) continue;
    const level = effortOfEvent(event);
    if (level) return level;
  }
  return '';
}

// a level's name as shown: null (back to the model's default, which the agent doesn't name) reads "default"
/** @param {string | null | undefined} level */
const effortLevelName = level => (level === null ? TEXT.defaultLevel : String(level));

// a session's thinking levels in the order it ran at them ([] when none is known; null: back to the model's default),
// and as one label ("high → xhigh")
/** @param {DashboardSession | null | undefined} session */
const sessionEfforts = session => (session?.efforts?.length ? session.efforts : session?.effort ? [session.effort] : []);
/** @param {DashboardSession | null | undefined} session */
const sessionEffortText = session => sessionEfforts(session).map(effortLevelName).join(' → ');
