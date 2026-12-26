// Attachments: what Claude Code adds to the conversation besides your prompts and the model's replies.
//
// They are of three kinds. Most reach the model as text (a system-reminder or a system message): 'sent'.
// Some are lists the view pins on top (instructions, skills, subagent types, deferred tools, MCP instructions): 'pinned'.
// And some are records Claude Code keeps for itself and never sends: 'meta' (bookkeeping).
'use strict';
/** @import { AttachmentItem, Fields } from '../kit/agent-types' */
const { record, str } = require('../../building-blocks/json-guards');
const { clipText } = require('../../building-blocks/transcript-rows');

/** @type {Set<unknown>} */
const BOOKKEEPING_TYPES = new Set(['prompt_snapshot', 'credential_org', 'deferred_tools_record', 'command_permissions', 'thinking_drop']);
/** @type {Set<unknown>} */
const PINNED_TYPES = new Set(['instructions', 'skill_listing', 'agent_listing_delta', 'deferred_tools_delta', 'mcp_instructions_delta']);

/** @type {(type: unknown) => AttachmentItem['role']} */
function attachmentRole(type) {
  if (BOOKKEEPING_TYPES.has(type)) return 'meta';
  if (PINNED_TYPES.has(type)) return 'pinned';
  return 'sent';
}

// CLAUDE.md, AGENTS.md (pulled in by an @import), rules and auto-memory reach the model as an 'instructions'
// attachment: a list of { path, type: User | Project | Local | AutoMem | …, content }
/** @type {(files: unknown[]) => string} */
const instructionsText = files => files.map(record).map(file => `Contents of ${file.path} (${file.type}):\n\n${file.content || ''}`).join('\n\n');

/** @type {(value: unknown) => string} */
const asText = value => (typeof value === 'string' ? value : JSON.stringify(value));
/** @type {(attachment: Fields) => Fields} */
const withoutType = attachment => Object.fromEntries(Object.entries(attachment).filter(([key]) => key !== 'type'));

// Some attachments are stored as data and turned into text when sent; this is a readable form of that data, not the
// exact wording (the "As sent" view has the exact text when the transcript records the request).
/** @type {Record<string, (attachment: Fields) => string>} */
const TEXT_OF_ATTACHMENT = {
  environment: attachment => Object.entries(record(attachment.snapshot)).map(([key, value]) => `${key}: ${asText(value)}`).join('\n'),
  session_context: attachment => Object.entries(record(attachment.context)).map(([key, value]) => `# ${key}\n${asText(value)}`).join('\n\n'),
  date: attachment => `Today's date is ${attachment.date}.`,
  remote_session_change: attachment => [
    attachment.commit && `End git commit messages with:\n${attachment.commit}`,
    attachment.pr && `End pull request descriptions with:\n${attachment.pr}`,
  ].filter(Boolean).join('\n\n'),
  auto_mode: attachment => `Auto mode is active. Settings: ${JSON.stringify(withoutType(attachment))}`,
  hook_non_blocking_error: attachment => `${attachment.hookName || 'hook'} error: ${attachment.stderr || attachment.stdout || ''}`,
  file: attachment => `Contents of ${attachment.filename || attachment.displayPath}:\n\n${asText(record(record(attachment.content).file).content ?? attachment.content ?? '')}`,
  edited_text_file: attachment => `${attachment.filename} changed on disk since it was last read${attachment.snippet ? `:\n\n${attachment.snippet}` : ''}`,
  compact_file_reference: attachment => `${attachment.displayPath || attachment.filename} was read before the compaction`,
  task_status: attachment => `Background task ${attachment.taskId}${attachment.description ? ` (${attachment.description})` : ''}: ${attachment.status}`,
};

/** @type {(type: unknown) => ((attachment: Fields) => string) | null} */
const rendererOf = type => (typeof type === 'string' && Object.hasOwn(TEXT_OF_ATTACHMENT, type) ? TEXT_OF_ATTACHMENT[type] : null);

/** @type {(attachment: Fields) => unknown} */
function attachmentText(attachment) {
  if (attachment.type === 'instructions' && Array.isArray(attachment.files)) return instructionsText(attachment.files);
  const render = rendererOf(attachment.type);
  if (render) return render(attachment);
  if (attachment.type === 'hook_success' && attachment.hookName && typeof attachment.content === 'string') {
    return `${attachment.hookName} hook success: ${attachment.content}`;
  }
  return attachment.content ?? attachment.prompt ?? attachment.text;
}

/** @type {(attachment: Fields, ts: string | null) => AttachmentItem} */
function attachmentItem(attachment, ts) {
  const text = attachmentText(attachment);
  return {
    kind: 'attachment', ts, type: str(attachment.type) || null,
    role: attachmentRole(attachment.type),
    rendered: !!rendererOf(attachment.type),
    label: [attachment.type, attachment.hookName].filter(Boolean).join(' · '),
    text: clipText(typeof text === 'string' ? text : JSON.stringify(attachment, null, 2)),
  };
}

module.exports = { attachmentRole, attachmentItem };
