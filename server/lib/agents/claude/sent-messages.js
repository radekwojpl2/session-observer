// The exact messages of the latest API request ("As sent"), when this Claude Code version records them.
//
// Each 'api-request' row keeps the first `keep` messages of the request before it (same querySource) and adds `tail`,
// a list of message hashes; 'api-request-blob' rows hold messages by hash. Messages the transcript already has (the
// model's replies and tool results) are mostly not stored as blobs: those are rebuilt from the transcript and marked
// recorded: false.
'use strict';
/** @import { Fields, SentBlock, SentRequest } from '../kit/agent-types' */
const { isRecord, list, num, record, str } = require('../../building-blocks/json-guards');
const { clipText, clipDeep, contentText, textLength } = require('../../building-blocks/transcript-rows');

// a message of a request; recorded: as the transcript stored it, missing: nothing has it
/** @typedef {{ role: string, content: unknown, ts?: string, recorded?: boolean, missing?: boolean }} Message */
/** @typedef {Message & { ts: string }} TimedMessage */

// one content block in the form the page shows
/** @type {(value: unknown) => SentBlock} */
function sentBlock(value) {
  const block = record(value);
  switch (block.type) {
    case 'text': return { type: 'text', text: clipText(str(block.text) || '') };
    case 'thinking': return { type: 'thinking', text: clipText(str(block.thinking) || ''), signature: String(block.signature || '').length };
    case 'redacted_thinking': return { type: 'thinking', text: '', signature: String(block.data || '').length };
    case 'tool_use': return { type: 'tool_use', id: str(block.id), name: str(block.name), input: clipDeep(block.input) };
    case 'tool_result': return { type: 'tool_result', id: str(block.tool_use_id), error: !!block.is_error, text: clipText(contentText(block.content)) };
    case 'tool_addition': {
      const tool = record(block.tool), definition = isRecord(tool.definition) ? tool.definition : tool;
      return { type: 'tool_addition', name: str(definition.name) || '?', description: clipText(String(definition.description || '')), schema: definition.input_schema || null };
    }
    case 'image': return { type: 'image' };
    default: return { type: str(block.type) || '?', text: clipText(JSON.stringify(value)) };
  }
}

/** @type {(message: Pick<Message, 'content'>) => SentBlock[]} */
function sentBlocksOf(message) {
  if (typeof message.content === 'string') return [{ type: 'text', text: clipText(message.content) }];
  return list(message.content).map(sentBlock);
}

const HAS_TEXT = new Set(['text', 'thinking', 'tool_result']);
/** @type {(block: SentBlock) => number} */
const blockCharacters = block => (HAS_TEXT.has(block.type) ? textLength(block.text) : JSON.stringify(block).length);
/** @type {(message: Message) => number} */
const messageCharacters = message => sentBlocksOf(message).reduce((sum, block) => sum + blockCharacters(block), 0);

// What the transcript has that a request may refer to without storing it: the model's replies (one per API response,
// its blocks spread over several rows), tool results by tool_use id, and your prompts.
/** @type {(rows: Fields[]) => { replies: TimedMessage[], toolResults: Map<unknown, unknown>, prompts: TimedMessage[] }} */
function transcriptMessages(rows) {
  /** @type {(TimedMessage & { content: unknown[] })[]} */
  const replies = [];
  /** @type {Map<unknown, TimedMessage & { content: unknown[] }>} */
  const replyById = new Map();
  const toolResults = new Map();
  /** @type {TimedMessage[]} */
  const prompts = [];
  for (const row of rows) {
    const message = record(row.message), blocks = list(message.content), ts = str(row.timestamp) || '';
    if (!row.message || (row.type !== 'user' && row.type !== 'assistant')) continue;
    const isToolResultMessage = row.type === 'user' && blocks.some(block => record(block).type === 'tool_result');
    if (row.type === 'assistant' && message.usage) {
      const id = message.id || row.uuid;
      let reply = replyById.get(id);
      if (!reply) {
        reply = { role: 'assistant', content: [], ts };
        replyById.set(id, reply);
        replies.push(reply);
      }
      reply.content.push(...blocks);
    } else if (isToolResultMessage) {
      for (const block of blocks) if (record(block).type === 'tool_result') toolResults.set(record(block).tool_use_id, block);
    } else if (row.type === 'user' && !row.isMeta && !row.isCompactSummary) {
      prompts.push({ role: 'user', content: message.content, ts });
    }
  }
  return { replies, toolResults, prompts };
}

// hands out messages in order: the first one not handed out yet at or after a time
/** @type {(messages: TimedMessage[]) => (since: string | undefined) => TimedMessage | undefined} */
function inOrderPicker(messages) {
  const taken = new Set();
  return since => {
    const message = messages.find(candidate => !taken.has(candidate) && candidate.ts >= (since || ''));
    if (message) taken.add(message);
    return message;
  };
}

/** @type {(rows: Fields[]) => SentRequest | null} */
function sentMessagesOf(rows) {
  /** @type {Map<unknown, Fields>} */
  const blobs = new Map();
  /** @type {Fields[]} */
  const requests = [];
  for (const row of rows) {
    if (row.type === 'api-request-blob' && row.hash && isRecord(row.message)) blobs.set(row.hash, row.message);
    else if (row.type === 'api-request' && Array.isArray(row.tail)) requests.push(row);
  }
  if (!requests.length) return null;
  const chain = requests.filter(request => request.querySource === requests[requests.length - 1].querySource);

  const { replies, toolResults, prompts } = transcriptMessages(rows);
  const nextReply = inOrderPicker(replies);
  const nextPrompt = inOrderPicker(prompts);

  // a message the request only names by hash: a recorded blob, else rebuilt from the transcript
  /** @type {(hash: unknown, isFirstOfTail: boolean, previousRequest: Fields | null, messagesSoFar: Message[]) => Message | null} */
  function rebuildMessage(hash, isFirstOfTail, previousRequest, messagesSoFar) {
    const blob = blobs.get(hash);
    if (blob) return { role: str(blob.role) ?? '?', content: blob.content, recorded: true };
    // the reply to the request before
    if (isFirstOfTail && previousRequest) {
      const reply = nextReply(str(previousRequest.timestamp));
      if (reply) return reply;
    }
    const lastMessage = messagesSoFar.at(-1);
    if (lastMessage?.role !== 'assistant') return null;
    // the results of the calls in the message before
    const results = list(lastMessage.content).map(record)
      .filter(block => block.type === 'tool_use')
      .map(block => toolResults.get(block.id))
      .filter(Boolean);
    if (results.length) return { role: 'user', content: results };
    // a reply with no calls: your next prompt
    return nextPrompt(lastMessage.ts) || null;
  }

  /** @type {Map<unknown, Message>} */
  const messageByHash = new Map();
  /** @type {Message[]} */
  let messages = [];
  /** @type {number | null} */
  let firstRequestCharacters = null;
  chain.forEach((request, requestIndex) => {
    const requestMessages = messages.slice(0, num(request.keep) || 0);
    list(request.tail).forEach((hash, tailIndex) => {
      let message = messageByHash.get(hash) || null;
      if (!message) message = rebuildMessage(hash, tailIndex === 0, requestIndex > 0 ? chain[requestIndex - 1] : null, requestMessages);
      if (message) messageByHash.set(hash, message);
      requestMessages.push(message || { role: '?', missing: true, content: [] });
    });
    if (requestIndex === 0) firstRequestCharacters = requestMessages.reduce((sum, message) => sum + messageCharacters(message), 0);
    messages = requestMessages;
  });

  const lastRequest = chain[chain.length - 1], params = record(lastRequest.params);
  return {
    ts: str(lastRequest.timestamp) || null,
    requests: chain.length,
    model: str(params.model) || null,
    edits: list(record(params.context_management).edits).map(edit => str(record(edit).type) || '?'),
    firstChars: firstRequestCharacters,
    messages: messages.map(message => ({ role: message.role, recorded: !!message.recorded, missing: !!message.missing, blocks: sentBlocksOf(message) })),
  };
}

module.exports = { sentMessagesOf };
