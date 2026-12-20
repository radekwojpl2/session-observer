'use strict';
// Session Observer dashboard — the event model's vocabulary: tool groups, event categories, and tool families.
// The tool groups ("stations" of the map): what an event works with. Each has an icon and a colour (--s-<id> in CSS).
const TOOL_GROUPS = ['you', 'model', 'files', 'shell', 'git', 'mcp', 'network', 'browser', 'agents', 'skills', 'context', 'other']
  .map(id => ({ id, label: TEXT.groups[id] }));
const TOOL_GROUP_BY_ID = Object.fromEntries(TOOL_GROUPS.map(group => [group.id, group]));
// event categories (set by the server), with their labels in the chosen language
const CATEGORY_LABELS = Object.fromEntries(['model', 'prompt', 'tool', 'skill', 'question', 'subagent', 'task', 'mcp', 'permission',
  'error', 'notification', 'compact', 'context', 'lifecycle', 'env'].map(category => [category, TEXT.categories[category]]));
// the tool group whose colour a category's chip uses ('err' is the error colour)
const CATEGORY_COLOR = {
  model: 'model', prompt: 'you', tool: 'files', skill: 'skills', question: 'you', subagent: 'agents', task: 'other', mcp: 'mcp',
  permission: 'git', error: 'err', notification: 'agents', compact: 'context', context: 'context', lifecycle: 'other', env: 'other',
};
// hidden from the Details list: MessageDisplay repeats the model's text, PostToolBatch repeats the tool rows
const HIDDEN_IN_EVENT_LIST = new Set(['MessageDisplay', 'PostToolBatch']);
// Which tools work on files, run commands or start subagents comes from each agent's tool map (FILE_TOOLS, SHELL_TOOLS,
// SUBAGENT_CALL_TOOLS, PATCH_TOOLS and PATH_FIELDS in features/agents/model/agents.js).
const isPatchTool = tool => PATCH_TOOLS.has(tool);

// a patch call's patch text (Codex's and OpenCode's apply_patch, omp's hashline edit), and the files it adds, changes, deletes or moves to
const patchTextOf = input => {
  const patch = input?.command ?? input?.patchText ?? input?.patch ?? input?.input ?? '';
  return Array.isArray(patch) ? patch.join('\n') : String(patch);
};
// Codex names each file it patches on a line of its own ("*** Update File: a.ts"); omp's hashline patches put each
// file's ops under "[a.ts#B686]", and "MV b.ts" moves it
const PATCH_FILE_LINE = /^(?:\*\*\* (?:(?:Add|Update|Delete) File|Move to): (.+)|\[(.+)#[0-9A-Za-z]{2,8}\]|MV (.+))\r?$/gm;
const patchedFiles = input => [...new Set([...patchTextOf(input).matchAll(PATCH_FILE_LINE)].map(match => (match[1] ?? match[2] ?? match[3]).trim()))];
// omp's edit takes a hashline patch in input.input; pi's edit, of the same name, takes a path and its edits
const HASHLINE_HEADER = /^\[.+#[0-9A-Za-z]{2,8}\]\r?$/m;
const isHashlinePatch = input => typeof input?.input === 'string' && HASHLINE_HEADER.test(input.input);
// a call that edits files with a patch: a patch tool's, or a hashline patch whatever its tool is named
const isPatchCall = (tool, input) => isPatchTool(tool) || isHashlinePatch(input);
// the files a file tool call works on: the ones its patch names, or the first path field its input fills
const filesOfToolCall = (tool, input) => (isPatchCall(tool, input) ? patchedFiles(input)
  : [PATH_FIELDS.map(field => input?.[field]).find(Boolean)].flat().filter(Boolean)); // (omp's ast_edit names a list)
// the text replacements a call makes, as [{ before, after }], or null: Claude Code's Edit (old_string / new_string) and
// MultiEdit (edits), pi's edit (edits of oldText / newText), OpenCode's edit (oldString / newString)
function textEditsOf(input) {
  if (!input || typeof input !== 'object') return null;
  const one = edit => (edit && typeof edit === 'object'
    ? { before: edit.old_string ?? edit.oldText ?? edit.oldString, after: edit.new_string ?? edit.newText ?? edit.newString } : null);
  const edits = (Array.isArray(input.edits) ? input.edits.map(one) : [one(input)]).filter(edit => edit && (edit.before != null || edit.after != null));
  return edits.length ? edits : null;
}

// an event's time in ms, parsed once
const eventTime = event => event._t ?? (event._t = Date.parse(event.ts));
const isSubagentCall = toolName => SUBAGENT_CALL_TOOLS.has(toolName);
