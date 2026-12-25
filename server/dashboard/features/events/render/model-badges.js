'use strict';
// Session Observer dashboard — what a model runs as, as badges: the model (its chip icon and name), and the thinking
// level (five rising bars filled up to the level, low → max, and its name, in the model's colour; as HTML or SVG).
// Several levels in a row (a session that switched) are joined by →.

// the model as an HTML badge ('' for none)
/** @param {string | null | undefined} model */
const modelBadgeHtml = model => (model
  ? `<span class="modb" title="${escapeHtml(`${TEXT.compare.setupRows.model}: ${model}`)}">${iconSvg('model')}${escapeHtml(model)}</span>` : '');

const EFFORT_BAR_HEIGHTS = [3, 5, 7, 9, 11]; // px, in a 14 × 11 box: one bar per rank
/** @param {string} level */
const effortBadgeTitle = level => `${TEXT.thinkingLevel}: ${level}`;

// the bars, drawn from (x, bottom). (Lit ones are "lit", not "on": the Route's hover clears "on" in its svg.)
/**
 * @param {number} rank
 * @param {number} [x]
 * @param {number} [bottom]
 */
const effortBarsSvg = (rank, x = 0, bottom = 11) => EFFORT_BAR_HEIGHTS
  .map((height, index) => `<rect x="${x + index * 3}" y="${bottom - height}" width="2" height="${height}" rx=".6"${index < rank ? ' class="lit"' : ''}/>`).join('');

// one level as an HTML badge ('' for none; null: back to the model's default, which has no name and no bars)
/** @param {string | null | undefined} level */
function effortBadgeHtml(level) {
  if (level !== null && !level) return '';
  const rank = level === null ? 0 : effortRank(level), name = effortLevelName(level);
  return `<span class="effb lv-${rank}" title="${escapeHtml(effortBadgeTitle(name))}"><svg viewBox="0 0 14 11" aria-hidden="true">${effortBarsSvg(rank)}</svg>${escapeHtml(name)}</span>`;
}

// levels in the order they were used, as badges joined by → ('' for none)
/** @param {(string | null)[]} levels */
const effortBadgesHtml = levels => (levels.length
  ? `<span class="effs">${levels.map(effortBadgeHtml).join('<span class="to">→</span>')}</span>` : '');

// the badge in SVG, right-aligned at rightX on a turn divider (baseline y), sized like the context badge.
// Returns { svg, width } so what sits to its left can make room.
const EFFORT_SVG = { padding: 8, barsWidth: 14, gap: 5 };
/**
 * @param {string | null | undefined} level
 * @param {number} rightX
 * @param {number} y
 */
function effortBadgeSvg(level, rightX, y) {
  if (!level) return { svg: '', width: 0 };
  const rank = effortRank(level);
  const width = EFFORT_SVG.padding * 2 + EFFORT_SVG.barsWidth + EFFORT_SVG.gap + level.length * BADGE.charWidth, left = rightX - width;
  const barsX = left + EFFORT_SVG.padding, textX = barsX + EFFORT_SVG.barsWidth + EFFORT_SVG.gap;
  const svg = `<g class="effsv lv-${rank}"><title>${escapeHtml(effortBadgeTitle(level))}</title>`
    + `<rect class="ebg" x="${left}" y="${y - BADGE.top}" width="${width}" height="${BADGE.height}" rx="${BADGE.height / 2}"/>`
    + effortBarsSvg(rank, barsX, y) + `<text x="${textX}" y="${y}">${escapeHtml(level)}</text></g>`;
  return { svg, width };
}
