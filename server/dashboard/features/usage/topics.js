'use strict';
// Session Observer dashboard — Usage → Topic (the session's tags, features/tags): "What you work on", a radar with one
// spoke per built-in tag that is not hidden (always the same spokes, so two periods, projects or people compare), the
// share of prompts in this period (solid) against the period before (dashed); and "By topic", each tag's prompts, its
// share and its change against the period before. A click on a row filters the session list by that tag.
const RADAR = { width: 460, height: 380, radius: 130, labelGap: 18, rings: 4 };

// a round top for the radar's scale: 10 %, 20 %, 40 %, 60 %, 80 % or 100 %
/** @param {number} highest */
const radarScale = highest => [0.1, 0.2, 0.4, 0.6, 0.8, 1].find(step => step >= highest) || 1;
/** @param {number} share */
const percent = share => `${Math.round(share * 100)}%`;

/** @param {TopicSummary} topics */
function radarSvg(topics) {
  const { width, height, radius, labelGap, rings } = RADAR;
  const spokes = topics.spokes, count = spokes.length;
  const centreX = width / 2, centreY = height / 2;
  // scaled for this period: the period before can be all one tag (few of its sessions loaded), and its line stops at the edge
  const scale = radarScale(Math.max(0, ...spokes.map(spoke => spoke.share)));
  /** @param {number} index */
  const angleOf = index => -Math.PI / 2 + index * 2 * Math.PI / count;
  /**
   * @param {number} index
   * @param {number} share
   */
  const pointAt = (index, share) => { const reach = radius * Math.min(share, scale) / scale; return [centreX + Math.cos(angleOf(index)) * reach, centreY + Math.sin(angleOf(index)) * reach]; };
  /** @param {number} value */
  const f = value => value.toFixed(1);
  let svg = '';
  for (let ring = 1; ring <= rings; ring++) {
    const points = spokes.map((_, index) => pointAt(index, scale * ring / rings).map(f).join(',')).join(' ');
    svg += `<polygon class="rring" points="${points}"/>`;
  }
  spokes.forEach((spoke, index) => {
    const [x, y] = pointAt(index, scale);
    svg += `<line class="rspoke" x1="${centreX}" y1="${centreY}" x2="${f(x)}" y2="${f(y)}"/>`;
  });
  // the scale, up the first spoke: the middle ring and the outer one
  [rings / 2, rings].forEach(ring => {
    svg += `<text class="ax rscale" x="${centreX + 4}" y="${f(centreY - radius * ring / rings + 11)}">${percent(scale * ring / rings)}</text>`;
  });
  /** @param {'share' | 'before'} key */
  const shape = key => spokes.map((spoke, index) => pointAt(index, spoke[key]).map(f).join(',')).join(' ');
  svg += `<polygon class="rbefore" points="${shape('before')}"/>`;
  svg += `<polygon class="rnow" points="${shape('share')}"/>`;
  spokes.forEach((spoke, index) => {
    const [x, y] = pointAt(index, spoke.share);
    svg += `<circle class="rdot" cx="${f(x)}" cy="${f(y)}" r="3"/>`;
    const angle = angleOf(index), cos = Math.cos(angle);
    const labelX = centreX + cos * (radius + labelGap), labelY = centreY + Math.sin(angle) * (radius + labelGap) + 4;
    const anchor = Math.abs(cos) < 0.2 ? 'middle' : cos > 0 ? 'start' : 'end';
    svg += `<text class="rlabel" x="${f(labelX)}" y="${f(labelY)}" text-anchor="${anchor}"><tspan class="rkey" ${tagStyle(spoke.id)}>●</tspan> ${escapeHtml(tagLabel(spoke.id))} <tspan class="rpct">${percent(spoke.share)}</tspan></text>`;
  });
  const label = `${TEXT.usage.radarTitle}: ${spokes.map(spoke => `${tagLabel(spoke.id)} ${percent(spoke.share)}`).join(', ')}`;
  return `<svg class="vchart uradar" viewBox="0 0 ${width} ${height}" role="img" aria-label="${escapeHtml(label)}">${svg}</svg>`;
}

// "Dec 10–12" or "Nov 28 – Dec 4"
/** @param {string[]} options */
function dayRangeLabel([first, last]) {
  if (first === last) return formatUsageDay(first);
  return first.slice(0, 7) === last.slice(0, 7) ? `${formatUsageDay(first)}–${Number(last.slice(8))}` : `${formatUsageDay(first)} – ${formatUsageDay(last)}`;
}

/** @param {TopicSummary} topics */
function radarCardHtml(topics) {
  const legend = `<span class="rlegend"><span><i class="rkey-now"></i>${escapeHtml(dayRangeLabel(topics.period))}</span><span><i class="rkey-before"></i>${escapeHtml(dayRangeLabel(topics.before))}</span></span>`;
  const body = topics.tagged > 0 ? `<div class="uradar-box">${radarSvg(topics)}</div>${legend}` : `<div class="none">${escapeHtml(TEXT.usage.noTopics)}</div>`;
  return usageTileCardHtml(TEXT.usage.radarTitle, escapeHtml(TEXT.usage.radarNote), '', body, 'uradar-card');
}

// the change against the period before: ▲ 3, ▼ 2 or ±0
/** @param {number} change */
function topicChangeHtml(change) {
  const rounded = Math.round(change);
  if (!rounded) return '<span class="tchange">±0</span>';
  return `<span class="tchange ${rounded > 0 ? 'up' : 'down'}">${rounded > 0 ? '▲' : '▼'} ${Math.abs(rounded)}</span>`;
}

/** @param {TopicSummary} topics */
function topicListHtml(topics) {
  const highest = Math.max(0, ...topics.rows.map(row => row.share));
  const rows = topics.rows.map(row => `<button type="button" class="urow utopic${tagView.filter === row.id ? ' cur' : ''}" data-usage-topic="${escapeHtml(row.id)}" aria-pressed="${tagView.filter === row.id}" ${tooltipAttribute(TEXT.tags.filterBy(tagLabel(row.id)))}>
      <span class="uname">${tagChipHtml(row.id)}</span>
      <span class="ushare"><i style="--u:var(--tag-${tagSlot(row.id) + 1}, var(--s-other));width:${highest > 0 ? (row.share / highest * 100).toFixed(1) : 0}%"></i></span>
      <span class="uval">${escapeHtml(formatCompactNumber(Math.round(row.prompts)))}</span>
      <span class="upct">${percent(row.share)}</span>
      ${topicChangeHtml(row.change)}
    </button>`).join('');
  const untagged = topics.untagged > 0 ? `<p class="muted utopic-note">${escapeHtml(TEXT.usage.untaggedPrompts(Math.round(topics.untagged)))}</p>` : '';
  return usageTileCardHtml(TEXT.usage.by.topic, escapeHtml(TEXT.usage.topicNote), '', (rows || `<div class="none">${escapeHtml(TEXT.usage.noTopics)}</div>`) + untagged, 'utopics-card');
}

// the radar and By topic, side by side, or '' when Usage is not grouped by topic
/** @param {UsageSummary} summary */
function usageTopicsHtml(summary) {
  if (!summary.topics) return '';
  return `<div class="utopics">${radarCardHtml(summary.topics)}${topicListHtml(summary.topics)}</div>`;
}
