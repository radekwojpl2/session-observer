// Usage over time: what a session's model steps cost and used, and the prompts it got, per 15 minutes. The usage
// feature (features/usage) adds the slots up into the days of the reader's time zone; 15 minutes fit every zone's
// offset from UTC (+5:45 too), so a slot never straddles a midnight. The slots are kept as the events arrive, so the
// events dropped to keep MAX_EVENTS_PER_SESSION still count.
'use strict';
/** @import { ModelUsage, Session, SessionEvent, UsageSlot } from '../session-types' */

const SLOT_MS = 15 * 60000;
const NO_MODEL = '?';

/** @type {() => ModelUsage} */
const newModelUsage = () => ({ usd: 0, unpriced: 0, steps: 0, input: 0, output: 0, cache_read: 0, cache_write: 0 });

// the slot an event falls in (its start, in ms since 1970), or null for an event without a readable time
/** @type {(session: Session, event: SessionEvent) => UsageSlot | null} */
function slotOf(session, event) {
  const time = Date.parse(event.ts);
  if (!Number.isFinite(time)) return null;
  const start = Math.floor(time / SLOT_MS) * SLOT_MS;
  return (session.usageSlots[start] ||= { prompts: 0, models: {} });
}

/** @type {(value: unknown) => number} */
const count = value => (Number(value) > 0 ? Number(value) : 0);

// a model step: its tokens, and its cost as step-cost.js set it (cost_usd null: its model has no price)
/** @type {(session: Session, step: SessionEvent) => void} */
function addStepToSlot(session, step) {
  const slot = slotOf(session, step);
  if (!slot) return;
  const data = step.data || {};
  const model = typeof data.model === 'string' && data.model ? data.model : session.model || NO_MODEL;
  const usage = (slot.models[model] ||= newModelUsage());
  const tokens = data.tokens || {};
  usage.steps++;
  usage.input += count(tokens.input);
  usage.output += count(tokens.output);
  usage.cache_read += count(tokens.cache_read);
  usage.cache_write += count(tokens.cache_write);
  if (step.cost_usd == null) usage.unpriced++;
  else usage.usd += step.cost_usd;
}

/** @type {(session: Session, event: SessionEvent) => void} */
function addPromptToSlot(session, event) {
  const slot = slotOf(session, event);
  if (slot) slot.prompts++;
}

module.exports = { SLOT_MS, addStepToSlot, addPromptToSlot };
