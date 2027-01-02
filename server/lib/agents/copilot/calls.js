// A tool call of Copilot CLI, with the names the features know: a skill is `Skill`, a tool of an MCP server is
// `mcp__<server>__<tool>`, and a subagent call says its type in `subagent_type`. Copilot names them `skill`,
// `<server>-<tool>` and `agent_type`. The event keeps Copilot's own in `native`.
'use strict';
/** @import { Fields } from '../kit/agent-types' */
const { isRecord, str } = require('../../building-blocks/json-guards');

// a call's arguments: an object, or its JSON as text. Any other text is a patch: in `input`, where patches are read
/** @type {(args: unknown) => unknown} */
function parsedArguments(args) {
  if (typeof args !== 'string') return args ?? {};
  try { return JSON.parse(args); } catch { return { input: args }; }
}

// `row`: what the session file says of the call, which names its MCP server and that server's tool
/** @type {(name: unknown, row?: Fields | null) => string} */
function toolNameOf(name, row) {
  const server = str(row?.mcpServerName), tool = str(row?.mcpToolName);
  if (server && tool) return `mcp__${server}__${tool}`;
  return name === 'skill' ? 'Skill' : str(name) || '?';
}

/** @type {(name: unknown, args: unknown) => unknown} */
function toolInputOf(name, args) {
  const input = parsedArguments(args);
  if (name !== 'task' || !isRecord(input)) return input;
  return { ...input, subagent_type: input.agent_type ?? null, run_in_background: input.mode === 'background' };
}

module.exports = { toolNameOf, toolInputOf };
