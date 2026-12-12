'use strict';
// Session Observer dashboard — Home: what waits on you, on top, then the live windows of
// the running agents (features/mission-control), then every agent as a tree: project folder → session
// → its subagents, and the agent sessions it started (Claude Code running Codex, or Codex Claude Code). A row opens its
// session.
const WAIT_TEXT_MAX = 160;
const SUBAGENT_DESCRIPTION_MAX = 90;
const HOME_DOT = { needsYou: 'dot need', working: 'dot busy', yourTurn: 'dot on', inactive: 'dot', ended: 'dot' };
const homePastShown = new Map(); // project → whether you opened (true) or closed (false) its past sessions
// the Home sections you collapsed ('running', 'reports', 'pinned', 'sessions'), kept across visits; home/controls.js
// toggles them
const homeCollapsed = new Set(String(storage.get(SETTING_KEYS.homeCollapsed, '')).split(',').filter(Boolean));

// every Home section opens the same way: a collapse chevron, its title, how many it holds, then what else it shows
// (extra, such as a "new" mark or the Picture | Text switch), which a collapsed section leaves out
function homeSectionHtml(section, className, { title, count, extra = '' }, body) {
  const shut = homeCollapsed.has(section);
  const label = escapeHtml(shut ? TEXT.expand : TEXT.collapse);
  return `<section class="hsec ${className}${shut ? ' shut' : ''}"><div class="home-heading">`
    + `<button class="hsec-tog" type="button" data-home-collapse="${section}" aria-expanded="${!shut}" title="${label}" aria-label="${label}"></button>`
    + `<h2>${escapeHtml(title)}</h2><span class="hcount">${count}</span>${shut ? '' : extra}</div>${shut ? '' : body()}</section>`;
}

const homeSessionName = session => sessionName(session);
const homeAgentTag = session => `<span class="agent-tag agent-${agentKey(session.agent)}">${escapeHtml(agentName(session.agent))}</span>`;
const openAttributes = session => `data-home-session="${escapeHtml(session.id)}" title="${escapeHtml(TEXT.home.open)}"`;

function waitTitle(wait) {
  if (wait.kind === 'permission') return TEXT.home.permission(wait.tool ? toolDisplayName(wait.tool) : '');
  if (wait.kind === 'mcp') return TEXT.home.mcp(wait.tool || '');
  return TEXT.home.question;
}

function waitHtml(wait) {
  const where = wait.agentType || wait.agentId != null ? ` <span class="muted">· ${escapeHtml(TEXT.home.inSubagent(wait.agentType || ''))}</span>` : '';
  return `<div class="hwait hwait-${escapeHtml(wait.kind)}">${iconSvg('you')}<b>${escapeHtml(waitTitle(wait))}</b>${where}`
    + `<span class="grow"></span><span class="muted">${wait.since ? escapeHtml(formatAgo(wait.since)) : ''}</span>`
    + (wait.text ? `<div class="hwait-text mono">${escapeHtml(shorten(wait.text, WAIT_TEXT_MAX))}</div>` : '') + '</div>';
}

// one card per session waiting on you, with everything it waits for: every loaded session, whatever the range, agent
// filter or search (as the header counts them), so a wait is never hidden
function needsYouHtml(sessions) {
  const waiting = sessionsNeedingYou(sessions);
  if (!waiting.length) {
    return `<section class="hsec hneeds hneeds-empty"><span class="hclear-icon" aria-hidden="true">✓</span><span class="muted">${escapeHtml(TEXT.home.allClear)}</span></section>`;
  }
  const cards = waiting.map(session => `<div class="hneed">
      <button class="hneed-open" type="button" ${openAttributes(session)}>
        <div class="hrow"><span class="dot need"></span><b class="hname">${escapeHtml(homeSessionName(session))}</b>${homeAgentTag(session)}<span class="muted hpath">${escapeHtml(baseName(session.cwd) || '')}</span></div>
        ${session.needsYou.map(waitHtml).join('')}
      </button>
      ${sessionFocusHtml(session, 'hneed-focus', true)}
    </div>`).join('');
  return `<section class="hsec hneeds on"><h3>${iconSvg('you')} ${escapeHtml(TEXT.home.needsYou)} <span class="hcount warn">${waiting.length}</span></h3>${cards}</section>`;
}

function subagentRowHtml(subagent) {
  const running = !subagent.ended;
  const duration = subagent.started ? formatDuration(Date.parse(subagent.ended || new Date().toISOString()) - Date.parse(subagent.started)) : '';
  return `<li class="hsub"><span class="dot ${running ? 'busy' : ''}"></span>${iconSvg('agents')}<b>${escapeHtml(subagent.type || TEXT.subagentLc)}</b>`
    + `<span class="muted">${escapeHtml(shorten(subagent.description || '', SUBAGENT_DESCRIPTION_MAX))}</span><span class="grow"></span>`
    + `<span class="muted">${escapeHtml(running ? TEXT.sessionState.working : TEXT.home.done)}${duration ? ' · ' + escapeHtml(duration) : ''}</span></li>`;
}

// a session's row, with the agent sessions it started that nest under it (homeStartedTree) and its subagents
function sessionRowHtml(session, startedUnder) {
  const compact = !startedUnder;
  const activity = sessionActivity(session);
  const lastTool = activity === 'working' && session.lastTool
    ? `<span class="muted mono hlast">${escapeHtml(toolDisplayName(session.lastTool.name))} ${escapeHtml(shorten(session.lastTool.arg, 60))}</span>` : '';
  let children = '';
  if (startedUnder) {
    const { subagents, folded } = shownSubagents(session);
    children = (startedUnder.get(session.id) || []).map(child => sessionRowHtml(child, startedUnder)).join('')
      + subagents.map(subagentRowHtml).join('')
      + (folded ? `<li class="hsub muted">${escapeHtml(TEXT.home.more(folded))}</li>` : '');
  }
  const name = homeSessionName(session);
  const project = compact && session.cwd ? `<span class="hpath" title="${escapeHtml(session.cwd)}">· ${escapeHtml(baseName(session.cwd) || session.cwd)}</span>` : '';
  return `<li class="hsess act-${activity} ${session.id === state.scope ? 'sel' : ''} ${canFocusHere(session) ? 'can-focus' : ''}">
      <button class="hsess-main" type="button" ${openAttributes(session)}><span class="${HOME_DOT[activity]}"></span>
        <span class="hsess-content"><span class="hsess-title"><span class="hname" title="${escapeHtml(name)}">${escapeHtml(name)}</span>${homeAgentTag(session)}<span class="hstate">${escapeHtml(TEXT.sessionState[activity])}</span></span>
        <span class="hsess-meta">${escapeHtml(countOf(session.turns || 0, 'turn'))}${session.last ? ` · ${escapeHtml(formatAgo(session.last))}` : ''}${project}${lastTool}</span></span></button>
      ${sessionPinHtml(session, 'home-session-pin')}
      ${sessionFocusHtml(session, 'home-session-focus')}
      ${compact ? '' : `<button class="home-session-delete" type="button" data-delete-session="${escapeHtml(session.id)}" title="${escapeHtml(TEXT.deleteSessionTitle)}" aria-label="${escapeHtml(TEXT.deleteSessionTitle)}">×</button>`}
      ${children ? `<ul>${children}</ul>` : ''}</li>`;
}

function projectHtml(project, startedUnder) {
  const name = baseName(project.path) || project.path || '?';
  const current = project.sessions.filter(session => !isPastSession(session));
  const past = project.sessions.filter(isPastSession);
  const projectId = projectKey(project.path);
  // open when you opened it, or, unless you closed it, while a search runs or it holds the selected session
  const shown = homePastShown.get(projectId) ?? (!!state.searchText || past.some(session => session.id === state.scope));
  const openPast = shown ? ' open' : '';
  const archived = past.length
    ? `<li class="harchive hmore"><details data-home-project="${escapeHtml(projectId)}"${openPast}><summary>${escapeHtml(TEXT.home.more(past.length))}</summary><ul>${past.map(session => sessionRowHtml(session, startedUnder)).join('')}</ul></details></li>`
    : '';
  return `<li class="hproj"><div class="hrow">${iconSvg('files')}<b>${escapeHtml(name)}</b><span class="muted mono hpath" title="${escapeHtml(project.path)}">${escapeHtml(project.path)}</span></div>
    <ul>${current.map(session => sessionRowHtml(session, startedUnder)).join('')}${archived}</ul></li>`;
}

// The reports agents sent back (features/analyze), newest first: each opens in the Analyze view. Only sessions the
// dashboard holds; the rest of the list opens on request. None while Analyze is hidden in Settings → Views (app/views.js).
const HOME_REPORTS_SHOWN = 5;
let homeAllReportsShown = false;

// one report: what it covers, then its session, a mark while it is unopened, and when it came
function homeReportRowHtml(report) {
  const session = state.sessions.get(report.sessionId);
  const name = homeSessionName(session);
  return `<li class="hrep-item"><button class="hrep" type="button" data-home-report="${escapeHtml(report.sessionId)}" data-report-kind="${escapeHtml(report.kind)}" title="${escapeHtml(TEXT.analyze.reportOpen)}">
      <b class="hrep-kind">${escapeHtml(reportKindText(report.kind))}</b><span class="hrep-session" title="${escapeHtml(name)}">${escapeHtml(name)}</span>${homeAgentTag(session)}
      ${isReportNew(report.sessionId, report) ? newPillHtml() : ''}<span class="grow"></span>
      <span class="muted hrep-when" title="${escapeHtml(formatTime(report.savedAt))}">${escapeHtml(formatAgo(report.savedAt))}</span><span class="anopen">→</span></button>
      <button class="rep-remove" type="button" data-remove-report="${escapeHtml(report.sessionId)}" data-report-kind="${escapeHtml(report.kind)}" title="${escapeHtml(TEXT.analyze.reportRemove)}" aria-label="${escapeHtml(TEXT.analyze.reportRemove)}">×</button></li>`;
}

function homeReportsHtml() {
  if (!isViewShown('analyze')) return '';
  if (allReports.list === null) fetchAllReports();
  const reports = (allReports.list || []).filter(report => state.sessions.has(report.sessionId));
  if (!reports.length) return '';
  const rest = reports.slice(HOME_REPORTS_SHOWN);
  const more = rest.length
    ? `<li class="hmore"><details data-home-reports${homeAllReportsShown ? ' open' : ''}><summary>${escapeHtml(TEXT.home.more(rest.length))}</summary><ul class="hreps">${rest.map(homeReportRowHtml).join('')}</ul></details></li>` : '';
  const unopened = reports.filter(report => isReportNew(report.sessionId, report)).length;
  const extra = unopened ? `<span class="newpill">${escapeHtml(TEXT.analyze.newCount(unopened))}</span>` : '';
  return homeSectionHtml('reports', 'hreports', { title: TEXT.analyze.reportsTitle, count: reports.length, extra },
    () => `<ul class="hreps">${reports.slice(0, HOME_REPORTS_SHOWN).map(homeReportRowHtml).join('')}${more}</ul>`);
}

// running: Home's Running section (runningTilesHtml), which app/views.js passes in
function homeViewHtml(running = '') {
  const matching = homeMatchingSessions();
  const cutoff = rangeCutoffIso();
  const shown = matching.filter(session => !cutoff || (session.last || '') >= cutoff);
  const pinned = matching.filter(session => session.pinned).sort(byActivityThenRecent);
  const pins = pinned.length
    ? homeSectionHtml('pinned', 'hpins', { title: TEXT.home.pinned, count: pinned.length },
      () => `<ul class="htree">${pinned.map(session => sessionRowHtml(session)).join('')}</ul>`) : '';
  // a session started by another one Home shows sits under it, not at the top of its project
  const tree = () => {
    const { top, startedUnder } = homeStartedTree(shown);
    return top.length ? `<ul class="htree">${projectTree(top).map(project => projectHtml(project, startedUnder)).join('')}</ul>`
      : `<div class="cempty">${escapeHtml(TEXT.home.noSessions)}</div>`;
  };
  const sessions = homeSectionHtml('sessions', 'hsessions', { title: TEXT.sessions, count: shown.length }, tree);
  return `<div class="home">${needsYouHtml([...state.sessions.values()])}${running}${homeReportsHtml()}${pins}${sessions}</div>`;
}
