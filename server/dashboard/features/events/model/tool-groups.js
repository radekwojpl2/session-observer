'use strict';
// Session Observer dashboard — the event model's vocabulary: tool groups, event categories, and tool families.
// The tool groups ("stations" of the map): what an event works with. Each has an icon and a colour (--s-<id> in CSS).
const TOOL_GROUPS = /** @type {(keyof PageText['groups'])[]} */ (['you', 'model', 'files', 'shell', 'git', 'mcp', 'network', 'browser', 'agents', 'skills', 'context', 'other'])
  .map(id => ({ id, label: TEXT.groups[id] }));
/** @type {Record<string, ToolGroup>} */
const TOOL_GROUP_BY_ID = Object.fromEntries(TOOL_GROUPS.map(group => [group.id, group]));
// event categories (set by the server), with their labels in the chosen language
const CATEGORY_LABELS = Object.fromEntries(/** @type {(keyof PageText['categories'])[]} */ (['model', 'prompt', 'tool', 'skill', 'question', 'subagent', 'task', 'mcp', 'permission',
  'error', 'notification', 'compact', 'context', 'lifecycle', 'env']).map(category => [category, TEXT.categories[category]]));
// the tool group whose colour a category's chip uses ('err' is the error colour)
/** @type {Record<string, string>} */
const CATEGORY_COLOR = {
  model: 'model', prompt: 'you', tool: 'files', skill: 'skills', question: 'you', subagent: 'agents', task: 'other', mcp: 'mcp',
  permission: 'git', error: 'err', notification: 'agents', compact: 'context', context: 'context', lifecycle: 'other', env: 'other',
};
// hidden from the Details list: MessageDisplay repeats the model's text, PostToolBatch repeats the tool rows
const HIDDEN_IN_EVENT_LIST = new Set(['MessageDisplay', 'PostToolBatch']);
// Which tools work on files, run commands or start subagents comes from each agent's tool map (FILE_TOOLS, SHELL_TOOLS,
// SUBAGENT_CALL_TOOLS, PATCH_TOOLS and PATH_FIELDS in features/agents/model/agents.js).
/** @param {string | null | undefined} tool */
const isPatchTool = tool => PATCH_TOOLS.has(tool);

// (a patch's text and files: building-blocks/patch-files.js)
// a call that edits files with a patch: a patch tool's, or a hashline patch whatever its tool is named
/**
 * @param {string | null | undefined} tool
 * @param {ToolInput | null | undefined} input
 */
const isPatchCall = (tool, input) => isPatchTool(tool) || isHashlinePatch(input);
// the files a file tool call works on: the ones its patch names, or the first path field its input fills
/** @type {(tool: string | null | undefined, input: ToolInput | null | undefined) => string[]} */
const filesOfToolCall = (tool, input) => (isPatchCall(tool, input) ? patchedFiles(input)
  : /** @type {string[]} */ ([PATH_FIELDS.map(field => input?.[field]).find(Boolean)].flat().filter(Boolean))); // (omp's ast_edit names a list)
// the text replacements a call makes, as [{ before, after }], or null: Claude Code's Edit (old_string / new_string) and
// MultiEdit (edits), pi's edit (edits of oldText / newText), OpenCode's edit (oldString / newString)
/** @type {(input: ToolInput | null | undefined) => TextEdit[] | null} */
function textEditsOf(input) {
  if (!input || typeof input !== 'object') return null;
  /** @param {TextEditInput | null} edit */
  const one = edit => (edit && typeof edit === 'object'
    ? { before: edit.old_string ?? edit.oldText ?? edit.oldString, after: edit.new_string ?? edit.newText ?? edit.newString } : null);
  const edits = /** @type {TextEdit[]} */ ((Array.isArray(input.edits) ? input.edits.map(one) : [one(input)]).filter(edit => edit && (edit.before != null || edit.after != null)));
  return edits.length ? edits : null;
}

// an event's time in ms, parsed once
/** @param {DashboardEvent} event */
const eventTime = event => event._t ?? (event._t = Date.parse(event.ts));
/** @param {string | null | undefined} toolName */
const isSubagentCall = toolName => SUBAGENT_CALL_TOOLS.has(toolName);
