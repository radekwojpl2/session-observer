'use strict';
// Session Observer dashboard — the Running section of Home (features/mission-control): a live picture of the window each running agent
// works in, as a virtual machine manager shows its machines, or the text its terminal shows. A tile brings that window to the front
// (Focus); a session's name opens it on its Route. Pictures and text are not in the HTML: features/mission-control/controls.js
// fetches them and puts them in (data-live), so a redraw of Home leaves them as they are.
//   With a model on, Summary shows each running agent as a card in place of its window (summary-card.js).
//   Cards, the first choice, shows what each agent does now, with no window (activity-card.js).
const SCREEN_MODES = ['cards', 'picture', 'text', 'summary'];

// the running sessions whose window the server can picture, as Home filters them (agent, search); none in a dashboard
// opened from another machine, as the server pictures windows only for its own
const picturedSessions = () => (isRemoteDashboard() ? [] : homeMatchingSessions().filter(session => session.canPicture));

// whether this page can show windows at all: not from another machine, and not on Linux; null: the server did not say yet
const canPictureHere = () => (isRemoteDashboard() ? false : state.canPictureWindows);

// the mode the tiles show. Summary needs a model: with it off, the choice is kept and pictures show. Where no window can
// ever be shown, Summary shows with a model on and Cards without one, whatever the choice.
function shownScreenMode() {
  const modelUnknown = !modelConnectionView.answer; // the page just opened: the choice stands until the server answers
  if (screenMode === 'summary') return isModelOn() || modelUnknown ? 'summary' : 'picture';
  if (canPictureHere() === false) return isModelOn() ? 'summary' : 'cards';
  return screenMode;
}

/** @type {(a: DashboardSession, b: DashboardSession) => number} */
const byStartedFirst = (a, b) => (a.started || '').localeCompare(b.started || '');

// the sessions with a tile, what needs you first: in Summary every running one, as a card needs no window. In Cards all
// but those that wait on you, as they stand above, by project, so none moves when an agent changes its state.
function missionControlSessions() {
  if (shownScreenMode() === 'cards') {
    const running = homeMatchingSessions().filter(session => isSessionRunning(session) && !waitsOf(session).length && isInHomeState(session));
    return projectTree(running).flatMap(project => project.sessions.sort(byStartedFirst));
  }
  const shown = shownScreenMode() === 'summary' ? homeMatchingSessions().filter(isSessionRunning) : picturedSessions();
  return shown.sort(byNeedsYouThenStart);
}

// a tile's state; an idle agent's with the time since its last event: "idle · 2h"
/**
 * @param {DashboardSession} session
 * @param {SessionActivity} activity
 */
function tileStateText(session, activity) {
  const text = TEXT.sessionState[activity];
  return activity === 'idle' && session.last ? `${text} · ${formatAge(Date.now() - Date.parse(session.last))}` : text;
}

// one quiet line of facts under a tile's heading: how full the context is (a badge: green, amber from 50%, red from 80%), the last event,
// the turns; before them all the failed tool calls. What is not known has no fact; an idle agent's time is in its state. A narrow
// tile drops the last ones (dashboard.css), so what matters most comes first.
const CONTEXT_WARN_PCT = 80, CONTEXT_MID_PCT = 50;
/** @param {number} pct */
const contextLevel = pct => (pct >= CONTEXT_WARN_PCT ? 'warn' : pct >= CONTEXT_MID_PCT ? 'mid' : 'ok');
/**
 * @param {DashboardSession} session
 * @param {SessionActivity} activity
 */
function tileFactsHtml(session, activity) {
  /** @type {string[]} */
  const facts = [];
  if (session.failedCalls) facts.push(`<span class="err" title="${escapeHtml(TEXT.home.timeline.failed(session.failedCalls))}">✕ ${session.failedCalls}</span>`);
  if (session.context) {
    const pct = Math.round(session.context.pct * 100);
    facts.push(`<span class="mc-ctx ${contextLevel(pct)}" title="${escapeHtml(TEXT.ctxWindow)}">${escapeHtml(TEXT.ctxShort)} ${pct}%</span>`);
  }
  if (session.last && activity !== 'idle') facts.push(`<span>${escapeHtml(formatAgoByMinute(session.last))}</span>`);
  if (session.turns) facts.push(`<span>${escapeHtml(countOf(session.turns, 'turn'))}</span>`);
  return facts.length ? `<p class="mc-facts">${facts.join(' ')}</p>` : '';
}

// the agent's window, as its picture or its text: a button that brings it to the front
/** @param {DashboardSession} session */
function windowTileHtml(session) {
  const name = homeSessionName(session), id = escapeHtml(session.id);
  return `<button class="mc-shot" type="button" data-focus-session="${id}" title="${escapeHtml(TEXT.home.focusTitle)}" aria-label="${escapeHtml(TEXT.missionControl.focus(name))}">
        <img data-live data-screen-picture="${id}" alt=""><pre class="mc-text" data-live data-screen-text="${id}" hidden></pre>
        <span class="mc-note" data-live data-screen-note="${id}">${escapeHtml(TEXT.missionControl.loading)}</span><span class="mc-shared" data-live data-screen-shared="${id}" hidden></span>
        <span class="mc-focus">${iconSvg('focus')}${escapeHtml(TEXT.home.focus)}</span></button>`;
}

/** @param {DashboardSession} session */
function screenTileHtml(session) {
  const activity = sessionActivity(session), name = homeSessionName(session), id = escapeHtml(session.id);
  const quiet = cardQuietHtml(session, activity); // in place of the time since its last event
  return `<li class="mc-tile act-${activity}" data-item="${id}">
      <div class="mc-head" title="${escapeHtml(session.cwd || '')}"><span class="${HOME_DOT[activity]}"></span>
        <button class="mc-name" type="button" ${openAttributes(session)}><span class="hname">${escapeHtml(name)}</span></button>${homeAgentChip(session)}
        <span class="mc-state">${escapeHtml(tileStateText(session, activity))}</span></div>${quiet}${tileFactsHtml(session, quiet ? 'idle' : activity)}${shownScreenMode() === 'summary' ? summaryTileHtml(session) : summaryLineHtml(session) + windowTileHtml(session)}${focusFailureHtml(session, 'view')}</li>`;
}

// Picture | Text, and Summary while a model is on: how every tile shows its agent, at the right of the section's
// heading; none where no window can ever be shown, as only cards show there
function screenModeSwitchHtml() {
  if (canPictureHere() === false) return '';
  const shown = shownScreenMode(), modes = SCREEN_MODES.filter(mode => mode !== 'summary' || isModelOn() || shown === 'summary');
  return `<span class="grow"></span><span class="mc-mode-label">${escapeHtml(TEXT.missionControl.modeLabel)}</span>`
    + `<span class="vseg mc-mode" role="group" aria-label="${escapeHtml(TEXT.missionControl.modeLabel)}">${modes.map(mode =>
    `<button type="button" data-screen-mode="${mode}" class="${shown === mode ? 'cur' : ''}" aria-pressed="${shown === mode}">${escapeHtml(mode === 'summary' ? TEXT.summaries.title : /** @type {Record<string, string>} */ (TEXT.missionControl.mode)[mode])}</button>`).join('')}</span>`;
}

// the text of a console as HTML: runs of text in the console's 16 colors (t-f<foreground> t-b<background>), and its
// cursor. screen: { cols, rows, cursor: [character, row] | null, lines: [[[text, colors], …], …] } (GET /api/sessions/<id>/text)
/** @param {ScreenText} screen */
function screenTextHtml(screen) {
  const [cursorX, cursorY] = screen.cursor || [-1, -1];
  /**
   * @param {string} text
   * @param {number} colors
   * @param {string} [extra]
   */
  const runHtml = (text, colors, extra = '') => {
    const foreground = colors & 15, background = colors >> 4;
    const classes = [foreground !== 7 && `t-f${foreground}`, background !== 0 && `t-b${background}`, extra].filter(Boolean).join(' ');
    return classes ? `<span class="${classes}">${escapeHtml(text)}</span>` : escapeHtml(text);
  };
  return (screen.lines || []).map((runs, y) => {
    let x = 0;
    return runs.map(([text, colors]) => {
      const start = x, chars = [...text];
      x += chars.length;
      if (y !== cursorY || cursorX < start || cursorX >= x) return runHtml(text, colors);
      const at = cursorX - start;
      return runHtml(chars.slice(0, at).join(''), colors) + runHtml(chars[at], colors, 't-cur') + runHtml(chars.slice(at + 1).join(''), colors);
    }).join('').replace(/\s+$/, '');
  }).join('\n');
}

// a project in Running: its heading over its tiles, what needs you first; collapsed, one line and no tiles, so no
// picture is fetched. --tiles: how many columns it may take, so small projects share a row (dashboard.css)
/** @param {HomeProject} project */
function runningProjectHtml(project) {
  const shut = isProjectShut('running', project);
  const heading = projectHeadingHtml('running', project, 'mc-proj-head', {
    count: project.sessions.length, needYou: sessionsNeedingYou(project.sessions).length, summary: project.sessions.map(homeSessionName).join(' · '),
  });
  return `<section class="mc-proj${shut ? ' shut' : ''}" data-item="${escapeHtml(project.path)}" style="--tiles:${project.sessions.length}">${heading}`
    + `${shut ? '' : `<ul class="mc-grid">${project.sessions.map(screenTileHtml).join('')}</ul>`}</section>`;
}

// Home's Running section (app/views.js puts it in homeViewHtml), by project: none when no agent runs; collapsed, it shows no tiles, so no picture is fetched
function runningTilesHtml() {
  const mode = shownScreenMode(), cards = mode === 'cards';
  const hint = cards ? TEXT.missionControl.introCards : mode === 'summary' ? TEXT.missionControl.introSummary : TEXT.missionControl.intro;
  const shown = missionControlSessions(), running = runningSessions().filter(session => !cards || !waitsOf(session).length).length;
  if (!shown.length && !running) return '';
  // a filter, the search or an agent with no window to show leaves some out: "2 of 3", or all: "0 of 3"
  return homeSectionHtml('running', 'mc-running', {
    title: TEXT.missionControl.running, count: shown.length < running ? TEXT.home.partOf(shown.length, running) : shown.length, extra: screenModeSwitchHtml(), tile: false, hint,
    summary: shown.map(homeSessionName).join(' · '),
  }, () => (shown.length && cards ? `<ul class="ac-grid">${shown.map(activityCardHtml).join('')}</ul>` : shown.length ? `<div class="mc-projects"><div class="mc-proj-grid">${projectTree(shown).map(runningProjectHtml).join('')}</div></div>`
    : `<p class="mc-none">${escapeHtml(cards ? TEXT.missionControl.allHidden(running) : TEXT.missionControl.noneShown)}${homeResetHtml()}</p>`));
}
