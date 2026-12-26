'use strict';
// Session Observer dashboard — how a tool call's input and result are shown, shaped per tool.
const WRITE_PREVIEW_MAX = 20000;
const READ_PREVIEW_MAX = 1500;

/**
 * @param {unknown} before
 * @param {unknown} after
 */
function diffHtml(before, after) {
  /**
   * @param {unknown} text
   * @param {string} className
   * @param {string} marker
   */
  const linesOf = (text, className, marker) => String(text ?? '').split('\n').map(line => `<span class="${className}">${marker} ${escapeHtml(line)}</span>`).join('\n');
  return `<pre class="code diff">${linesOf(before, 'del', '-')}\n${linesOf(after, 'ins', '+')}</pre>`;
}

/** @param {ToolInput} input */
const shellCommandHtml = input =>
  (input.command ? `<pre class="code">${highlightShellCommand(input.command)}</pre>` : '') + (input.description ? `<div class="muted">${escapeHtml(input.description)}</div>` : '');

/** @param {string} text */
function parseJsonOrUndefined(text) {
  try { return JSON.parse(text); } catch { return undefined; }
}

// a patch's text, its added lines green and removed lines red (Codex's patch; omp's hashline patch adds only)
/** @param {string} text */
function patchHtml(text) {
  if (!text) return '';
  /** @param {string} line */
  const row = line => (/^\+(?!\+\+ )/.test(line) ? `<span class="ins">${escapeHtml(line)}</span>`
    : /^-(?!-- )/.test(line) ? `<span class="del">${escapeHtml(line)}</span>` : escapeHtml(line));
  return `<pre class="code diff">${/** @type {string} */ (clipText(text, CARD_TEXT_MAX, '\n…')).split('\n').map(row).join('\n')}</pre>`;
}

// a file's new content: JSON laid out, code coloured
/**
 * @param {ToolInput} input
 * @param {string | undefined} [file]
 */
function writtenContentHtml(input, file = input.file_path) {
  if (input.content == null) return '';
  const language = codeLanguageOfFile(file);
  const json = language === 'json' ? parseJsonOrUndefined(/** @type {string} */ (input.content)) : undefined;
  return `<pre class="code">${json !== undefined && json !== false ? jsonHtml(json) : highlightCode(String(input.content).slice(0, WRITE_PREVIEW_MAX), language)}</pre>`;
}

/** @param {ToolInput['questions']} questions */
const questionsHtml = questions => (questions || []).map(question =>
  `<div class="q2"><b>${escapeHtml(question.question)}</b>${(question.options || []).map(option =>
    `<div class="opt">• ${escapeHtml(option.label)}${option.description ? ` <span class="muted">— ${escapeHtml(option.description)}</span>` : ''}</div>`).join('')}</div>`).join('');

/** @param {ToolInput} input */
const subagentCallFieldsHtml = input => fieldTableHtml({ [TEXT.fields.description]: input.description, [TEXT.fields.type]: input.subagent_type, [TEXT.fields.model]: input.model }, NO_FIELDS_SKIPPED);

// a tool's input, shaped per tool
/**
 * @param {string | null | undefined} tool
 * @param {ToolInput | null | undefined} input
 */
function toolInputHtml(tool, input) {
  input = input || {};
  const fields = TEXT.fields;
  if (isPatchCall(tool, input)) return fieldTableHtml({ [fields.file]: patchedFiles(input).join('\n') }, NO_FIELDS_SKIPPED) + patchHtml(patchTextOf(input));
  // PowerShell's input shows as a plain field table, as before
  if (COMMAND_TOOLS.has(tool) && tool !== 'PowerShell') return shellCommandHtml(input);
  switch (tool) {
    case 'Agent': case 'Task': return subagentCallFieldsHtml(input) + cardSectionHtml(escapeHtml(TEXT.prompt), cardTextHtml(input.prompt));
    case 'AskUserQuestion': return questionsHtml(input.questions);
  }
  // by the input's shape, as each agent names its file tools its own way (pi's and omp's edit share a name, not a shape):
  // text replacements as diffs (Edit, MultiEdit, pi's and OpenCode's edit), a written file as its content
  const file = filesOfToolCall(tool, input)[0];
  const edits = textEditsOf(input);
  if (edits) {
    return fieldTableHtml({ [fields.file]: file, [fields.replaceAll]: input.replace_all || input.replaceAll || null }, NO_FIELDS_SKIPPED)
      + edits.map(edit => diffHtml(edit.before, edit.after)).join('');
  }
  if (tool === 'Write' || (EDIT_TOOLS.has(tool) && typeof input.content === 'string')) return fieldTableHtml({ [fields.file]: file }, NO_FIELDS_SKIPPED) + writtenContentHtml(input, file);
  return fieldTableHtml(input, NO_FIELDS_SKIPPED);
}

/** @param {ToolAnswer} response */
function readResultHtml(response) {
  const file = response.file || {}, fields = TEXT.fields;
  const firstLine = file.startLine ?? 1;
  const lines = file.numLines != null ? TEXT.linesOf(firstLine, firstLine + file.numLines - 1, file.totalLines ?? '?') : null;
  const content = file.content && String(file.content).slice(0, READ_PREVIEW_MAX) + (String(file.content).length > READ_PREVIEW_MAX ? '\n…' : '');
  return fieldTableHtml({ [fields.file]: file.filePath, [fields.lines]: lines, [fields.type]: response.type }, NO_FIELDS_SKIPPED) + cardCodeHtml(content);
}

/** @param {ToolAnswer} response */
function subagentResultHtml(response) {
  const fields = TEXT.fields;
  const text = Array.isArray(response.content) ? response.content.map(block => block.text || '').join('\n') : response.result;
  return fieldTableHtml({ [fields.status]: response.status, [fields.agent]: response.agentId, [fields.model]: response.resolvedModel, [fields.async]: response.isAsync }, NO_FIELDS_SKIPPED) + cardTextHtml(text);
}

// a tool's result (its PostToolUse / PostToolUseFailure), shaped per tool
/**
 * @param {string | null | undefined} tool
 * @param {DashboardEvent} resultEvent
 */
function toolOutputHtml(tool, resultEvent) {
  const data = resultEvent.data || {}, response = data.tool_response;
  const noOutput = `<div class="muted">${escapeHtml(TEXT.noOutput)}</div>`;
  if (resultEvent.event === 'PostToolUseFailure') {
    return outputBlockHtml(data.error, 'err') + (data.is_interrupt ? `<div class="muted">${escapeHtml(TEXT.interruptedByUser)}</div>` : '');
  }
  if (response == null) return noOutput;
  if (typeof response === 'string') return outputBlockHtml(response);
  switch (tool) {
    case 'Bash':
      return (response.stdout || response.stderr ? outputBlockHtml(response.stdout) + outputBlockHtml(response.stderr, 'err') : noOutput)
        + (response.interrupted ? `<div class="err">${escapeHtml(TEXT.interrupted)}</div>` : '');
    case 'Read': return readResultHtml(response);
    case 'Edit': case 'MultiEdit': case 'Write':
      return `<div>${escapeHtml(response.userModified ? TEXT.appliedChanged : TEXT.applied)} · <span class="muted">${escapeHtml(response.filePath || '')}</span></div>`;
    case 'Agent': case 'Task': return subagentResultHtml(response);
    case 'AskUserQuestion': return fieldTableHtml(response.answers, NO_FIELDS_SKIPPED) || `<div class="muted">${escapeHtml(TEXT.noAnswers)}</div>`;
    default: return fieldTableHtml(response, new Set(['originalFile', 'structuredPatch']));
  }
}
