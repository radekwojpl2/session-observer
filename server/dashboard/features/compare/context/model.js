'use strict';
// Session Observer dashboard — Compare, what fills each session's context: the categories of the Context view
// (features/context/render/usage.js), as rows of the Context group in Numbers. The total is measured, the parts are
// estimates. Neither more nor less of one is better.
const COMPARE_CONTEXT_PARTS = Object.keys(USAGE_CATEGORY_CARD);

// only the numbers are kept of the answer: it holds the whole conversation
/**
 * @param {SessionContext | NoSessionContext} answer
 * @returns {ComparedContext}
 */
function comparedContextOf(answer) {
  /** @type {ComparedContext} */
  const none = { tokens: null, window: null, parts: {}, hasPrompt: false, isMissing: false };
  if ('error' in answer) {
    if (answer.missing) return { ...none, isMissing: true };
    throw new Error(answer.error);
  }
  const tokens = answer.items.filter(item => item.kind === 'step').at(-1)?.ctx;
  if (!tokens) return none;
  /** @type {Map<string, number>} */
  const found = new Map(usageCategories(answer, tokens, answer.measured?.cpt || 4).map(([id, , size]) => [id, size]));
  const hasPrompt = answer.system != null, hasTools = hasPrompt && !!answer.tools;
  /** @type {Record<string, boolean>} */
  const isKnown = { sys: hasPrompt, tools: hasTools, mcpt: hasTools, mcpi: !!answer.mcp, mem: !!answer.instructions, skills: !!answer.skills, agents: !!answer.agents, defer: !!answer.deferred, msgs: true };
  const parts = Object.fromEntries(COMPARE_CONTEXT_PARTS.map(id => [id, isKnown[id] ? found.get(id) ?? 0 : null]));
  return { tokens, window: answer.window || contextWindowFor(answer, tokens), parts, hasPrompt, isMissing: false };
}

/** @type {CompareNumber} */
const CONTEXT_TOKENS_METRIC = { id: 'contextTokens', group: 'context', value: session => compareSourceOf('context', session).data?.tokens, format: formatTokenCount, absolute: true };

// a part is an estimate: from 1,000 tokens it counts in hundreds, as it is written, so 5,102 and 5,098 are the same
/** @param {number | null | undefined} tokens */
const estimatedTokens = tokens => (tokens && tokens >= 1000 ? Math.round(tokens / 100) * 100 : tokens);

// a category's row, for one that any session has
/**
 * @param {string} part
 * @returns {CompareNumber}
 */
const contextPartMetric = part => ({ id: part, group: 'context', value: session => estimatedTokens(compareSourceOf('context', session).data?.parts[part]), format: formatTokenCount, absolute: true });

/** @param {DashboardSession[]} sessions */
const comparedContextParts = sessions => COMPARE_CONTEXT_PARTS.filter(part => sessions.some(session => compareSourceOf('context', session).data?.parts[part]));
