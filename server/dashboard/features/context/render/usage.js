'use strict';
// Session Observer dashboard — Context view, usage: Claude Code's /context, rebuilt from the transcript. A grid of 200
// cells (each 0.5% of the window) and a legend of what fills it; each legend row opens its card below, where the
// content and the breakdown are. The total is measured (the latest model step); the parts are estimates from the text
// sizes, and Messages is what's left of the total.
const USAGE_CELLS = 200;
const AUTOCOMPACT_BUFFER_TOKENS = 33000; // what Claude Code holds back for auto-compaction
// the card each usage category opens ('@msgs': the first turn of the conversation)
const USAGE_CATEGORY_CARD = { sys: 'sys', tools: 'tools', mcpt: 'tools', mcpi: 'mcp', mem: 'ins', skills: 'skills', agents: 'agents', defer: 'deferred', msgs: '@msgs' };

// 12345 → "12.3k", 1000000 → "1m"
/** @param {number} count */
function formatTokenCount(count) {
  if (count >= 1e6) return localizeDecimal(+(count / 1e6).toFixed(1)) + 'm';
  if (count >= 1e3) return localizeDecimal(+(count / 1e3).toFixed(1)) + 'k';
  return String(Math.round(count));
}
/**
 * @param {number} count
 * @param {number} window
 */
const formatPercentOfWindow = (count, window) => localizeDecimal((count / window * 100).toFixed(1)) + '%';

// [category, label, tokens] for every category with something in it; Messages last, as the rest of the total
/**
 * @param {SessionContext} data
 * @param {number} usedTokens
 * @param {number} [cpt] the session's characters per token: Compare gives each of its sessions' own
 */
function usageCategories(data, usedTokens, cpt = charsPerToken()) {
  /** @param {number} chars */
  const tokensOf = chars => Math.round(chars / cpt);
  /** @param {{ name: string }} tool */
  const isMcpTool = tool => /^mcp__/.test(tool.name);
  const hasSystemPrompt = data.system != null, tools = data.tools || [], labels = TEXT.usageCategories;
  const categories = /** @type {UsageCategory[]} */ (/** @type {(UsageCategory | false)[]} */ ([
    hasSystemPrompt && ['sys', labels.sys, tokensOf(/** @type {string} */ (data.system).length)],
    hasSystemPrompt && ['tools', labels.tools, data.toolTokens ?? tokensOf(sumLengths(tools.filter(tool => !isMcpTool(tool)), toolDefinitionLength))],
    hasSystemPrompt && data.toolTokens === undefined && ['mcpt', labels.mcpt, tokensOf(sumLengths(tools.filter(isMcpTool), toolDefinitionLength))],
    ['mcpi', labels.mcpi, tokensOf(sumLengths(data.mcp || [], server => textLength(server.description)))],
    ['mem', labels.mem, tokensOf(sumLengths(data.instructions || [], file => textLength(file.content)))],
    ['skills', labels.skills, tokensOf(listingLength(data.skills))],
    ['agents', labels.agents, tokensOf(listingLength(data.agents))],
    ['defer', labels.defer, tokensOf(deferredNamesLength(data.deferred))],
  ]).filter(category => category && category[2] > 0));
  const rest = Math.max(0, usedTokens - categories.reduce((sum, category) => sum + category[2], 0));
  categories.push(['msgs', hasSystemPrompt ? labels.msgs : labels.msgsAll, rest]);
  return categories;
}

/** @param {string} kind */
const usageCell = kind => `<i class="c ${kind}"></i>`;
/** @type {string | null} */
let contextUsagePick = null; // the category whose row was clicked last: its row stays tinted (context/controls.js)

// each category gets its share of the cells, at least one; a category's last cell is half-filled when the share isn't
// whole; then free space, then the autocompact buffer
/**
 * @param {UsageCategory[]} categories
 * @param {number} window
 * @param {number} bufferTokens
 */
function usageGridCells(categories, window, bufferTokens) {
  const cells = [];
  for (const [category, , tokens] of categories) {
    const share = tokens / window * USAGE_CELLS, fullCells = Math.floor(share), hasHalfCell = share - fullCells > 0.05 || !fullCells;
    for (let index = 0; index < fullCells; index++) cells.push(usageCell(`full cu-${category}`));
    if (hasHalfCell) cells.push(usageCell(`half cu-${category}`));
  }
  const bufferCells = Math.round(bufferTokens / window * USAGE_CELLS), freeCells = Math.max(0, USAGE_CELLS - cells.length - bufferCells);
  for (let index = 0; index < freeCells; index++) cells.push(usageCell('free cu-free'));
  for (let index = 0; index < bufferCells && cells.length < USAGE_CELLS; index++) cells.push(usageCell('buf cu-buf'));
  return cells;
}

// a row per category: its colour, name, tokens and share of the window; a category with a card opens it below
/**
 * @param {UsageCategory[]} categories
 * @param {number} window
 * @param {number} freeTokens
 * @param {number} bufferTokens
 */
function usageLegendHtml(categories, window, freeTokens, bufferTokens) {
  /**
   * @param {string} kind
   * @param {string} label
   * @param {number} tokens
   */
  const inner = (kind, label, tokens) => `${usageCell(`full ${kind}`)}<span class="cu-name">${escapeHtml(label)}</span><b>${formatTokenCount(tokens)}</b><span class="cu-pct">${formatPercentOfWindow(tokens, window)}</span>`;
  return categories.map(([category, label, tokens]) =>
    `<button type="button" class="cu-go cu-row${category === contextUsagePick ? ' on' : ''}" data-cxgo="${USAGE_CATEGORY_CARD[category]}" data-cxcat="${category}" title="${escapeHtml(TEXT.showBelow)}">${inner(`cu-${category}`, label, tokens)}</button>`).join('')
    + `<div class="cu-row">${inner('cu-free', TEXT.freeSpace, freeTokens)}</div>`
    + (bufferTokens ? `<div class="cu-row">${inner('cu-buf', TEXT.autocompact, bufferTokens)}</div>` : '');
}

// The window, cell by cell (each 0.5% of it), and the categories beside it, as a tile. (The model, its thinking level
// and the total are in the view's header.)
/**
 * @param {SessionContext} data
 * @param {string} idPrefix
 * @param {(string | null)[]} [efforts]
 */
function contextUsageHtml(data, idPrefix, efforts = []) {
  const lastStep = data.items.filter(item => item.kind === 'step').at(-1);
  if (!lastStep) return '';
  const window = contextSizeInfo(lastStep.ctx, null).window, usedTokens = lastStep.ctx;
  const categories = usageCategories(data, usedTokens);
  // Claude Code's buffer; Codex reports a window it already keeps its own headroom out of
  const buffer = agentKeepsAutocompactBuffer(data.agent) ? AUTOCOMPACT_BUFFER_TOKENS : 0;
  const bufferTokens = Math.min(buffer, Math.max(0, window - usedTokens));
  const freeTokens = Math.max(0, window - usedTokens - bufferTokens);
  const usedPercent = Math.round(usedTokens / window * 100);
  const cellNote = TEXT.ctxCellNote(formatTokenCount(window / USAGE_CELLS), lastStep.ts ? formatTime(lastStep.ts) : '');
  const label = `${TEXT.ctxUsage}: ${formatTokenCount(usedTokens)}/${formatTokenCount(window)} ${TEXT.tokens} (${usedPercent}%)`;
  const note = contextNoteHtml(TEXT.cuNote(data.measured?.cpt ? localizeDecimal(data.measured.cpt.toFixed(1)) : null, data.system != null));
  return `<section class="vtile cxtile cu-tile"><div class="cxtile-h"><b>${escapeHtml(TEXT.ctxCellsTitle)}</b><span class="muted">${escapeHtml(cellNote)}</span></div>
    <div class="cu-top"><div class="cu-grid" role="img" aria-label="${escapeHtml(label)}" title="${escapeHtml(TEXT.cellsTitle)}">${usageGridCells(categories, window, bufferTokens).join('')}</div>
    <div class="cu-legend">${usageLegendHtml(categories, window, freeTokens, bufferTokens)}</div></div>${note}</section>`;
}
