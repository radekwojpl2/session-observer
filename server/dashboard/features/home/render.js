'use strict';
// Session Observer dashboard — Home: its header (how many agents run, wait on you, and sessions the range holds), what
// waits on you, then the live windows of the running agents (features/mission-control), the reports agents sent back,
// your pinned sessions, and when each session ran, as a timeline (home/timeline.js). A row opens its session.
const WAIT_TEXT_MAX = 300; // the server keeps no more of a wait's text (tracking/needs-you.js)
const WAITS_IN_FULL = 3;
const HOME_DOT = { needsYou: 'dot need', working: 'dot busy', yourTurn: 'dot on', idle: 'dot', inactive: 'dot', ended: 'dot' };
/** @type {Record<number, 'range1h' | 'range6h' | 'range24h' | 'range7d'>} */
const HOME_RANGE_TEXT = { 3600000: 'range1h', 21600000: 'range6h', 86400000: 'range24h', 604800000: 'range7d' };
const HOME_CHEVRON = { open: 'M3 6l5 5 5-5', shut: 'M6 3l5 5-5 5' };
const HOME_ALERT_SVG = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 4.5v4.5M8 11.5v.2"/><circle cx="8" cy="8" r="6.5"/></svg>';
const HOME_OPEN_SVG = `<svg class="hopen" viewBox="0 0 16 16" aria-hidden="true"><path d="${HOME_CHEVRON.shut}"/></svg>`;
// Reset filters, where the filters or the search leave nothing to show
const homeResetHtml = () => (filtersActive() ? ` <button class="hreset" type="button" data-home-reset>${escapeHtml(TEXT.resetFilters)}</button>` : '');
// the Home sections you collapsed ('needs', 'running', 'reports', 'pinned', 'sessions'), kept across visits;
// home/controls.js toggles them
/** @type {Set<string>} */
const homeCollapsed = new Set(String(storage.get(SETTING_KEYS.homeCollapsed, '')).split(',').filter(Boolean));
homeCollapsed.delete('needs'); // a new visit always starts with what needs you open
/** @type {Set<string>} */
let waitsWhenCollapsed = new Set(); // what waited when you collapsed Needs you: a new wait opens it again
/** @param {DashboardSession[]} sessions */
const waitKeysOf = sessions => new Set(sessions.flatMap(session => waitsOf(session).map(wait => alertWaitKey(session, wait))));

// every Home section opens the same way: a round chevron, its title in bold, how many it holds in grey, then what else
// it shows (extra, such as a "new" mark or the Picture | Text switch). Collapsed, it is one line on a tile, with a
// summary at the right. tile: the open section is a tile with its heading inside (else the heading sits above its tiles).
/**
 * @param {string} section
 * @param {string} className
 * @param {HomeSectionHead} options
 * @param {() => string} body
 */
function homeSectionHtml(section, className, { title, count, extra = '', summary = '', tile = true, hint = '' }, body) {
  const shut = homeCollapsed.has(section);
  const label = escapeHtml(shut ? TEXT.expand : TEXT.collapse);
  const chevron = `<button class="hsec-tog" type="button" data-home-collapse="${section}" aria-expanded="${!shut}" title="${label}" aria-label="${label}">`
    + `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${HOME_CHEVRON[shut ? 'shut' : 'open']}"/></svg></button>`;
  const heading = `<div class="home-heading"${hint ? ` title="${escapeHtml(hint)}"` : ''}>${chevron}<h3>${escapeHtml(title)}</h3><span class="hcount">${escapeHtml(String(count))}</span>`
    + (shut ? `<span class="hsummary">${escapeHtml(summary)}</span>` : extra) + '</div>';
  const kind = shut ? ' shut' : tile ? ' htile' : '';
  return `<section class="hsec ${className}${kind}" data-item="${section}">${heading}${shut ? '' : body()}</section>`;
}

// the projects you collapsed, by section ("running D:\git\shop"): in Running and in the timeline each on its own
const homeProjectsCollapsed = new Set(savedList(SETTING_KEYS.homeProjectsCollapsed, isString));
/**
 * @param {string} section
 * @param {string} path
 */
const homeProjectKey = (section, path) => `${section} ${path}`;
/**
 * @param {string} section
 * @param {Pick<HomeProject, 'path'>} project
 */
const isProjectShut = (section, project) => homeProjectsCollapsed.has(homeProjectKey(section, project.path));

// a project's heading, one button that collapses or expands it: its folder (and path, when another project has the same
// name), how many sessions it holds and, as the section asks, how many of them need you. summary: at the right, collapsed.
/**
 * @param {string} section
 * @param {HomeProject} project
 * @param {string} className
 * @param {{ count: number, needYou?: number, summary?: string }} options
 */
function projectHeadingHtml(section, project, className, { count, needYou = 0, summary = '' }) {
  const shut = isProjectShut(section, project);
  return `<button class="${className} proj-head" type="button" data-home-project="${escapeHtml(project.path)}" data-project-section="${section}" aria-expanded="${!shut}" title="${escapeHtml(project.path || project.name)}">`
    + `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="${HOME_CHEVRON[shut ? 'shut' : 'open']}"/></svg><b class="proj-name">${escapeHtml(project.name)}</b>`
    + (project.isTwin ? `<span class="proj-path">${escapeHtml(project.path)}</span>` : '') + `<span class="proj-count">${count}</span>`
    + (needYou ? `<span class="proj-need">${escapeHtml(TEXT.needYouCount(needYou))}</span>` : '')
    + (shut && summary ? `<span class="hsummary">${escapeHtml(summary)}</span>` : '') + '</button>';
}

/** @param {DashboardSession} session */
const homeSessionName = session => sessionName(session);
// the agent as a quiet grey pill, as the mockups' tiles and rows show it
/** @param {DashboardSession | undefined} session */
const homeAgentChip = session => `<span class="hchip">${escapeHtml(agentName(session?.agent))}</span>`;
/** @param {DashboardSession} session */
const openAttributes = session => `data-home-session="${escapeHtml(session.id)}" title="${escapeHtml(TEXT.home.open)}"`;

/** @param {SessionWait} wait */
function waitTitle(wait) {
  if (wait.kind === 'permission') return TEXT.home.permission(wait.tool ? toolDisplayName(wait.tool) : '');
  if (wait.kind === 'mcp') return TEXT.home.mcp(wait.tool || '');
  return TEXT.home.question;
}

// in which subagent a wait is, or ''
/** @param {SessionWait} wait */
const waitPlaceHtml = wait => (wait.agentType || wait.agentId != null ? ` · ${escapeHtml(TEXT.home.inSubagent(wait.agentType || ''))}` : '');

// The numbers at the top: how many running agents are in each state. A click shows only those, in Running and in the
// timeline, and a second click, Show all or Esc shows all again; the one for "needs you" goes to what waits. One nobody is in is off.
/** @type {HomeState[]} */
const HOME_STATES = ['needsYou', 'working', 'yourTurn', 'idle'];
/** @type {HomeState | ''} */
let homeState = '';
/** @param {SessionActivity} activity */
const countInState = activity => (activity === 'needsYou' ? [...state.sessions.values()] : homeSessions()).filter(session => sessionActivity(session) === activity).length;
const shownHomeState = () => (homeState && countInState(homeState) ? homeState : ''); // the last one left it: all show again
/** @param {DashboardSession} session */
const isInHomeState = session => !shownHomeState() || sessionActivity(session) === homeState;
function homeNumbersHtml() {
  return `<div class="hnums">${HOME_STATES.map(activity => {
    const count = countInState(activity), pressed = activity === 'needsYou' ? '' : ` aria-pressed="${shownHomeState() === activity}"`;
    const title = `${TEXT.home.stateHelp[activity]} ${activity === 'needsYou' ? TEXT.home.goToThem : TEXT.home.showOnly}`;
    return `<button class="hnum hnum-${activity}" type="button" title="${escapeHtml(title)}" data-home-state="${activity}"${pressed}${count ? '' : ' disabled'}><b>${count}</b><span>${escapeHtml(TEXT.sessionState[activity])}</span></button>`;
  }).join('')}${shownHomeState() ? `<button class="hreset" type="button" data-home-state-all aria-keyshortcuts="Escape">${escapeHtml(TEXT.home.showAllStates)}</button>` : ''}</div>`;
}

// one wait at the top of Home: what it asks, in which subagent and since when, then its command as code, or its question
/** @param {SessionWait} wait */
function bigWaitHtml(wait) {
  const text = wait.text ? escapeHtml(wait.text) + (wait.text.length >= WAIT_TEXT_MAX ? '…' : '') : '';
  return `<span class="hwait hwait-${escapeHtml(wait.kind)}"><span class="hwait-what">${escapeHtml(waitTitle(wait))}${waitPlaceHtml(wait)}${wait.since ? ` · ${escapeHtml(formatAgo(wait.since))}` : ''}</span>`
    + `${text ? `<span class="hwait-text${wait.kind === 'permission' ? ' mono' : ''}">${text}</span>` : ''}</span>`;
}

// one wait, under the session's name: what it asks, its command or question, in which subagent, since when. The text is
// all there, over as many lines as it needs, as you decide on it; "…" when the server cut it.
/** @param {SessionWait} wait */
function waitHtml(wait) {
  const text = wait.text ? `: <span class="mono">${escapeHtml(wait.text)}${wait.text.length >= WAIT_TEXT_MAX ? '…' : ''}</span>` : '';
  return `<div class="hwait hwait-${escapeHtml(wait.kind)}">${escapeHtml(waitTitle(wait))}${text}${waitPlaceHtml(wait)}`
    + `${wait.since ? ` · ${escapeHtml(formatAgo(wait.since))}` : ''}</div>`;
}

// the connection was lost: since when, and what to do. It stands over what waits, which may be answered by now.
function connectionLostHtml() {
  if (!state.connectionLostAt) return '';
  return `<section class="hsec hneeds hneeds-empty hneeds-lost" data-item="lost"><span class="hneed-icon">${HOME_ALERT_SVG}</span><span><b>${escapeHtml(TEXT.home.connectionLost(formatTime(state.connectionLostAt)))}</b> ${escapeHtml(TEXT.home.connectionHelp)}</span></section>`;
}
const homeLoadingHtml = () => `<section class="hsec hneeds hneeds-empty" data-item="loading"><span>${escapeHtml(TEXT.home.loading)}</span></section>`;

// nothing asks you anything; the agents that finished a turn wait too, so it says how many instead of "nothing needs you"
function allClearText() {
  const finished = countInState('yourTurn');
  return finished ? `${TEXT.home.noWaits} ${TEXT.home.finishedTurns(finished)}` : TEXT.home.allClear;
}

// one tile per session waiting on you, with everything it waits for: every loaded session, whatever the range, agent
// filter or search (as the header counts them), so a wait is never hidden
/** @param {DashboardSession[]} sessions */
function needsYouHtml(sessions) {
  const waiting = sessionsNeedingYou(sessions), maybe = maybeWaitingHtml(sessions.filter(isMaybeWaiting));
  if (homeCollapsed.has('needs') && [...waitKeysOf(waiting)].some(key => !waitsWhenCollapsed.has(key))) homeCollapsed.delete('needs');
  if (!waiting.length) {
    if (maybe) return maybe;
    // without its connection the page cannot know that nothing waits
    if (state.connectionLostAt) return '';
    if (!state.connected) return homeLoadingHtml();
    return `<section class="hsec hneeds hneeds-empty" data-item="clear"><span class="hclear-icon" aria-hidden="true">✓</span><span>${escapeHtml(allClearText())}</span></section>`;
  }
  const focusedByKey = longestWaitingWindow(); // its button shows the key
  // from the fourth wait on, a tile is one line of each thing, so the longest-waiting stay in view with the rest
  const tiles = waiting.map((session, index) => `<div class="hneed${index < WAITS_IN_FULL ? '' : ' compact'}" data-item="${escapeHtml(session.id)}">
      <button class="hneed-open" type="button" ${openAttributes(session)}>
        <b class="hneed-title">${escapeHtml(TEXT.home.waitingIn(agentShortName(session.agent), homeSessionName(session)))}</b>${waitProjectHtml(session)}
        ${session.needsYou.map(bigWaitHtml).join('')}
      </button>
      ${canFocusHere(session) ? `<button class="session-focus hneed-focus vbtn-primary" type="button" data-focus-session="${escapeHtml(session.id)}" title="${escapeHtml(TEXT.home.focusTitle)}"${session === focusedByKey ? ' aria-keyshortcuts="Shift+U"' : ''}>${iconSvg('focus')}${escapeHtml(TEXT.home.focus)}${session === focusedByKey ? '<kbd class="hkey" aria-hidden="true">⇧U</kbd>' : ''}</button>` : `<span class="hneed-side"><button class="hneed-focus vbtn-primary" type="button" ${openAttributes(session)}>${escapeHtml(TEXT.home.open)}</button><span class="hneed-nowin">${escapeHtml(TEXT.home.noWindow)}</span></span>`}
      ${focusFailureHtml(session, 'view')}
    </div>`).join('');
  return homeSectionHtml('needs', 'hneeds on', { title: TEXT.home.needsYou, count: waiting.length, tile: false, summary: waiting.map(homeSessionName).join(' · '),
    extra: `<kbd class="hkey" title="${escapeHtml(TEXT.shortcuts.needsYouSession)}">u</kbd>` },
    () => `<div class="hneeds-list">${tiles}</div>`) + maybe;
}

// the folder of a waiting session, beside its name
/** @param {DashboardSession} session */
const waitProjectHtml = session => (session.cwd ? `<span class="hneed-project" title="${escapeHtml(session.cwd)}">${escapeHtml(baseName(session.cwd) || session.cwd)}</span>` : '');

// sessions that asked you something and went quiet, whose agent may or may not be open: one quiet line each
/** @param {DashboardSession[]} sessions */
function maybeWaitingHtml(sessions) {
  if (!sessions.length) return '';
  const rows = sessions.sort((a, b) => (b.last || '').localeCompare(a.last || '')).map(session => `<button class="hmaybe" type="button" data-item="${escapeHtml(session.id)}" ${openAttributes(session)}>
      <span>${escapeHtml(TEXT.home.mayWait(homeSessionName(session)))}</span>${waitProjectHtml(session)}<span class="hmaybe-when">${escapeHtml(formatAgo(session.last || ''))}</span>${HOME_OPEN_SVG}</button>`).join('');
  return `<section class="hsec hmaybes" data-item="maybe">${rows}</section>`;
}

// a pinned session's row: its state, name and agent, then its turns, when it was last active and its project
/** @param {DashboardSession} session */
function sessionRowHtml(session) {
  const activity = sessionActivity(session);
  const lastTool = activity === 'working' && session.lastTool
    ? `<span class="muted mono hlast">${escapeHtml(toolDisplayName(session.lastTool.name))} ${escapeHtml(shorten(session.lastTool.arg, 60))}</span>` : '';
  const name = homeSessionName(session);
  const project = session.cwd ? `<span class="hpath" title="${escapeHtml(session.cwd)}">· ${escapeHtml(baseName(session.cwd) || session.cwd)}</span>` : '';
  return `<li class="hsess act-${activity} ${session.id === state.scope ? 'sel' : ''} ${canFocusHere(session) ? 'can-focus' : ''}" data-item="${escapeHtml(session.id)}">
      <button class="hsess-main" type="button" ${openAttributes(session)}><span class="${HOME_DOT[activity]}"></span>
        <span class="hname" title="${escapeHtml(name)}">${escapeHtml(name)}</span>
        <span class="hsess-meta">${escapeHtml(countOf(session.turns || 0, 'turn'))}${session.last ? ` · ${escapeHtml(formatAgo(session.last))}` : ''}${project}${lastTool}</span>
        ${leftRunningBadgeHtml(session)}${homeAgentChip(session)}<span class="hstate">${escapeHtml(TEXT.sessionState[activity])}</span></button>
      ${sessionPinHtml(session, 'home-session-pin')}
      ${sessionFocusHtml(session, 'home-session-focus')}${focusFailureHtml(session, 'pin')}</li>`;
}

// The reports agents sent back (features/analyze), newest first: each opens in the Analyze view. Only sessions the
// dashboard holds; the rest of the list opens on request.
const HOME_REPORTS_SHOWN = 5;
let homeAllReportsShown = false;

// one report: what it covers, its session, its agent, a mark while it is unopened, and when it came
/** @param {SessionAnalyzeReport} report */
function homeReportRowHtml(report) {
  const session = /** @type {DashboardSession} */ (state.sessions.get(report.sessionId)); // only the reports of loaded sessions are listed
  const name = homeSessionName(session);
  return `<li class="hrep-item" data-item="${escapeHtml(`${report.kind} ${report.sessionId}`)}"><button class="hrep" type="button" data-home-report="${escapeHtml(report.sessionId)}" data-report-kind="${escapeHtml(report.kind)}" title="${escapeHtml(TEXT.analyze.reportOpen)}">
      <b class="hrep-kind">${escapeHtml(reportKindText(report.kind))}</b><span class="hrep-session" title="${escapeHtml(name)}">${escapeHtml(name)}</span>${homeAgentChip(session)}
      <span class="hrep-new">${isReportNew(report.sessionId, report) ? escapeHtml(TEXT.analyze.reportNew) : ''}</span>
      <span class="hrep-when" title="${escapeHtml(formatTime(report.savedAt))}">${escapeHtml(formatAgo(report.savedAt))}</span></button>
      <button class="rep-remove" type="button" data-remove-report="${escapeHtml(report.sessionId)}" data-report-kind="${escapeHtml(report.kind)}" title="${escapeHtml(TEXT.analyze.reportRemove)}" aria-label="${escapeHtml(TEXT.analyze.reportRemove)}">×</button></li>`;
}

function homeReportsHtml() {
  if (!isViewShown('analyze')) return '';
  if (allReports.list === null) fetchAllReports();
  const reports = (allReports.list || []).filter(report => state.sessions.has(report.sessionId));
  if (!reports.length) return '';
  const rest = reports.slice(HOME_REPORTS_SHOWN);
  const more = rest.length
    ? `<li class="hmore" data-item="more"><details data-home-reports${homeAllReportsShown ? ' open' : ''}><summary>${escapeHtml(TEXT.home.more(rest.length))}</summary><ul class="hreps">${rest.map(homeReportRowHtml).join('')}</ul></details></li>` : '';
  const unopened = reports.filter(report => isReportNew(report.sessionId, report)).length;
  const extra = unopened ? `<span class="hnew">${escapeHtml(TEXT.analyze.newCount(unopened))}</span>` : '';
  const newest = reports[0];
  const summary = TEXT.home.newest(homeSessionName(/** @type {DashboardSession} */ (state.sessions.get(newest.sessionId))), formatAgo(newest.savedAt));
  return homeSectionHtml('reports', 'hreports', { title: TEXT.analyze.reportsTitle, count: reports.length, extra, summary },
    () => `<ul class="hreps">${reports.slice(0, HOME_REPORTS_SHOWN).map(homeReportRowHtml).join('')}${more}</ul>`);
}

// the view's header on the band: "Home", how many agents run and how many sessions the range holds, then the numbers
// (every loaded session, as the Needs you section counts them; Running says "2 of 3" when it shows fewer)
/**
 * @param {number} shownCount
 * @param {number} allCount
 */
function homeHeaderHtml(shownCount, allCount) {
  const running = runningSessions().length;
  const rangeKey = HOME_RANGE_TEXT[state.rangeMs];
  const agents = running ? TEXT.home.running(running) : TEXT.home.noneRunning;
  const sessions = filtersActive() ? TEXT.home.matching(shownCount, allCount) : rangeKey ? TEXT.home.sessionsIn(shownCount, TEXT[rangeKey]) : TEXT.home.sessionsAll(shownCount);
  return `<header class="vhead"><div class="vhead-main"><h2 class="vhead-title">${escapeHtml(TEXT.views.home)}</h2>`
    + `<div class="vhead-sub">${escapeHtml(agents)} · ${escapeHtml(sessions)}${state.frozen ? ` · ${escapeHtml(TEXT.home.frozenNote)}` : ''}</div>${homeNumbersHtml()}</div></header>`;
}

// running: Home's Running section (runningTilesHtml), which app/views.js passes in
function homeViewHtml(running = '') {
  if (!state.sessionsLoaded) {
    return `<div class="home"><header class="vhead"><div class="vhead-main"><h2 class="vhead-title">${escapeHtml(TEXT.views.home)}</h2></div></header><div class="home-body">${connectionLostHtml() || homeLoadingHtml()}</div></div>`;
  }
  if (!state.sessions.size && !state.history.olderDays) { // the first run
    return `<div class="home"><header class="vhead"><div class="vhead-main"><h2 class="vhead-title">${escapeHtml(TEXT.views.home)}</h2></div></header><div class="home-body">${connectionLostHtml()}<section class="hsec hneeds hneeds-empty" data-item="first"><span>${escapeHtml(TEXT.home.firstRun)}</span></section></div></div>`;
  }
  const matching = homeMatchingSessions();
  const cutoff = rangeCutoffIso();
  /** @param {DashboardSession} session */
  const isInRange = session => !cutoff || (session.last || '') >= cutoff;
  const shown = matching.filter(isInRange), inState = shown.filter(isInHomeState);
  const pinned = matching.filter(session => session.pinned).sort(byActivityThenRecent);
  const pins = pinned.length
    ? homeSectionHtml('pinned', 'hpins', { title: TEXT.home.pinned, count: pinned.length, summary: pinned.map(homeSessionName).join(' · ') },
      () => `<ul class="htree">${pinned.map(session => sessionRowHtml(session)).join('')}</ul>`) : '';
  const sessions = homeSectionHtml('sessions', 'hsessions', {
    title: TEXT.sessions, count: inState.length < shown.length ? TEXT.home.partOf(inState.length, shown.length) : shown.length, summary: TEXT.home.timeline.hint,
    extra: shown.length ? `<span class="hhint">· ${escapeHtml(TEXT.home.timeline.hint)}</span>${homeTimelineToolsHtml(inState)}` : '',
  }, () => homeTimelineHtml(inState));
  return `<div class="home${state.connectionLostAt ? ' lost' : ''}">${homeHeaderHtml(shown.length, homeSessions().filter(isInRange).length)}<div class="home-body">${connectionLostHtml()}${needsYouHtml([...state.sessions.values()])}${running}${homeReportsHtml()}${pins}${sessions}</div></div>`;
}
