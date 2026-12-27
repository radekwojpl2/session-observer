'use strict';
// Session Observer dashboard — Route view, the drawing: a session's turns as bands of stops in one SVG, newest on top.
const ROUTE_TURNS_MAX = 30;
// layout, in px
const ROUTE = {
  sidePadding: 56, top: 0, laneHeight: 52, bandBottom: 50, rowGap: 34,
  plainBandBottom: 26, plainRowGap: 12, // a band with no subagent lane has no labels under its line
  dividerHeight: 50, collapsedDividerHeight: 40,
  tileGap: 12,        // between two turns' tiles
  tileRadius: 24, collapsedTileRadius: 18,
  mainLabelSpace: 32, // main-line labels sit above their stops, out of the way of the forks leaving underneath
  edgeInset: 18,      // where a wrapped line leaves the right edge and comes back at the left
  endGap: 70,         // the end-of-turn stop's distance past the turn's last stop
  bottomPadding: 0,   // below the last tile
  runningStub: 30,    // the dashed stub after a still-running subagent's last stop
};
// a turn's tile: a white rounded block per turn. Its header line has the open / collapse chevron at the left, the label
// after it (Turn n, then the time and the prompt), and at the right a collapsed turn's steps and time, and the badges
const DIVIDER = {
  lineTop: 0, sideInset: 14, toggleTop: 4, toggleSize: 32, toggleRadius: 16, labelX: 40, labelBaseline: 25, headHeight: 40,
  // the prompt in the label gets the columns left after the badge and the "Turn n · time ·" prefix
  badgeSpace: 236, charWidth: 7, prefixColumns: 24, minPromptColumns: 20, promptColumnsWithoutBadge: 90,
  badgeGap: 8, // between the thinking level badge and the context badge
};
const ROUTE_MIN_BOX = { width: 120, height: 160 }; // a smaller view box draws nothing

// which turns are open (key → open). Turns start collapsed; the focused and the newest turn get opened and stay open
// after that, until collapsed by hand
/** @type {Map<string, boolean>} */
const routeTurnOpen = new Map();
/** @type {string | null} */
let routeFocusedTurnKey = null; // the turn the route was last focused on

// ---- line keys for hover highlighting: every stop and link belongs to its turn's main line or to one subagent's branch
/** @param {RouteStop} stop */
const lineKeyOfStop = stop => `${stop.turnKey}|${stop.onBranch ? stop.onBranch.firstStopIndex : MAIN_LANE}`.replace(/[\s"]/g, '_');
/** @param {RouteLink} link */
const lineKeyOfLink = link => lineKeyOfStop(link.kind === 'merge' ? link.from : link.to);
// a stop's keys: its own line, plus the branch it starts (Agent call) or brings back (⤴ stop)
/** @type {(stops: RouteStop[]) => (stop: RouteStop) => string} */
function stopLineKeys(stops) {
  /** @type {Map<number, string>} */
  const extraKeys = new Map();
  /**
   * @param {number} index
   * @param {string} key
   */
  const addKey = (index, key) => extraKeys.set(index, (extraKeys.get(index) || '') + ' ' + key);
  for (const stop of stops) {
    if (stop.forkFromIndex != null) addKey(stop.forkFromIndex, lineKeyOfStop(stop));
    if (stop.mergeFromIndex != null) addKey(stop.index, lineKeyOfStop(stops[stop.mergeFromIndex]));
  }
  return stop => lineKeyOfStop(stop) + (extraKeys.get(stop.index) || '');
}

// a polyline with rounded corners, as an SVG path
/** @param {Point[]} points */
function roundedPolylinePath(points) {
  /** @param {number} value */
  const number = value => value.toFixed(1), /** @type {(p: Point) => string} */ point = p => `${number(p.x)} ${number(p.y)}`;
  points = points.filter((p, index) => !index || p.x !== points[index - 1].x || p.y !== points[index - 1].y);
  /**
   * @param {Point} from
   * @param {Point} to
   */
  const direction = (from, to) => {
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    return [(to.x - from.x) / length, (to.y - from.y) / length];
  };
  let path = `M${point(points[0])}`;
  for (let index = 1; index < points.length - 1; index++) {
    const [before, corner, after] = [points[index - 1], points[index], points[index + 1]];
    const radius = Math.min(12, Math.hypot(corner.x - before.x, corner.y - before.y) / 2, Math.hypot(after.x - corner.x, after.y - corner.y) / 2);
    const [inX, inY] = direction(before, corner), [outX, outY] = direction(corner, after);
    path += `L${number(corner.x - inX * radius)} ${number(corner.y - inY * radius)}Q${number(corner.x)} ${number(corner.y)} ${number(corner.x + outX * radius)} ${number(corner.y + outY * radius)}`;
  }
  return path + `L${point(points[points.length - 1])}`;
}

// ---- which turns are drawn
// the turn to show: the selected one, else the latest
const routeTurn = () => selectedTurn() || allTurns[allTurns.length - 1] || null;

// this session's turns, newest first (at most ROUTE_TURNS_MAX, always including the focused one)
/**
 * @param {DashboardTurn[]} sessionTurns
 * @param {DashboardTurn} focused
 */
function routeTurnChain(sessionTurns, focused) {
  let from = Math.max(0, sessionTurns.length - ROUTE_TURNS_MAX);
  const focusedIndex = sessionTurns.indexOf(focused);
  if (focusedIndex >= 0 && focusedIndex < from) from = focusedIndex;
  return sessionTurns.slice(from, from + ROUTE_TURNS_MAX).reverse();
}

/**
 * @param {DashboardTurn[]} chain
 * @param {DashboardTurn} focused
 */
function updateOpenTurns(chain, focused) {
  // the turn that just became focused opens even if it was collapsed by hand earlier
  if (routeFocusedTurnKey !== focused.key) {
    routeFocusedTurnKey = focused.key;
    routeTurnOpen.set(focused.key, true);
  }
  // a turn shown open stays open (a new turn starting, or picking another turn, never closes it) until collapsed by hand
  const newest = chain[0];
  for (const turn of chain) {
    if (!routeTurnOpen.has(turn.key) && (turn.key === focused.key || turn === newest)) routeTurnOpen.set(turn.key, true);
  }
}
/** @param {DashboardTurn} turn */
const isRouteTurnOpen = turn => routeTurnOpen.get(turn.key) === true;

// The stops of every open turn, numbered across the whole drawing, plus the end-of-turn stops and the tails of
// subagents still running.
/**
 * @param {DashboardTurn[]} chain
 * @param {number} now
 */
function collectRouteStops(chain, now) {
  const /** @type {RouteStop[]} */ stops = [], /** @type {Map<string, RouteModel>} */ models = new Map(), /** @type {number[]} */ runningTailIndexes = [];
  /** @type {('previousIndex' | 'forkFromIndex' | 'mergeFromIndex')[]} */
  const links = ['previousIndex', 'forkFromIndex', 'mergeFromIndex'];
  const newest = chain[0];
  for (const turn of chain) {
    const model = buildRouteModel(turn), offset = stops.length;
    models.set(turn.key, model);
    if (!isRouteTurnOpen(turn)) continue;
    let furthest = 0;
    for (const stop of model.stops) {
      stop.index += offset;
      for (const link of links) if (stop[link] != null) stop[link] += offset;
      stop.turnKey = turn.key;
      stops.push(stop);
      furthest = Math.max(furthest, stop.position);
    }
    const isLive = !model.endEvent && turn === newest && isTurnRunning(turn);
    const mainLineRunning = model.stops.some(stop => stop.running && stop.lane === 0);
    if (model.endEvent || (isLive && !mainLineRunning)) stops.push(endOfTurnStop(turn, model, stops, offset, furthest, now));
    for (const branch of model.branches) if (!branch.closed && branch.running) runningTailIndexes.push(branch.lastStopIndex + offset);
  }
  return { stops, models, runningTailIndexes };
}

// the main line always runs to the end of the turn: past every subagent stop, not just its own last stop
/**
 * @param {DashboardTurn} turn
 * @param {RouteModel} model
 * @param {RouteStop[]} stops
 * @param {number} offset
 * @param {number} furthest
 * @param {number} now
 */
function endOfTurnStop(turn, model, stops, offset, furthest, now) {
  const lastMainIndex = model.lastMainStopIndex != null ? model.lastMainStopIndex + offset : null;
  const endedAt = model.endEvent ? eventTime(model.endEvent) : now;
  const end = /** @type {RouteStop} */ ({
    lane: 0, isEnd: true, failed: model.endEvent?.event === 'StopFailure', isPending: !model.endEvent, seq: model.endEvent?.seq,
    previousIndex: lastMainIndex, turnKey: turn.key, durationMs: endedAt - Date.parse(turn.start),
  });
  end.position = Math.max(
    lastMainIndex != null ? stops[lastMainIndex].position + routeStopGap(stops[lastMainIndex], end) : 0,
    model.stops.length ? furthest + ROUTE.endGap : 0);
  end.index = stops.length;
  return end;
}

// ---- layout
// Each turn starts on a fresh band under a divider ("Turn N · time · prompt"). A turn too long for one band wraps
// like text: the whole band (main line and its subagent lanes) continues on the next one, each lane running off the
// right edge and picking up again at the left edge of the row underneath.
/**
 * @param {DashboardTurn[]} chain
 * @param {RouteStop[]} stops
 * @param {number} usableWidth
 */
function layoutRows(chain, stops, usableWidth) {
  const /** @type {RouteRow[]} */ rows = [], /** @type {Map<string | undefined, RouteStop[]>} */ stopsByTurn = new Map();
  for (const stop of stops) {
    if (!stopsByTurn.has(stop.turnKey)) stopsByTurn.set(stop.turnKey, []);
    stopsByTurn.get(stop.turnKey)?.push(stop);
  }
  for (const turn of chain) {
    const firstRow = rows.length, open = isRouteTurnOpen(turn);
    rows.push(/** @type {RouteRow} */ ({ maxLane: 0, dividerTurn: turn, collapsed: !open })); // placeRowsVertically gives it its y
    if (!open) continue;
    for (const stop of stopsByTurn.get(turn.key) || []) {
      const wrap = Math.floor(stop.position / usableWidth);
      while (rows.length <= firstRow + wrap) rows.push(/** @type {RouteRow} */ ({ maxLane: 0 }));
      stop.row = firstRow + wrap;
      stop.x = ROUTE.sidePadding + stop.position - wrap * usableWidth;
    }
  }
  return rows;
}

// every link between two stops; a link's lane is where it runs horizontally
/** @param {RouteStop[]} stops */
function routeLinks(stops) {
  /** @type {RouteLink[]} */
  const links = [];
  for (const stop of stops) {
    if (stop.forkFromIndex != null) links.push({ from: stops[stop.forkFromIndex], to: stop, kind: 'fork', lane: stop.lane });
    else if (stop.previousIndex != null) links.push({ from: stops[stop.previousIndex], to: stop, kind: 'line', lane: stop.lane });
    if (stop.mergeFromIndex != null) links.push({ from: stops[stop.mergeFromIndex], to: stop, kind: 'merge', lane: stops[stop.mergeFromIndex].lane });
  }
  return links;
}

// The main line runs along the top of each band (You first) and subagent lanes hang below it (lane 1 nearest), so
// every fork drops from its Agent call and every merge rises back into the main line from underneath.
// Sets each row's y and each stop's y; returns the drawing's height.
/**
 * @param {RouteRow[]} rows
 * @param {RouteStop[]} stops
 * @param {RouteLink[]} links
 */
function placeRowsVertically(rows, stops, links) {
  for (const stop of stops) rows[stop.row].maxLane = Math.max(rows[stop.row].maxLane, stop.lane);
  for (const link of links) {
    for (let row = link.from.row; row <= link.to.row; row++) rows[row].maxLane = Math.max(rows[row].maxLane, link.lane);
  }
  let y = ROUTE.top, gapAfterLast = 0, /** @type {RouteRow | null} */ tileRow = null;
  // each turn is a tile: it ends under its last band, and the next one starts a small gap below it
  const closeTile = () => { if (tileRow) tileRow.tileHeight = y - gapAfterLast - tileRow.dividerY; };
  for (const row of rows) {
    if (row.dividerTurn) {
      closeTile();
      if (tileRow) y = tileRow.dividerY + /** @type {number} */ (tileRow.tileHeight) + ROUTE.tileGap;
      tileRow = row;
      row.dividerY = y;
      y += row.collapsed ? ROUTE.collapsedDividerHeight : ROUTE.dividerHeight;
      gapAfterLast = 0;
    }
    if (row.collapsed) continue;
    row.mainY = y + ROUTE.mainLabelSpace;
    gapAfterLast = row.maxLane ? ROUTE.rowGap : ROUTE.plainRowGap;
    y = row.mainY + row.maxLane * ROUTE.laneHeight + (row.maxLane ? ROUTE.bandBottom : ROUTE.plainBandBottom) + gapAfterLast;
  }
  closeTile();
  for (const stop of stops) stop.y = rows[stop.row].mainY + stop.lane * ROUTE.laneHeight;
  return y - gapAfterLast + ROUTE.bottomPadding;
}

// A fork drops from the Agent call then runs along its lane; a merge runs along the subagent's lane then rises into
// the main line. Across a wrap there is no connecting loop: each line runs off the right edge and continues from the
// left edge of the next row on the same lane.
/**
 * @param {RouteLink} options
 * @param {RouteRow[]} rows
 * @param {number} rightEdge
 */
function linkPaths({ from, to, kind, lane }, rows, rightEdge) {
  const leftEdge = ROUTE.edgeInset;
  /** @param {number} row */
  const laneY = row => rows[row].mainY + lane * ROUTE.laneHeight;
  if (from.row === to.row) {
    if (kind === 'fork') return [roundedPolylinePath([from, { x: from.x, y: to.y }, to])];
    if (kind === 'merge') return [roundedPolylinePath([from, { x: to.x, y: from.y }, to])];
    return [roundedPolylinePath([from, to])];
  }
  /** @type {string[]} */
  const paths = [];
  paths.push(roundedPolylinePath(kind === 'fork'
    ? [from, { x: from.x, y: laneY(from.row) }, { x: rightEdge, y: laneY(from.row) }]
    : [from, { x: rightEdge, y: from.y }]));
  for (let row = from.row + 1; row < to.row; row++) paths.push(roundedPolylinePath([{ x: leftEdge, y: laneY(row) }, { x: rightEdge, y: laneY(row) }]));
  paths.push(roundedPolylinePath(kind === 'merge'
    ? [{ x: leftEdge, y: laneY(to.row) }, { x: to.x, y: laneY(to.row) }, to]
    : [{ x: leftEdge, y: to.y }, to]));
  return paths;
}

// ---- drawing
/** @param {RouteStop} stop */
const endStopColor = stop => (stop.failed ? 'var(--err)' : stop.isPending ? 'var(--faint)' : 'var(--ok)');

/**
 * @param {RouteRow} row
 * @param {RouteDrawing} drawing
 */
function turnDividerSvg(row, drawing) {
  const { focused, pinned, sessionTurns, models, fullWidth } = drawing;
  const turn = /** @type {DashboardTurn} */ (row.dividerTurn), number = sessionTurns.indexOf(turn) + 1, isFocused = turn.key === focused.key, y = row.dividerY + DIVIDER.lineTop;
  const model = models.get(turn.key);
  // a collapsed turn says at its right how many steps it took and how long, and its problems
  const took = Date.parse(turn.end) - Date.parse(turn.start);
  const summary = row.collapsed && model
    ? [countOf(model.stepCount, 'step'), Number.isFinite(took) && took >= 0 ? formatDuration(took) : null].filter(Boolean).join(' · ') : '';
  const problems = row.collapsed && model?.problemCount ? ` · ✕${model.problemCount}` : '';
  const summaryColumns = summary ? summary.length + problems.length + 3 : 0;
  const context = turnContextInfo(sessionTurns, turn);
  // the turn's thinking level as a badge left of the context badge, so turns run at different levels tell apart; the
  // prompt gives up its room
  const baseline = y + DIVIDER.labelBaseline, rightX = fullWidth - DIVIDER.sideInset;
  const effort = effortBadgeSvg(turnEffort(turn), rightX - (context ? contextBadgeWidth(context) + DIVIDER.badgeGap : 0), baseline);
  const effortColumns = effort.width ? Math.ceil((effort.width + DIVIDER.badgeGap) / DIVIDER.charWidth) : 0;
  // a turn the model named (features/summaries) shows its name; the prompt stays in the tooltip
  const name = turnNameOf(turn);
  const you = name ? '✦ ' : turn.prompt != null && TEXT.groups?.you ? `${TEXT.groups.you}: ` : '';
  // (without a context badge the prompt keeps its fixed columns, unless the thinking level badge needs some of the room)
  const roomColumns = Math.floor((fullWidth - DIVIDER.labelX - DIVIDER.sideInset - (context ? DIVIDER.badgeSpace : 0)) / DIVIDER.charWidth) - DIVIDER.prefixColumns - effortColumns - summaryColumns - you.length;
  const promptColumns = Math.max(DIVIDER.minPromptColumns, context ? roomColumns
    : effort.width || summaryColumns ? Math.min(DIVIDER.promptColumnsWithoutBadge - effortColumns - summaryColumns - you.length, roomColumns) : DIVIDER.promptColumnsWithoutBadge - you.length);
  const prompt = `${formatTime(turn.start)} · ${you}${truncateToColumns(name || stripTags(turn.prompt ?? preludeTitle(turn)), promptColumns)}`;
  const badgesLeft = rightX - (context ? contextBadgeWidth(context) + DIVIDER.badgeGap : 0) - (effort.width ? effort.width + DIVIDER.badgeGap : 0);
  const summarySvg = summary
    ? `<text class="tsum" x="${badgesLeft}" y="${baseline}" text-anchor="end">${escapeHtml(summary)}${problems ? `<tspan class="err">${escapeHtml(problems)}</tspan>` : ''}</text>` : '';
  const chevronY = y + DIVIDER.headHeight / 2;
  const chevron = row.collapsed ? `M${DIVIDER.sideInset + 8} ${chevronY - 5}l5 5l-5 5` : `M${DIVIDER.sideInset + 5.5} ${chevronY - 2.5}l5 5l5 -5`;
  const radius = row.collapsed ? ROUTE.collapsedTileRadius : ROUTE.tileRadius;
  // the tile, then its header line: the chevron toggles the turn open / collapsed; the rest of the line selects the turn
  return `<rect class="ttile${pinned && !isFocused ? ' dim' : ''}" x="0" y="${row.dividerY}" width="${fullWidth}" height="${Math.max(DIVIDER.headHeight, row.tileHeight || 0)}" rx="${radius}"/>`
    + `<g class="tdiv ${isFocused ? 'cur' : ''}${pinned && !isFocused ? ' dim' : ''}" data-key="${escapeHtml(turn.key)}"><rect class="thit" x="0" y="${y}" width="${fullWidth}" height="${DIVIDER.headHeight}" rx="${radius}"/>`
    + `<g class="ttog" data-tog="${escapeHtml(turn.key)}" data-open="${row.collapsed ? 0 : 1}"><rect x="${DIVIDER.sideInset - 8}" y="${y + DIVIDER.toggleTop}" width="${DIVIDER.toggleSize}" height="${DIVIDER.toggleSize}" rx="${DIVIDER.toggleRadius}"/><path d="${chevron}"/><title>${escapeHtml(row.collapsed ? TEXT.expandTurn : TEXT.collapseTurn)}</title></g>`
    + `<text x="${DIVIDER.labelX}" y="${baseline}"><tspan class="tn">${escapeHtml(TEXT.turnN(number))}</tspan><tspan class="tp" dx="8">${escapeHtml(prompt)}</tspan></text>${summarySvg}${effort.svg}${contextBadgeSvg(context, rightX, baseline)}<title>${escapeHtml(shorten(turn.prompt ?? preludeTitle(turn), 300))}</title></g>`;
}

// Draw order: subagent lanes, then the forks / merges (over a background-coloured halo, so where one has to cross
// another lane it passes over it with a small gap), then the main line on top.
/** @param {RouteLink} link */
const linkDrawOrder = link => (link.lane === 0 ? 2 : link.kind === 'line' ? 0 : 1);

/**
 * @param {RouteLink[]} links
 * @param {RouteRow[]} rows
 * @param {RouteDrawing} drawing
 */
function linksSvg(links, rows, drawing) {
  let svg = '';
  for (const link of [...links].sort((a, b) => linkDrawOrder(a) - linkDrawOrder(b))) {
    const stop = link.to, dim = drawing.dimClass(stop), key = lineKeyOfLink(link);
    const color = stop.isEnd ? endStopColor(stop) : `var(--s-${stop.group})`;
    const classes = link.lane ? 'ml br' : `ml ${stop.running || stop.isPending ? 'flow' : ''}`;
    const style = link.lane ? '' : ` style="stroke:${color}"`;
    for (const path of linkPaths(link, rows, drawing.rightEdge)) {
      if (linkDrawOrder(link) === 1) svg += `<path class="halo${dim}" d="${path}"/>`;
      svg += `<path class="${classes}${dim}" data-ln="${key}" d="${path}"${style}/><path class="hit" data-ln="${key}" d="${path}"/>`;
    }
  }
  return svg;
}

// a subagent still running: a short dashed tail from its last stop
/**
 * @param {RouteStop[]} stops
 * @param {number[]} tailIndexes
 * @param {RouteDrawing} drawing
 */
function runningTailsSvg(stops, tailIndexes, drawing) {
  let svg = '';
  for (const index of tailIndexes) {
    const stop = stops[index];
    if (stop) svg += `<path class="ml br flow${drawing.dimClass(stop)}" data-ln="${lineKeyOfStop(stop)}" d="M${stop.x.toFixed(1)} ${stop.y}l${Math.min(ROUTE.runningStub, drawing.rightEdge - stop.x)} 0"/>`;
  }
  return svg;
}

// a model step: a small diamond; its tooltip has what it wrote
/**
 * @param {RouteStop} stop
 * @param {RouteDrawing} drawing
 */
function stepStopSvg(stop, drawing) {
  const written = stop.text ? '\n\n' + escapeHtml(shorten(stop.text, 600)) : '';
  return `<path class="md${stop.text ? ' said' : ''}${drawing.dimClass(stop)}" data-ln="${drawing.lineKeys(stop)}" data-seqs="${(stop.seqs || []).join(' ')}" d="M${stop.x.toFixed(1)} ${stop.y - 5}l5 5l-5 5l-5 -5z" style="fill:var(--s-${stop.group})" data-seq="${stop.seq}"><title>${stop.tooltip}${written}</title></path>`;
}

// the end of a turn: done, failed, or still working
/**
 * @param {RouteStop} stop
 * @param {RouteDrawing} drawing
 */
function endStopSvg(stop, drawing) {
  const color = endStopColor(stop);
  const marker = stop.isPending ? '<circle r="8" class="ring"/>' : `<circle r="8" fill="${color}"/><circle r="13" fill="none" stroke="${color}" stroke-width="2"/>`;
  const tooltip = stop.isPending ? `<title>${escapeHtml(describeRouteActivity(drawing.models.get(stop.turnKey), drawing.now))}</title>` : '';
  const label = stop.isPending ? TEXT.workingEll : stop.failed ? TEXT.failedLc : TEXT.event.done;
  return `<g class="stop${drawing.dimClass(stop)}" data-ln="${drawing.lineKeys(stop)}" data-seqs="${stop.seq ?? ''}" transform="translate(${stop.x.toFixed(1)},${stop.y})"${stop.seq != null ? ` data-seq="${stop.seq}"` : ''} style="color:${color}">${marker}
        ${tooltip}<text class="sl" y="-33">${escapeHtml(label)}</text><text class="ss" y="-21">${escapeHtml(formatDuration(stop.durationMs))}</text></g>`;
}

// the text under a stop's label: how long it has been running, "failed", or its argument (a path as its file name)
/**
 * @param {RouteStop} stop
 * @param {number} now
 */
function stopDetailText(stop, now) {
  const detail = String(stop.detail ?? '');
  if (stop.running) return `● ${formatDuration(now - /** @type {number} */ (stop.startedAt))}`;
  if (stop.failed) return TEXT.failedLc;
  return /[\\/]/.test(detail) && !/\s/.test(detail) ? baseName(detail) : detail;
}

// a call with a known language / tool: the stop is filled with the badge colour and carries its mark
/**
 * @param {RouteStop} stop
 * @param {number} radius
 */
function stopMarkSvg(stop, radius) {
  const tech = stop.tech ? TECH_BADGES[stop.tech] : null;
  if (!tech) return svgIconGroup(/** @type {string} */ (stop.group), -radius * 0.62, -radius * 0.62, (radius * 0.052).toFixed(3));
  const markSize = radius * 0.85;
  const mark = `<g transform="translate(${-Number(markSize.toFixed(2))},${-Number(markSize.toFixed(2))}) scale(${(markSize / 12).toFixed(3)})">${techBadgeMark(/** @type {string} */ (stop.tech))}</g>`;
  const more = /** @type {string[]} */ (stop.techs).length - 1;
  return mark + (more ? `<g class="tmore" transform="translate(${(radius * 0.8).toFixed(1)},${(-radius * 0.8).toFixed(1)})"><circle r="6.5"/><text y="3">+${more}</text></g>` : '');
}

// a tool call, prompt, subagent or context stop: a circle with its icon or badge, a label and a detail
/**
 * @param {RouteStop} stop
 * @param {RouteDrawing} drawing
 */
function regularStopSvg(stop, drawing) {
  const radius = stop.lane && !stop.startsBranch ? 10 : 12;
  const tech = stop.tech ? TECH_BADGES[stop.tech] : null;
  const labelY = stop.lane ? radius + 16 : -radius - 20, detailY = stop.lane ? radius + 28 : -radius - 8;
  const techTitle = tech ? escapeHtml(techNames(/** @type {string[]} */ (stop.techs)).join(' + ')) + ' · ' : '';
  // a call that started another agent's session carries that agent's badge colour on a ring, and names it
  const started = sessionsStartedByCall(stop.toolUseId);
  const startedMark = started.length ? `<circle class="started-ring agent-${agentKey(started[0].agent)}" r="${radius + 4}"/>` : '';
  const startedTitle = started.length ? ` · ${TEXT.startedSessions(started.length)}: ${started.map(child => `${agentName(child.agent)} ${shorten(sessionName(child), 40)}`).join(', ')}` : '';
  return `<g class="stop ${stop.failed ? 'fail' : ''} ${stop.mergeFromIndex != null ? 'mg' : ''}${drawing.dimClass(stop)}" data-ln="${drawing.lineKeys(stop)}" data-seqs="${(stop.seqs || []).join(' ')}" transform="translate(${stop.x.toFixed(1)},${stop.y})" style="color:var(--s-${stop.group})" data-seq="${stop.seq}">
      ${startedMark}<circle class="sn" r="${radius}"${tech ? ` style="fill:${tech.background}"` : ''}/>${stopMarkSvg(stop, radius)}${stop.running ? `<circle class="ring" r="${radius + 5}"/>` : ''}
      <text class="sl" y="${labelY}">${escapeHtml(truncateToColumns(stop.label, 12))}</text><text class="ss ${stop.failed ? 'err' : stop.running ? 'run' : ''}" y="${detailY}">${escapeHtml(truncateToColumns(stopDetailText(stop, drawing.now), 12))}</text>
      <title>${techTitle}${stop.tooltip}${stop.durationMs != null ? ' · ' + formatDuration(stop.durationMs) : ''}${escapeHtml(startedTitle)}</title></g>`;
}

/**
 * @param {RouteStop} stop
 * @param {RouteDrawing} drawing
 */
function stopSvg(stop, drawing) {
  if (stop.isStep) return stepStopSvg(stop, drawing);
  if (stop.isEnd) return endStopSvg(stop, drawing);
  return regularStopSvg(stop, drawing);
}

function routeViewHtml() {
  const box = viewBox(), boxWidth = box.clientWidth, boxHeight = box.clientHeight, now = Date.now();
  if (boxWidth < ROUTE_MIN_BOX.width || boxHeight < ROUTE_MIN_BOX.height) return '';
  const pinned = selectedTurn();
  const focused = routeTurn();
  if (!focused) return `<div class="empty">${escapeHtml(TEXT.noTurnsRoute)}</div>`;

  const sessionTurns = allTurns.filter(turn => turn.sessionId === focused.sessionId);
  const chain = routeTurnChain(sessionTurns, focused);
  updateOpenTurns(chain, focused);
  const { stops, models, runningTailIndexes } = collectRouteStops(chain, now);

  const usableWidth = Math.max(160, boxWidth - 2 * ROUTE.sidePadding - 30);
  const fullWidth = usableWidth + 2 * ROUTE.sidePadding;
  const rows = layoutRows(chain, stops, usableWidth);
  const links = routeLinks(stops);
  const height = placeRowsVertically(rows, stops, links);
  /** @type {RouteDrawing} */
  const drawing = {
    focused, pinned, sessionTurns, models, now, fullWidth,
    rightEdge: fullWidth - ROUTE.edgeInset,
    lineKeys: stopLineKeys(stops),
    dimClass: stop => (pinned && stop.turnKey !== focused.key ? ' dim' : ''),
  };

  let svg = `<svg class="metro" width="${fullWidth}" height="${height}" viewBox="0 0 ${fullWidth} ${height}">`;
  for (const row of rows) if (row.dividerTurn) svg += turnDividerSvg(row, drawing);
  svg += linksSvg(links, rows, drawing);
  svg += runningTailsSvg(stops, runningTailIndexes, drawing);
  for (const stop of stops) svg += stopSvg(stop, drawing);
  svg += '</svg>';

  const focusedRow = rows.find(row => row.dividerTurn === focused);
  const focusedY = focusedRow ? Math.max(0, focusedRow.dividerY - 6) : 0;
  return routeFrameHtml({ focused, pinned, sessionTurns, models, boxHeight, svg, focusedY });
}
