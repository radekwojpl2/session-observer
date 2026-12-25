// Claude Code's whole context, in full, for the Context view (GET /api/context), read from its transcript: every
// prompt, reply, thinking block, tool call with its input and result, attachment and compaction, its subagents', and
// the shape of the requests it sent. The hook log keeps at most OBSERVER_MAX_FIELD chars per field and the model's text
// at 2000, so this view reads the transcript itself. Read on request (only while the view is open), cached per file.
'use strict';
/** @import { NoContext, Session, SessionContext, SubagentContext, Fields } from '../kit/agent-types' */
const fs = require('fs');
const path = require('path');
const { record, str } = require('../../building-blocks/json-guards');
const { readTranscriptRows } = require('../../building-blocks/transcript-rows');
const { systemPromptOf, firstRequestShape } = require('./system-prompt');
const { sentMessagesOf } = require('./sent-messages');
const { conversationItems, measuredSize, reportedContextWindow } = require('./conversation-items');
const { contextUsage } = require('../kit/sessions');
const { subagentDirOf } = require('./transcript-events');

const SUBAGENT_TRANSCRIPT = /^agent-(?<agentId>[\w-]+)\.jsonl$/;

/** @type {(file: string) => Fields[] | null} */
const rowsOf = file => readTranscriptRows(file)?.map(record) ?? null;

/** @type {(subagentDir: string, agentId: string) => Fields} */
function readSubagentMeta(subagentDir, agentId) {
  try {
    return record(JSON.parse(fs.readFileSync(path.join(subagentDir, `agent-${agentId}.meta.json`), 'utf8')));
  } catch {
    return {}; // optional
  }
}

// subagents: <transcript>/subagents/agent-<id>.jsonl, with agent-<id>.meta.json next to it. A subagent has its own
// system prompt (a custom agent's is the body of its .md file), tools and instructions.
/** @type {(mainTranscript: string) => Record<string, SubagentContext>} */
function subagentContexts(mainTranscript) {
  const subagentDir = subagentDirOf(mainTranscript);
  /** @type {string[]} */
  let files = [];
  try { files = fs.readdirSync(subagentDir).filter(name => SUBAGENT_TRANSCRIPT.test(name)); } catch { /* none */ }
  /** @type {Record<string, SubagentContext>} */
  const subagents = {};
  for (const file of files) {
    const agentId = SUBAGENT_TRANSCRIPT.exec(file)?.[1];
    if (!agentId) continue;
    const rows = rowsOf(path.join(subagentDir, file)) || [];
    const meta = readSubagentMeta(subagentDir, agentId);
    subagents[agentId] = {
      type: str(meta.agentType) || null, description: str(meta.description) || null, toolUseId: str(meta.toolUseId) || null,
      ...systemPromptOf(rows), items: conversationItems(rows),
    };
  }
  return subagents;
}

/** @type {(session: Session) => SessionContext | NoContext} */
function claudeSessionContext(session) {
  const mainTranscript = session.transcript_path;
  const rows = mainTranscript && rowsOf(mainTranscript);
  if (!mainTranscript || !rows) return { error: 'transcript not found', missing: true, transcript: mainTranscript || null };
  const subagents = subagentContexts(mainTranscript);
  const sentMessages = sentMessagesOf(rows);
  const observed = session.observedContext;
  return {
    session: session.id, transcript: mainTranscript, model: session.model, context: contextUsage(session),
    window: observed && observed.model === session.model ? observed.window : reportedContextWindow(rows),
    ...systemPromptOf(rows),
    items: conversationItems(rows),
    subagents,
    wire: sentMessages,
    measured: measuredSize(rows, firstRequestShape(rows), sentMessages),
  };
}

module.exports = { claudeSessionContext };
