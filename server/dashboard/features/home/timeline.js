'use strict';
// Session Observer dashboard — Home, the Sessions section: when each session ran, as a timeline. A row per project
// folder (a click collapses it), then its sessions, each with a bar from its first event to its last (to now while it runs), coloured by its
// state; the sessions it started nest under it (homeStartedTree) with a line up to it, and its subagents run as thin
// lines on one row under it. Hovering a session shows a card: when it ran, how long, its turns, and what it waits for.
// The span switch zooms to the last hours; sessions that ended before them fold into one line that shows them all again.
/** @type {HomeSpan[]} */
const HOME_SPANS = ['all', '6', '1']; // the whole range, or the last 6 or 1 hours
const SUBAGENT_LANES_MAX = 6; // a session's subagents share at most this many lines; more overlap on the last
const HOUR_MS = 3600e3;
// the step between the axis marks, by how long the axis is
const AXIS_STEPS = [[1.5 * HOUR_MS, HOUR_MS / 4], [8 * HOUR_MS, HOUR_MS], [36 * HOUR_MS, 3 * HOUR_MS], [4 * 24 * HOUR_MS, 12 * HOUR_MS], [Infinity, 24 * HOUR_MS]];

const savedHomeSpan = storage.get(SETTING_KEYS.homeSpan, '');
/** @type {HomeSpan | ''} */
let homeSpan = HOME_SPANS.find(span => span === savedHomeSpan) || ''; // the one you picked; '' until you do

/** @param {string | null | undefined} picked */
function setHomeSpan(picked) {
  const span = HOME_SPANS.find(each => each === picked);
  if (!span) return;
  homeSpan = span;
  storage.set(SETTING_KEYS.homeSpan, span);
  markViewDirty();
}

// the spans the switch offers: the whole range, and the hours shorter than it
const homeSpans = () => HOME_SPANS.filter(span => span === 'all' || !state.rangeMs || Number(span) * HOUR_MS < state.rangeMs);
// the span shown: the one picked, or else the shortest that holds every session whole
/** @type {(sessions: DashboardSession[]) => HomeSpan} */
function currentHomeSpan(sessions) {
  if (homeSpan && homeSpans().includes(homeSpan)) return homeSpan;
  const now = Date.now(), earliest = Math.min(now, ...sessions.map(session => sessionSpanMs(session, now).start));
  return homeSpans().filter(span => span !== 'all').sort((a, b) => Number(a) - Number(b)).find(span => now - earliest <= Number(span) * HOUR_MS) || 'all';
}

/** @param {string | null | undefined} iso */
const timeMs = iso => (iso ? Date.parse(iso) : NaN);
// a session's span: its first event, and its last one, or now while it goes on (an idle agent's ended when it went quiet)
/**
 * @param {DashboardSession} session
 * @param {number} now
 */
function sessionSpanMs(session, now) {
  const start = timeMs(session.started) || timeMs(session.last) || now;
  return { start, end: isQuietSession(session) ? Math.max(start, timeMs(session.last) || start) : now };
}

// the axis: { from, to, marks: [{ at, label }] }
/**
 * @param {DashboardSession[]} sessions
 * @param {number} now
 */
function homeAxis(sessions, now) {
  const span = currentHomeSpan(sessions);
  const earliest = Math.min(now - HOUR_MS, ...sessions.map(session => sessionSpanMs(session, now).start));
  // the whole range: from its start, or a little before the first session when it has none
  const from = span !== 'all' ? now - Number(span) * HOUR_MS
    : state.rangeMs ? now - state.rangeMs : earliest - (now - earliest) * 0.02;
  const step = /** @type {number[]} */ (AXIS_STEPS.find(([longest]) => now - from <= longest))[1];
  // marks on whole steps of local time
  const offset = new Date(from).getTimezoneOffset() * 60e3;
  const marks = [];
  for (let at = Math.ceil((from - offset) / step) * step + offset; at < now - step / 4; at += step) {
    const date = new Date(at);
    const label = step >= 24 * HOUR_MS || (date.getHours() === 0 && date.getMinutes() === 0 && step >= 12 * HOUR_MS)
      ? date.toLocaleDateString(TIME_LOCALE, { month: 'short', day: 'numeric' })
      : date.toLocaleTimeString(TIME_LOCALE, { hour: '2-digit', minute: '2-digit' });
    marks.push({ at, label });
  }
  // no mark so close to either edge that it runs into the labels or 'now'
  return { from, to: now, marks: marks.filter(mark => (now - mark.at) / (now - from) > 0.085 && (mark.at - from) / (now - from) > 0.02) };
}

/**
 * @param {TimelineAxis} axis
 * @param {number} ms
 */
const axisPct = (axis, ms) => (Math.min(Math.max(ms, axis.from), axis.to) - axis.from) / (axis.to - axis.from) * 100;
/** @param {number} value */
const pctText = value => `${value.toFixed(2)}%`;
/**
 * @param {TimelineAxis} axis
 * @param {number} start
 * @param {number} end
 */
const barStyle = (axis, start, end) => `left:${pctText(axisPct(axis, start))};width:calc(${pctText(axisPct(axis, end) - axisPct(axis, start))} + 2px)`;

// a time on the card: hours and minutes, with the day when it is not today
/** @param {number} ms */
function cardTime(ms) {
  const date = new Date(ms), clock = date.toLocaleTimeString(TIME_LOCALE, { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString() ? clock : `${date.toLocaleDateString(TIME_LOCALE, { month: 'short', day: 'numeric' })} ${clock}`;
}

// its subagents on the hover card, which the keyboard opens too: the ones that run first, then the newest
const CARD_SUBAGENTS_MAX = 6;
/** @param {DashboardSession} session */
function cardSubagentsHtml(session) {
  const list = (session.subagentList || []).filter(subagent => subagent.started)
    .sort((a, b) => Number(!!a.ended) - Number(!!b.ended) || b.started.localeCompare(a.started));
  if (!list.length) return '';
  const rest = list.length - CARD_SUBAGENTS_MAX;
  return list.slice(0, CARD_SUBAGENTS_MAX).map(subagent => `<span class="htl-card-sub">${escapeHtml(subagentText(subagent, 60))}</span>`).join('')
    + (rest > 0 ? `<span class="htl-card-meta">${escapeHtml(TEXT.home.more(rest))}</span>` : '');
}
// a subagent in one line: its type, what it was asked, and how long it took
/**
 * @param {DashboardSession['subagentList'][number]} subagent
 * @param {number} descriptionMax
 */
const subagentText = (subagent, descriptionMax) => [subagent.type || TEXT.subagent, shorten(subagent.description || '', descriptionMax),
  subagent.ended ? formatDuration(timeMs(subagent.ended) - timeMs(subagent.started)) : TEXT.sessionState.working].filter(Boolean).join(' · ');

// the hover card of a session: its name; agent, from → to, how long and its turns; who started it; and what it waits for
/**
 * @param {DashboardSession} session
 * @param {{ start: number, end: number }} span
 * @param {DashboardSession | null | undefined} parent
 * @param {string} id
 * @param {string} place
 */
function timelineCardHtml(session, span, parent, id, place) {
  const until = isQuietSession(session) ? cardTime(span.end) : TEXT.home.timeline.now;
  const facts = [agentShortName(session.agent), `${cardTime(span.start)} → ${until}`, formatDuration(span.end - span.start), countOf(session.turns || 0, 'turn')];
  const waits = sessionActivity(session) === 'needsYou' ? (session.needsYou || []) : [];
  const failed = session.failedCalls ? `<span class="htl-card-err">${escapeHtml(TEXT.home.timeline.failed(session.failedCalls))}</span>` : '';
  return `<span class="htl-card" role="tooltip" id="${id}" style="${place}"><b>${escapeHtml(homeSessionName(session))}</b>`
    + `<span class="htl-card-meta">${escapeHtml(facts.join(' · '))}</span>`
    + (parent ? `<span class="htl-card-meta">${escapeHtml(TEXT.home.timeline.startedBy(homeSessionName(parent)))}</span>` : '')
    + failed
    + waits.map(wait => `<span class="htl-card-need">${escapeHtml(`${TEXT.home.needsYou}: ${waitTitle(wait)}`)}</span>${wait.text ? `<span class="htl-card-ask mono">${escapeHtml(wait.text)}</span>` : ''}`).join('')
    + (waits.length ? '' : `<span class="htl-card-meta">${escapeHtml(TEXT.sessionState[sessionActivity(session)])}</span>`) + cardSubagentsHtml(session) + '</span>';
}

// a session's subagents, on one row under it: each a thin line from its start to its end, in as few lines as they fit
// without overlapping; the label says how many, and how many run
/**
 * @param {DashboardSession} session
 * @param {TimelineAxis} axis
 * @param {number} now
 */
function subagentRowHtml(session, axis, now) {
  const list = (session.subagentList || []).filter(subagent => subagent.started)
    .map(subagent => ({ subagent, start: timeMs(subagent.started), end: subagent.ended ? timeMs(subagent.ended) : now, lane: 0 }))
    .sort((a, b) => a.start - b.start);
  if (!list.length) return '';
  /** @type {number[]} */
  const laneEnds = [];
  for (const item of list) {
    let lane = laneEnds.findIndex(end => end <= item.start);
    if (lane < 0 && laneEnds.length < SUBAGENT_LANES_MAX) lane = laneEnds.push(0) - 1;
    if (lane < 0) lane = laneEnds.indexOf(Math.min(...laneEnds));
    laneEnds[lane] = Math.max(laneEnds[lane], item.end);
    item.lane = lane;
  }
  const height = Math.max(20, laneEnds.length * 4 + 8);
  const top = (height - (laneEnds.length * 4 - 1)) / 2;
  const running = list.filter(item => !item.subagent.ended).length;
  const label = countOf(list.length, 'subagent') + (running ? `, ${TEXT.home.timeline.running(running)}` : '');
  const tip = list.map(({ subagent }) => subagentText(subagent, 90)).join('\n');
  const lines = list.map(item => `<i class="htl-sub${item.subagent.ended ? '' : ' run'}" style="${barStyle(axis, item.start, item.end)};top:${top + item.lane * 4}px"></i>`).join('');
  return `<li class="htl-row htl-subs${running ? ' run' : ''}" data-item="${escapeHtml(session.id)} subagents" style="height:${height}px" title="${escapeHtml(tip)}"><span class="htl-label"><span class="htl-dot sub"></span>`
    + `<span class="htl-name">${escapeHtml(label)}</span></span><span class="htl-track">${lines}</span></li>`;
}

// the quiet parts of a session's bar, drawn pale over it: between the stretches it was active in, and after the last
const QUIET_GAP_MS = 15 * 60e3; // as the server parts them (sessions.js); test/dashboard/home-cards.test.js holds the two and the text to it
/**
 * @param {DashboardSession} session
 * @param {{ start: number, end: number }} span
 * @param {TimelineAxis} axis
 */
function quietGapsHtml(session, span, axis) {
  const active = session.activeSpans || [];
  return active.map(([, end], index) => ({ start: end, end: active[index + 1]?.[0] ?? span.end }))
    .filter(({ start, end }) => end - start >= QUIET_GAP_MS && end > axis.from)
    .map(({ start, end }) => `<i class="htl-gap" style="left:${pctText(axisPct(axis, start))};width:${pctText(axisPct(axis, end) - axisPct(axis, start))}" title="${escapeHtml(TEXT.home.quietGap)}"></i>`).join('');
}

let timelineCardIds = 0;
/** @type {(session: DashboardSession, axis: TimelineAxis, now: number, startedUnder: Map<string, DashboardSession[]>, parent?: DashboardSession | null) => string} */
function timelineRowHtml(session, axis, now, startedUnder, parent) {
  const activity = sessionActivity(session);
  const span = sessionSpanMs(session, now);
  const live = !isQuietSession(session);
  const cardId = `htl-card-${++timelineCardIds}`;
  const startAt = axisPct(axis, span.start), endAt = axisPct(axis, span.end);
  // the failures after the bar, or before it when the bar ends at the right edge
  const errAt = endAt > 94 ? `right:${pctText(100 - startAt)};padding:0 6px 0 0` : `left:${pctText(endAt)}`;
  const failed = session.failedCalls ? `<span class="htl-err" style="${errAt}" title="${escapeHtml(TEXT.home.timeline.failed(session.failedCalls))}">✕ ${session.failedCalls}</span>` : '';
  const end = live && activity !== 'yourTurn' ? `<i class="htl-end" style="left:${pctText(endAt)}"></i>` : '';
  const link = parent ? `<i class="htl-link" style="left:${pctText(startAt)}"></i>` : '';
  // the card sits under the row, by the bar's end; at the right half, it ends there
  const cardAt = endAt > 50 ? `right:calc((100% - var(--htl-label)) * ${((100 - endAt) / 100).toFixed(4)} + 8px)` : `left:calc(var(--htl-label) + (100% - var(--htl-label)) * ${(endAt / 100).toFixed(4)} + 8px)`;
  const row = `<li class="htl-row htl-sess act-${activity}${session.id === state.scope ? ' sel' : ''}${parent ? ' started' : ''}" data-item="${escapeHtml(session.id)}">`
    + `<button class="htl-open" type="button" data-home-session="${escapeHtml(session.id)}" aria-describedby="${cardId}">`
    + `<span class="htl-label">${parent ? '<span class="htl-from" aria-hidden="true">↳</span>' : ''}<span class="htl-dot"></span>`
    + `<span class="htl-name">${escapeHtml(homeSessionName(session))}</span>${leftRunningBadgeHtml(session, true)}<span class="htl-agent agent-${agentKey(session.agent)}">${escapeHtml(agentShortName(session.agent))}</span></span>`
    + `<span class="htl-track"><i class="htl-bar" style="${barStyle(axis, span.start, span.end)}"></i>${quietGapsHtml(session, span, axis)}${link}${end}${failed}</span>`
    + `</button>${timelineCardHtml(session, span, parent, cardId, cardAt)}</li>`;
  const children = (startedUnder.get(session.id) || []).map(child => timelineRowHtml(child, axis, now, startedUnder, session)).join('');
  return row + subagentRowHtml(session, axis, now) + children;
}

// the switch's labels: the whole range as long as it is (24 h, 7 d), or All; then the hours
/** @param {HomeSpan} span */
function spanLabel(span) {
  if (span !== 'all') return `${span} ${TEXT.units.h}`;
  const hours = state.rangeMs / HOUR_MS;
  if (!hours) return TEXT.home.timeline.all;
  return hours > 24 && hours % 24 === 0 ? `${hours / 24} ${TEXT.units.d}` : `${hours} ${TEXT.units.h}`;
}

// the Sessions section's tools, at the right of its heading: the span switch, then what each colour means
/** @param {DashboardSession[]} kept */
function homeTimelineToolsHtml(kept) {
  const current = currentHomeSpan(kept);
  const spans = `<span class="vseg htl-spans" role="group" aria-label="${escapeHtml(TEXT.home.timeline.span)}">${homeSpans().map(span =>
    `<button type="button" data-home-span="${span}" aria-pressed="${span === current}">${escapeHtml(spanLabel(span))}</button>`).join('')}</span>`;
  const legend = [['working', TEXT.sessionState.working], ['yourTurn', TEXT.sessionState.yourTurn], ['needsYou', TEXT.sessionState.needsYou],
    ['idle', TEXT.sessionState.idle], ['ended', TEXT.sessionState.ended], ['sub', TEXT.home.timeline.subagents]]
    .map(([key, text]) => `<span class="htl-key"><i class="htl-key-${key}"></i>${escapeHtml(text)}</span>`).join('');
  return `<span class="grow"></span>${spans}<span class="htl-legend">${legend}</span>`;
}

// Finished sessions are folded away, but for the newest few, until you ask for them; with a filter or a search on, all
// that match show.
const HOME_ENDED_SHOWN = 3;
let homeAllEndedShown = false;
/** @type {(shown: DashboardSession[]) => FoldedSessions} */
function foldEnded(shown) {
  if (homeAllEndedShown || filtersActive()) return { kept: shown, folded: 0 };
  const quiet = shown.filter(session => !isSessionRunning(session)).sort((a, b) => (b.last || '').localeCompare(a.last || ''));
  const folded = new Set(quiet.slice(HOME_ENDED_SHOWN));
  return { kept: shown.filter(session => !folded.has(session)), folded: folded.size };
}

// why no session shows: the range, the search or the filters, with a way out of each
/** @param {number} earlier how many match but are older than the range */
function noTimelineHtml(earlier) {
  const wider = earlier ? ` <button class="hreset" type="button" data-home-range>${escapeHtml(TEXT.home.timeline.earlier(earlier))}</button>` : '';
  return `<div class="cempty">${escapeHtml(whyNoSessions(earlier > 0) || TEXT.home.noSessions)}${wider}${homeResetHtml()}</div>`;
}

// the timeline of the sessions Home shows (homeViewHtml): projects, then their sessions in the order they started
/**
 * @param {FoldedSessions} sessions
 * @param {number} olderThanRange how many match but are older than the range
 */
function homeTimelineHtml({ kept: shown, folded }, olderThanRange) {
  if (!shown.length) return noTimelineHtml(olderThanRange);
  const now = Date.now();
  const axis = homeAxis(shown, now);
  const inView = shown.filter(session => sessionSpanMs(session, now).end >= axis.from);
  const earlier = shown.length - inView.length;
  const { top, startedUnder } = homeStartedTree(inView);
  const projects = projectTree(top);
  /**
   * @param {DashboardSession} a
   * @param {DashboardSession} b
   */
  const byStart = (a, b) => sessionSpanMs(a, now).start - sessionSpanMs(b, now).start;
  // a session with those nested under it, at every depth
  /** @param {DashboardSession} session */
  const withNested = session => [session, ...(startedUnder.get(session.id) || []).flatMap(withNested)];
  timelineCardIds = 0;
  const rows = projects.map(project => {
    const held = project.sessions.flatMap(withNested), shut = isProjectShut('sessions', project);
    const heading = `<li class="htl-row" data-item="${escapeHtml(`project ${project.path}`)}">${projectHeadingHtml('sessions', project, 'htl-proj', { count: held.length, needYou: shut ? sessionsNeedingYou(held).length : 0 })}</li>`;
    if (shut) return heading;
    return heading + [...project.sessions].sort(byStart).map(session => timelineRowHtml(session, axis, now, startedUnder, null)).join('');
  }).join('');
  const marks = axis.marks.map(mark => `<span style="left:${pctText(axisPct(axis, mark.at))}">${escapeHtml(mark.label)}</span>`).join('');
  const lines = axis.marks.map(mark => `<i style="left:${pctText(axisPct(axis, mark.at))}"></i>`).join('');
  const more = earlier ? `<button class="htl-earlier" type="button" data-home-span="all">${escapeHtml(TEXT.home.timeline.earlier(earlier))}</button>` : '';
  const ended = folded || homeAllEndedShown ? `<button class="htl-earlier htl-ended" type="button" data-home-ended aria-expanded="${homeAllEndedShown}">${escapeHtml(folded ? TEXT.home.endedMore(folded) : TEXT.collapse)}</button>` : '';
  return `<div class="htl"><div class="htl-axis"><span class="htl-label"></span>`
    + `<span class="htl-track">${marks}<b class="htl-now">${escapeHtml(TEXT.home.timeline.now)}</b></span></div>`
    + `<div class="htl-body"><div class="htl-grid" aria-hidden="true">${lines}<b class="htl-nowline"></b></div><ul class="htl-rows">${rows}</ul></div>${more}${ended}</div>`;
}
