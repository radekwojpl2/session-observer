'use strict';
// Session Observer dashboard — Markdown as the agents write it, made readable: headings, bullet and numbered lists,
// fenced code, tables, quotes, `code`, **bold**, *italic*, and [links](…) shown as their text (the page opens
// nothing). Everything is escaped first; only these tags are added. Its names start with markdown or MD_: every dashboard
// script shares one global scope.

/** @type {(text: string) => string} */
function inlineMarkdownHtml(text) {
  return escapeHtml(text)
    .replace(/`([^`\n]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>')
    .replace(/(^|[^*\w])\*([^*\s][^*\n]*?)\*(?![*\w])/g, '$1<i>$2</i>')
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, '<u title="$2">$1</u>');
}

const MD_DEPTH_MAX = 8; // lists in lists, and quotes in quotes
const MD_FENCE = /^\s*(```|~~~)/;
const MD_HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const MD_LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const MD_QUOTE = /^\s*>\s?(.*)$/;
const MD_TABLE_ROW = /^\s*\|.*\|\s*$/;
const MD_TABLE_RULE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/; // |---|:-:|
const MD_RULE = /^\s*([-*_])(\s*\1){2,}\s*$/;
/** @type {(line: string) => boolean} */
const startsMarkdownBlock = line => MD_FENCE.test(line) || MD_HEADING.test(line) || MD_LIST_ITEM.test(line) || MD_QUOTE.test(line) || MD_TABLE_ROW.test(line) || MD_RULE.test(line);

/** @type {(line: string) => string[]} */
const markdownTableCells = line => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());

/** @type {(rows: string[][]) => string} */
function markdownTableHtml(rows) {
  const [head, ...body] = rows;
  /** @type {(cells: string[], tag: string) => string} */
  const row = (cells, tag) => `<tr>${cells.map(cell => `<${tag}>${inlineMarkdownHtml(cell)}</${tag}>`).join('')}</tr>`;
  return `<table><thead>${row(head, 'th')}</thead><tbody>${body.map(cells => row(cells, 'td')).join('')}</tbody></table>`;
}

// a list: its items, also after an empty line, and the lines that carry an item on. An item 2 spaces or more deeper
// starts a list inside the item above it. Numbers show as the agent wrote them, as a reply can point at one ("option 2");
// a number that does not go up (1. 1. 1.) counts on from the one before.
/** @type {(lines: string[], start: number) => { html: string, next: number }} */
function markdownListHtml(lines, start) {
  /** @type {{ indent: number, number: number | null, text: string }[]} */
  const items = [];
  let index = start;
  while (index < lines.length) {
    const item = lines[index].match(MD_LIST_ITEM);
    if (item) {
      items.push({ indent: item[1].replace(/\t/g, '  ').length, number: /\d/.test(item[2]) ? parseInt(item[2], 10) : null, text: item[3] });
    } else if (!lines[index].trim()) {
      let after = index;
      while (after < lines.length && !lines[after].trim()) after++;
      if (after === lines.length || !MD_LIST_ITEM.test(lines[after])) break;
      index = after;
      continue;
    } else if (/^\s{2,}\S/.test(lines[index]) && lines[index - 1].trim()) {
      items[items.length - 1].text += ' ' + lines[index].trim(); // a wrapped item
    } else break;
    index++;
  }
  /** @type {{ indent: number, tag: string, last: number }[]} */
  const open = []; // the lists open now, the innermost last
  let html = '';
  const closeList = () => { html += `</li></${open.pop()?.tag}>`; };
  for (const { indent, number, text } of items) {
    const tag = number === null ? 'ul' : 'ol';
    while (open.length > 1 && indent < open[open.length - 1].indent) closeList();
    let list = open[open.length - 1];
    const starts = !list || (indent >= list.indent + 2 && open.length < MD_DEPTH_MAX);
    if (!starts && list.tag !== tag) closeList();
    else if (!starts) html += '</li>';
    if (starts || list.tag !== tag) {
      list = { indent, tag, last: number === null ? 0 : number - 1 };
      open.push(list);
      html += number === null || number === 1 ? `<${tag}>` : `<ol start="${number}">`;
    }
    const shown = number !== null && number > list.last ? number : list.last + 1;
    html += (number === null || shown === list.last + 1 ? '<li>' : `<li value="${shown}">`) + inlineMarkdownHtml(text);
    list.last = shown;
  }
  while (open.length) closeList();
  return { html, next: index };
}

/** @type {(source: unknown) => string} */
const markdownHtml = source => markdownBlocksHtml(String(source ?? '').replace(/\r\n?/g, '\n').split('\n'), 0);

// the blocks of a text, or of a quote in it. Quotes nest to MD_DEPTH_MAX: a line of thousands of > must not end the page
/** @type {(lines: string[], depth: number) => string} */
function markdownBlocksHtml(lines, depth) {
  const html = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (!line.trim()) { index++; continue; }
    if (MD_FENCE.test(line)) {
      const code = [];
      for (index++; index < lines.length && !MD_FENCE.test(lines[index]); index++) code.push(lines[index]);
      index++; // the closing fence
      html.push(`<pre>${escapeHtml(code.join('\n'))}</pre>`);
    } else if (MD_HEADING.test(line)) {
      const [, hashes, text] = /** @type {RegExpMatchArray} */ (line.match(MD_HEADING));
      html.push(`<div class="md-h md-h${Math.min(hashes.length, 3)}">${inlineMarkdownHtml(text)}</div>`);
      index++;
    } else if (MD_TABLE_ROW.test(line)) {
      const rows = [];
      for (; index < lines.length && MD_TABLE_ROW.test(lines[index]); index++) if (!MD_TABLE_RULE.test(lines[index])) rows.push(markdownTableCells(lines[index]));
      html.push(markdownTableHtml(rows));
    } else if (MD_LIST_ITEM.test(line)) {
      const list = markdownListHtml(lines, index);
      html.push(list.html);
      index = list.next;
    } else if (MD_QUOTE.test(line)) {
      const quoted = [];
      for (; index < lines.length && MD_QUOTE.test(lines[index]); index++) quoted.push(/** @type {RegExpMatchArray} */ (lines[index].match(MD_QUOTE))[1]);
      const inner = depth + 1 < MD_DEPTH_MAX ? quoted : quoted.map(text => text.replace(/^[\s>]+/, ''));
      html.push(`<blockquote>${markdownBlocksHtml(inner, depth + 1)}</blockquote>`);
    } else if (MD_RULE.test(line)) {
      html.push('<hr>');
      index++;
    } else {
      const paragraph = [];
      for (; index < lines.length && lines[index].trim() && (!paragraph.length || !startsMarkdownBlock(lines[index])); index++) paragraph.push(lines[index]);
      html.push(`<p>${paragraph.map(inlineMarkdownHtml).join('<br>')}</p>`);
    }
  }
  return html.join('');
}
