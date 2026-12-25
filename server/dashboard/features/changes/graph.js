'use strict';
// Session Observer dashboard — Changes view, the git graph beside the list: a dot for each commit of the session, in a
// lane, with a line down to its parent. Only the session's commits are in it, so a line is solid when the parent is one
// of them, and dashed when it goes on to the next commit of the branch with other commits in between (or with a history
// that was rewritten). The files not committed have a hollow dot, on the commit their folder is at.
const GRAPH_HEAD = 38;        // the height of a group's own row (dashboard.css); its files are below
const GRAPH_DOT_Y = GRAPH_HEAD / 2;
const GRAPH_GAP = 14;         // between two lanes; less when there are many
const GRAPH_LANES_WIDTH = 98; // what the lanes take at most
const GRAPH_MIN_GAP = 6;
const GRAPH_COLORS = 7;       // --u-1 … --u-7

// branch → its colour, in the order the branches come in the list
/** @param {ChangesGroup[]} groups */
function branchColors(groups) {
  const keys = [...new Set(groups.filter(group => group.branch).map(branchKeyOf))];
  return new Map(keys.map((key, index) => [key, `var(--u-${index % GRAPH_COLORS + 1})`]));
}
/**
 * @param {Map<string, string>} colors
 * @param {ChangesGroup} group
 */
const branchColorOf = (colors, group) => colors.get(branchKeyOf(group)) || 'var(--muted)';

// the groups a group's lines go to, all below it: [{ to, dashed }], the first parent first
/** @type {(groups: ChangesGroup[], index: number, indexBySha: Map<string, number>) => GraphLink[]} */
function graphLinksOf(groups, index, indexBySha) {
  const group = groups[index];
  const parents = /** @type {number[]} */ ((group.commit ? /** @type {string[]} */ (group.parents) : [group.head]).map(sha => indexBySha.get(sha)).filter(to => /** @type {number} */ (to) > index));
  if (parents.length || !group.branch) return parents.map(to => ({ to, dashed: false }));
  const next = groups.findIndex((other, at) => at > index && other.commit && branchKeyOf(other) === branchKeyOf(group));
  return next < 0 ? [] : [{ to: next, dashed: true }];
}

// Where everything goes → { laneCount, rows: [{ lane, color, hollow, lines }] }, a row for each group. A line of a row:
// { from, to, part, color, dashed }, from and to being lanes. part: 'pass' (through the row), 'in' (from above to the
// dot) or 'out' (from the dot down).
/** @param {ChangesGroup[]} groups */
function changesGraph(groups) {
  const colors = branchColors(groups);
  const indexBySha = new Map(/** @type {[string, number][]} */ (groups.map((group, index) => [group.commit?.sha, index]).filter(([sha]) => sha)));
  /** @type {(GraphLink & { color: string } | null)[]} */
  const lanes = []; // what goes down each lane now: { to, dashed, color }, or null
  const freeLane = () => { const free = lanes.indexOf(null); return free < 0 ? lanes.push(null) - 1 : free; };
  /** @type {GraphRow[]} */
  const rows = groups.map((group, index) => {
    const arriving = lanes.flatMap((line, lane) => (line?.to === index ? [lane] : []));
    const lane = arriving[0] ?? freeLane(), color = branchColorOf(colors, group);
    /** @type {GraphLine[]} */
    const lines = lanes.flatMap((line, at) => (!line ? [] : [{ from: at, to: line.to === index ? lane : at, part: line.to === index ? 'in' : 'pass', color: line.color, dashed: line.dashed }]));
    for (const at of arriving) lanes[at] = null;
    graphLinksOf(groups, index, indexBySha).forEach((link, order) => {
      // a merge's other parents: the line that already goes there, or a lane of their own
      const joined = order ? lanes.findIndex(line => line?.to === link.to) : -1;
      const to = !order ? lane : joined >= 0 ? joined : freeLane();
      const lineColor = order ? branchColorOf(colors, groups[link.to]) : color;
      if (joined < 0) lanes[to] = { ...link, color: lineColor };
      lines.push({ from: lane, to, part: 'out', color: lineColor, dashed: link.dashed });
    });
    return { lane, color, hollow: !group.commit, isShown: !!(group.commit || group.head || group.branch), lines };
  });
  return { laneCount: lanes.length, rows };
}

// ---- the drawing: each row has its own part, as high as the row with its files

/** @param {number} laneCount */
const graphGap = laneCount => Math.max(GRAPH_MIN_GAP, Math.min(GRAPH_GAP, Math.floor(GRAPH_LANES_WIDTH / laneCount)));
/** @param {number} laneCount */
const graphLanesShown = laneCount => Math.min(laneCount, Math.floor(GRAPH_LANES_WIDTH / graphGap(laneCount))); // any more share the last one
/** @param {number} laneCount */
const graphWidth = laneCount => graphLanesShown(laneCount) * graphGap(laneCount) + 4;

/**
 * @param {GraphRow} row
 * @param {number} laneCount
 * @param {string} title
 */
function graphRowHtml(row, laneCount, title) {
  const gap = graphGap(laneCount), width = graphWidth(laneCount);
  /** @param {number} lane */
  const xOf = lane => Math.min(lane, graphLanesShown(laneCount) - 1) * gap + gap / 2 + 2;
  /**
   * @param {number} x
   * @param {number | string} from
   * @param {number | string} to
   */
  const straight = (x, from, to) => `<line x1="${x}" x2="${x}" y1="${from}" y2="${to}"`;
  /**
   * @param {number} x1
   * @param {number} y1
   * @param {number} x2
   * @param {number} y2
   */
  const curve = (x1, y1, x2, y2) => `<path d="M${x1} ${y1}C${x1} ${(y1 + y2) / 2} ${x2} ${(y1 + y2) / 2} ${x2} ${y2}"`;
  const lines = row.lines.map(({ from, to, part, color, dashed }) => {
    const look = ` style="stroke:${color}"${dashed ? ' class="dashed"' : ''}/>`, x = xOf(from), end = xOf(to);
    if (part === 'pass') return straight(x, 0, '100%') + look;
    if (part === 'in') return (from === to ? straight(x, 0, GRAPH_DOT_Y) : curve(x, 0, end, GRAPH_DOT_Y)) + look;
    return from === to ? straight(x, GRAPH_DOT_Y, '100%') + look : curve(x, GRAPH_DOT_Y, end, GRAPH_HEAD) + look + straight(end, GRAPH_HEAD, '100%') + look;
  });
  const dot = row.isShown ? `<circle cx="${xOf(row.lane)}" cy="${GRAPH_DOT_Y}" r="${Math.min(4.5, gap / 2 - 0.5)}" style="stroke:${row.color};fill:${row.hollow ? 'var(--panel)' : row.color}"><title>${escapeHtml(title)}</title></circle>` : '';
  return `<svg class="chg-graph" width="${width}" aria-hidden="true">${lines.join('')}${dot}</svg>`;
}
