// A transcript as the list of items the Context view shows, in order: prompts, replies, thinking, tool calls and
// results, attachments, compactions; plus the context window and the measured size of the first request.
'use strict';
/** @import { ContextItem, Fields, MeasuredSize, SentRequest, TextItem } from '../kit/agent-types' */
const { isRecord, list, num, record, str } = require('../../building-blocks/json-guards');
const { clipText, clipDeep, contentText, textLength } = require('../../building-blocks/transcript-rows');
const { attachmentRole, attachmentItem } = require('./attachments');
const { contextTokensOf } = require('../../building-blocks/token-usage');

/** @type {(message: Fields) => Fields[]} */
const contentBlocks = message => list(message.content).map(record);

/** @type {(row: Fields, ts: string | null) => ContextItem[]} */
function userItems(row, ts) {
  const message = record(row.message);
  /** @type {TextItem['kind']} */
  const kind = row.isCompactSummary ? 'summary' : row.isMeta ? 'meta' : 'user';
  if (typeof message.content === 'string') return [{ kind, ts, text: clipText(message.content) }];
  /** @type {ContextItem[]} */
  const items = [];
  for (const block of contentBlocks(message)) {
    if (block.type === 'tool_result') {
      items.push({
        kind: 'result', ts, id: str(block.tool_use_id), error: !!block.is_error,
        text: clipText(contentText(block.content)), agentId: str(record(row.toolUseResult).agentId) || null,
      });
    } else if (block.type === 'text') {
      items.push({ kind, ts, text: clipText(str(block.text) || '') });
    } else if (block.type === 'image') {
      items.push({ kind, ts, text: '[image]' });
    }
  }
  return items;
}

/** @type {(block: Fields, ts: string | null) => ContextItem | null} */
function assistantBlockItem(block, ts) {
  const text = str(block.text), thinking = str(block.thinking);
  if (block.type === 'text' && text?.trim()) return { kind: 'text', ts, text: clipText(text) };
  if (block.type === 'thinking' && thinking?.trim()) return { kind: 'thinking', ts, text: clipText(thinking) };
  if (block.type === 'tool_use') return { kind: 'call', ts, id: str(block.id), name: str(block.name), input: clipDeep(block.input) };
  return null;
}

/** @type {(rows: Fields[]) => ContextItem[]} */
function conversationItems(rows) {
  /** @type {ContextItem[]} */
  const items = [];
  const seenSteps = new Set();
  for (const row of rows) {
    const ts = str(row.timestamp) || null;
    if (row.type === 'system' && row.subtype === 'compact_boundary') {
      const { trigger, preTokens, postTokens } = record(row.compactMetadata);
      items.push({ kind: 'compact', ts, trigger: str(trigger) || null, preTokens: num(preTokens) || null, postTokens: num(postTokens) || null });
      continue;
    }
    if (row.type === 'attachment' && row.attachment) {
      items.push(attachmentItem(record(row.attachment), ts));
      continue;
    }
    const message = record(row.message);
    if (!row.message || (row.type !== 'user' && row.type !== 'assistant')) continue;
    if (row.type === 'user') {
      items.push(...userItems(row, ts));
      continue;
    }
    // one API response spans several lines (one per content block); its first line marks the model step
    const usage = message.usage, stepId = message.id || row.uuid;
    if (isRecord(usage) && stepId && !seenSteps.has(stepId)) {
      seenSteps.add(stepId);
      items.push({ kind: 'step', ts, model: str(message.model) || null, out: num(usage.output_tokens) || 0, ctx: contextTokensOf(usage) });
    }
    for (const block of contentBlocks(message)) {
      const item = assistantBlockItem(block, ts);
      if (item) items.push(item);
    }
  }
  return items;
}

// Measured size: the first model step's context (from usage) is everything the model was given up front, so it sets
// this session's characters per token, used for the cards' sizes instead of a flat 4.
const PLAUSIBLE_CHARS_PER_TOKEN = [1.5, 8];

/** @type {(rows: Fields[], firstStepRow: Fields | undefined) => number} */
function charactersBeforeFirstStep(rows, firstStepRow) {
  let characters = 0;
  for (const row of rows) {
    if (row === firstStepRow) break;
    const attachment = record(row.attachment);
    if (row.type === 'attachment' && row.attachment && attachmentRole(attachment.type) !== 'meta') {
      characters += attachmentItem(attachment, null).text.length;
    } else if (row.type === 'user' && row.message) {
      characters += textLength(contentText(record(row.message).content));
    }
  }
  return characters;
}

/** @type {(rows: Fields[], firstShape: Fields | null, sentMessages: SentRequest | null) => MeasuredSize | null} */
function measuredSize(rows, firstShape, sentMessages) {
  const firstStepRow = rows.find(row => row.type === 'assistant' && record(row.message).usage);
  const { usage } = record(firstStepRow?.message);
  if (!isRecord(usage)) return null;
  const firstCtx = contextTokensOf(usage);
  let chars = null;
  if (firstShape) {
    chars = list(firstShape.system).reduce((/** @type {number} */ sum, block) => sum + textLength(record(block).text), 0) + JSON.stringify(firstShape.tools || []).length;
    chars += sentMessages?.firstChars != null ? sentMessages.firstChars : charactersBeforeFirstStep(rows, firstStepRow);
  }
  const charsPerToken = chars && firstCtx ? chars / firstCtx : null;
  const [lowest, highest] = PLAUSIBLE_CHARS_PER_TOKEN;
  return { firstCtx, chars, cpt: charsPerToken && charsPerToken >= lowest && charsPerToken <= highest ? charsPerToken : null };
}

// The context window, from the latest /context report in the transcript ("**Tokens:** 51.9k / 1m (5%)"): the model
// id doesn't always say whether the session has the 1M window.
const CONTEXT_REPORT = /\*\*Tokens:\*\*\s*[\d.]+[km]?\s*\/\s*(?<window>[\d.]+)(?<unit>[km]?)/i;
/** @type {Record<string, number>} */
const UNIT_MULTIPLIER = { k: 1e3, m: 1e6 };

/** @type {(rows: Fields[]) => number | null} */
function reportedContextWindow(rows) {
  for (let index = rows.length - 1; index >= 0; index--) {
    const content = rows[index].type === 'user' ? record(rows[index].message).content : null;
    if (typeof content !== 'string' || !content.startsWith('## Context Usage')) continue;
    const match = CONTEXT_REPORT.exec(content);
    if (match) return Math.round(parseFloat(match[1]) * (UNIT_MULTIPLIER[match[2].toLowerCase()] || 1)) || null;
  }
  return null;
}

module.exports = { conversationItems, measuredSize, reportedContextWindow };
