'use strict';
// Session Observer dashboard — Analyze view, its data: the selected session's JSON export (/api/export,
// docs/export.md) read with &turns=0, so its totals and compactions without its timeline, and the prompts that hand the
// export to an agent. The prompts are in English whatever the page's language: they are for the agent to read.
/** @type {AnalyzeView} */
const analyzeView = {
  sessionId: null, version: null, fetchedAt: 0, loading: false,
  data: null, error: null, // the export's session fields (turns, toolCalls, failures, costUsd, eventCount, compactions)
  html: '', renderKey: '',
};
// the compaction and the turn the prompts name, for the session they were picked in
/** @type {{ sessionId: string | null, compaction: number, turn: number | null }} */
let analyzeChoice = { sessionId: null, compaction: 1, turn: null };
const ANALYZE_REFETCH_MS = 5000;
// a session that dropped its oldest events is exported from its log files, by a process of its own: read it less often
const ANALYZE_LOG_REFETCH_MS = 60000;

// the session the view shows: the selected one, or the only one there is
function analyzeSessionId() {
  if (state.scope !== ALL_SESSIONS) return state.scope;
  return state.sessions.size === 1 ? [...state.sessions.keys()][0] : null;
}

/** @param {string} sessionId @param {string} version */
function fetchAnalyzeSummary(sessionId, version) {
  if (analyzeView.loading) return;
  analyzeView.loading = true;
  /** @param {Partial<AnalyzeView>} fields */
  const loaded = fields => Object.assign(analyzeView, { sessionId, version, fetchedAt: Date.now(), renderKey: '', ...fields });
  fetch(exportPath(sessionId, '&turns=0'))
    .then(response => response.json())
    .then(answer => {
      const data = /** @type {AnalyzedSession & { error?: string }} */ (answer);
      loaded({ data: data.error ? null : data, error: data.error || null });
    })
    .catch(error => loaded({ data: null, error: String(error.message || error) }))
    .finally(() => { analyzeView.loading = false; viewNeedsDrawing = true; });
}

// The compaction and turn picked for this session: the first compaction (or, without one, when to compact) and the
// last turn until one is picked. compaction: null is "when to compact" (the picker's 0), for the whole session.
/** @param {string} sessionId @param {AnalyzedSession | null} data */
function analyzeChoiceFor(sessionId, data) {
  if (analyzeChoice.sessionId !== sessionId) analyzeChoice = { sessionId, compaction: 1, turn: null };
  const compactions = data?.compactions || [];
  const turns = data?.turns || 0;
  return {
    compaction: analyzeChoice.compaction === 0 ? null : compactions.find(compaction => compaction.index === analyzeChoice.compaction) || compactions[0] || null,
    turn: Math.min(analyzeChoice.turn ?? turns, turns),
  };
}

// ---- the reports agents send back (server: features/analyses): one HTML page per session and kind ("session",
// "compaction-<n>", "turn-<n>"), listed under the prompts; an open one takes the prompts' place
// list: { kind, savedAt, bytes }, newest first. loaded: the list has come, by the fetch or a live message; until then
// a live message cannot tell a report just sent from one that was there before.
/** @type {{ sessionId: string | null, list: AnalyzeReport[], loaded: boolean }} */
const analyzeReports = { sessionId: null, list: [], loaded: false };
/** @type {OpenReport | null} */
let openReport = null; // { sessionId, kind }
/** @param {string} sessionId */
const reportsPath = (sessionId, kind = '') => `/api/sessions/${encodeURIComponent(sessionId)}/analyses${kind ? '/' + kind : ''}`;

/** @param {string} sessionId */
function fetchAnalyzeReports(sessionId) {
  Object.assign(analyzeReports, { sessionId, list: [], loaded: false });
  fetch(reportsPath(sessionId))
    .then(response => response.json())
    .then(list => {
      // (a live message that came first is newer than this answer)
      if (analyzeReports.sessionId !== sessionId || analyzeReports.loaded || !Array.isArray(list)) return;
      Object.assign(analyzeReports, { list, loaded: true });
      forgetArrivedWaits(sessionId, list);
    })
    .catch(() => { /* none to show */ })
    .finally(() => { viewNeedsDrawing = true; });
}

/** @param {string | null | undefined} sessionId @param {string} kind */
const reportOf = (sessionId, kind) => (analyzeReports.sessionId === sessionId ? analyzeReports.list.find(report => report.kind === kind) : null);

// what a report is about, in the page's language
/** @param {string} kind */
function reportKindText(kind) {
  const [, about, number] = /^(compaction|turn)-(\d+)$/.exec(kind) || [];
  if (about === 'compaction') return `${TEXT.analyze.compactionTitle} #${number}`;
  if (about === 'turn') return TEXT.analyze.turnOption(Number(number));
  if (kind === 'context') return TEXT.analyze.contextTitle;
  return TEXT.analyze.wholeTitle;
}

// The reports the person has opened: "<session id>/<kind>" → the savedAt they saw. Any other report is new: Home and
// the Analyze view mark it. Other tabs write it too: it is read again before each write, and when they change it.
const REPORTS_SEEN_MAX = 300;
/** @type {Record<string, string> | null} */
let reportsSeen = null;
const forgetSeenReports = () => { reportsSeen = null; };
/** @type {() => Record<string, string>} */
function seenReports() {
  if (!reportsSeen) {
    try { reportsSeen = /** @type {Record<string, string>} */ (JSON.parse(storage.get(SETTING_KEYS.reportsSeen, '{}')) || {}); } catch { reportsSeen = {}; }
  }
  return /** @type {Record<string, string>} */ (reportsSeen);
}
/** @param {string} sessionId @param {AnalyzeReport} report */
const isReportNew = (sessionId, report) => seenReports()[`${sessionId}/${report.kind}`] !== report.savedAt;
/** @param {string} sessionId @param {AnalyzeReport} report */
function markReportSeen(sessionId, report) {
  const key = `${sessionId}/${report.kind}`;
  if (seenReports()[key] === report.savedAt) return;
  forgetSeenReports();
  const seen = seenReports();
  delete seen[key]; // to the end: the oldest go first when there are too many
  seen[key] = report.savedAt;
  Object.keys(seen).slice(0, -REPORTS_SEEN_MAX).forEach(old => { delete seen[old]; });
  storage.set(SETTING_KEYS.reportsSeen, JSON.stringify(seen));
}

// The prompts copied, '<session id> <kind>' → { at: when, before: the savedAt of the report there was then, or null }:
// until a report of another savedAt comes, a card says it is on its way. (The savedAt the server gave, not this
// browser's clock, which may not be the server's.) Each prompt keeps its own, since one may go to an agent while
// another's report is still on its way. A wait ends when its report comes, or after ANALYZE_WAIT_MAX_MS.
/** @type {Map<string, { at: number, before: string | null }>} */
const analyzeWaiting = new Map();
const ANALYZE_COPIED_MS = 1500; // how long Copy says "Copied"
const ANALYZE_WAIT_MAX_MS = 30 * 60 * 1000;
/** @param {string} sessionId @param {string} kind */
const copiedAt = (sessionId, kind) => analyzeWaiting.get(sessionId + ' ' + kind)?.at || 0;
/** @param {string} sessionId @param {string} kind */
const markCopied = (sessionId, kind) => analyzeWaiting.set(sessionId + ' ' + kind, { at: Date.now(), before: reportOf(sessionId, kind)?.savedAt ?? null });

// the waits whose reports are in a session's list, which came after the prompt was copied: over
/** @param {string} sessionId @param {AnalyzeReport[]} reports */
function forgetArrivedWaits(sessionId, reports) {
  for (const report of reports) {
    const key = sessionId + ' ' + report.kind;
    if (analyzeWaiting.has(key) && analyzeWaiting.get(key)?.before !== report.savedAt) analyzeWaiting.delete(key);
  }
}
/** @type {string | null} */
let analyzePromptShown = null; // the prompt whose text is shown under the cards: 'session', 'compaction' or 'turn'

// where the report a prompt asks for stands: 'waiting' (copied, not come yet), 'ready' or 'none'
/** @param {string} sessionId @param {string} kind */
function reportStatus(sessionId, kind) {
  const report = reportOf(sessionId, kind);
  const waiting = analyzeWaiting.get(sessionId + ' ' + kind);
  const came = report && report.savedAt !== waiting?.before;
  if (waiting && !came && Date.now() - waiting.at < ANALYZE_WAIT_MAX_MS) return { status: 'waiting', report };
  return { status: report ? 'ready' : 'none', report };
}

// every session's reports, newest first ({ sessionId, kind, savedAt, bytes }), for Home; null until read
/** @type {{ list: SessionAnalyzeReport[] | null }} */
const allReports = { list: null };
/** @param {AnalyzeReport} a @param {AnalyzeReport} b */
const byNewest = (a, b) => b.savedAt.localeCompare(a.savedAt);

function fetchAllReports() {
  allReports.list = [];
  fetch('/api/analyses')
    .then(response => response.json())
    .then(list => { if (Array.isArray(list)) allReports.list = list.sort(byNewest); })
    .catch(() => { /* none to show */ })
    .finally(() => { viewNeedsDrawing = true; });
}

// the log was cleared: read every list again
function forgetAnalyzeReports() {
  allReports.list = null;
  Object.assign(analyzeReports, { sessionId: null, list: [], loaded: false });
  openReport = null;
  analyzeWaiting.clear();
}

// The live 'analyses' message: an agent sent a report, or one was removed (or went with its session). A report sent
// for the session the Analyze view shows opens at once: the person is waiting for it. (Not before its list has come:
// then every report would look just sent.)
/** @param {{ id: string, reports: unknown }} options */
function takeAnalyzeReports({ id, reports }) {
  if (!Array.isArray(reports)) return;
  if (allReports.list) {
    allReports.list = [...allReports.list.filter(report => report.sessionId !== id), ...reports.map(report => ({ sessionId: id, ...report }))].sort(byNewest);
    viewNeedsDrawing = true;
  }
  forgetArrivedWaits(id, reports);
  if (analyzeReports.sessionId !== id) return;
  const wasLoaded = analyzeReports.loaded;
  const known = new Map(analyzeReports.list.map(report => [report.kind, report.savedAt]));
  Object.assign(analyzeReports, { list: reports, loaded: true });
  const sent = wasLoaded && reports.find(report => known.get(report.kind) !== report.savedAt);
  if (sent && state.view === 'analyze' && analyzeSessionId() === id) openReport = { sessionId: id, kind: sent.kind };
  if (openReport?.sessionId === id && !reportOf(id, openReport.kind)) openReport = null;
  viewNeedsDrawing = true;
}

// ---- the prompts
/** @param {string} sessionId */
const exportPath = (sessionId, query = '') => `/api/export?session=${encodeURIComponent(sessionId)}${query}`;
// the curl line the agent runs; from another machine it needs the server's OBSERVER_TOKEN
const tokenHeader = () => (isRemoteDashboard() ? ' -H "Authorization: Bearer <OBSERVER_TOKEN>"' : '');
/** @param {string} sessionId */
const exportCurl = (sessionId, query = '') => `curl -s${tokenHeader()} "${location.origin}${exportPath(sessionId, query)}"`;
// the curl line that sends the report back: a write needs this server's Origin (features/web/request-guard.js)
/** @param {string} sessionId @param {string} kind @param {string} file */
const reportCurl = (sessionId, kind, file) => `curl -s -X PUT --data-binary "@<temp folder>/${file}" -H "Content-Type: text/html"` +
  ` -H "Origin: ${location.origin}"${tokenHeader()} "${location.origin}${reportsPath(sessionId, kind)}"`;

// The prompts ask an agent for changes to how such sessions run: checks, pointers, rules, skills, hooks and settings
// for the agent, and habits for the person prompting it, each ready to apply, with its evidence and what it would save. They name no
// project, agent or file of its own: the export's about and docs fields tell the agent how to read it. An agent reads
// every word of them: each says a thing once, and only what the agent would not do without it.
// how much of a session the steps without their tool output (&output=none) fit at once: about 450 bytes an event
const ONE_READ_MAX_EVENTS = 250;
// indent: for its second line, under a numbered step
const readSetup = (indent = '') => `If you can read its workingDirectory, first read the agent's instruction files, skills and settings
${indent}there, and the project's checks (package scripts, lint and test tasks, CI workflows, git hooks): propose nothing
${indent}already in place.`;
// the steps without their tool output, the whole session or a few turns at a time
/** @param {string} sessionId */
const readSteps = sessionId => `Read its steps without tool output (each tool call has outputChars instead):
   ${exportCurl(sessionId, '&output=none')}
   If its eventCount is over ${ONE_READ_MAX_EVENTS}, add &turns=<from>-<to> and read a few turns at a time.`;
// (the export's about says that long strings were cut short)
const CUT_SHORT = 'Draw no conclusion from where a cut-short string ends.';
// where each kind of change belongs, so that the always-loaded instruction file stays short
const WHERE_IT_GOES = `Put each change where it costs least. The instruction file loaded in every session (such as AGENTS.md or
CLAUDE.md) is read at every step: keep it short, mostly pointers. Detail goes in a doc it points to, a procedure in a
skill, and what a machine can check in a check or a hook. Prefer fixing a check that exists to adding one.`;
// The report is an HTML page, which every agent can write: the agent saves it in its temp folder and sends it to the
// dashboard, which shows it in the Analyze view with its links working (a terminal shows a link's whole address, or
// none it can click). kind: what it is about ("session", "compaction-<n>", "turn-<n>"); a new report of a kind
// replaces the last.
/** @param {string} sessionId @param {string} kind */
const reportFileName = (sessionId, kind) => `session-analysis-${String(sessionId).replace(/[^\w-]/g, '').slice(0, 8)}-${kind}.html`;
// profile: the preference profile the prompt carries (preferences/model.js), or null for "None"
/** @param {string} sessionId @param {string} kind @param {AnalyzeProfile | null} [profile] */
const REPORT = (sessionId, kind, profile = null) => `${profile ? `${reportOpening(profile)}
${reportTypesLine(profile)}` : `Report a table, ranked by estimated saving, with these columns:
- type: check, pointer, rule, removal, skill, hook, permission, tool, information, compaction, prompt habit, or model/effort;`}
- the change, ready to apply, in a <pre>: a check's command and where it runs; a pointer's or rule's text and file;
  the text to remove; a skill's name, when-to-use line and steps; a hook's event and command; a setting and its value;
  what to give the agent and how; where to compact (or start afresh) and what /compact should keep; or the prompt's
  wording;
- evidence: links to the turns and tool calls that show the need, made from the export's inspect templates, each with
  a short label such as T8 or the tool's name;
${profile ? `${reportSavingLine(profile)}
${reportStyleLines(profile)}` : `- estimated saving, in tokens, cost or minutes, from the export's numbers.
`}Write the report as one self-contained HTML page: no scripts, and nothing loaded from outside (the dashboard shows it
in a sandbox). Save it in the system's temp folder, not in the project, and send it:
${reportCurl(sessionId, kind, reportFileName(sessionId, kind))}
In your answer, give the view link from its JSON reply (or the file's full path, if sending failed) and the three
largest savings, one line each.
Only what the session shows: no type without evidence, no generic advice. Propose; change nothing else.${profile ? `\n${REPORT_RULES_FIRST}` : ''}`;
// Each area has a sign: the agent takes an area up only when the session shows its sign, so a report holds findings,
// not a checklist.
const LOOK_FOR = `Take up each area below only when the session shows its sign, in parentheses:
- finding the way (long searches, files opened for nothing, a file found late): a pointer to where a thing lives, or
  which files change together;
- mistakes a tool could catch (a type, lint or test error; a fault the person or a later step found): a check that
  exists but did not run is the finding, and so is a project with no check. A mechanical rule (a banned call, a code
  pattern, where a file goes) becomes a check or a hook, not a sentence;
- token use (a costly turn or step): what drove it, such as the context read again at every step (cacheReadTokens),
  large outputs (outputChars), files read twice, searches that found nothing, failed calls tried again, a tool or MCP
  server whose output outweighs its use, a costly model or effort for simple steps;
- friction (the person corrected or repeated themselves, waited on a permission (PermissionRequest), or interrupted a
  call): the instruction or setting that would have answered it;
- missing information (the agent guessed, asked or worked blind): what to give it, such as a log file, a command or
  read-only access to a service;
- work that will come again (steps the agent worked out or the person spelled out; a fact it found out or was told
  that holds for every session): a skill for the steps, a rule for the fact;
- instructions that do nothing (long instruction files; an instruction broken or never needed): remove it, shorten it
  or make it a check;
- context (tokens.contextTokens grew past what the next turns needed): where a compaction, a fresh session or a
  subagent would have kept it smaller, and whether each compaction came at a good point.
${WHERE_IT_GOES}`;

// Each prompt's first line says what it analyses, in one sentence: the agent's session takes its title from it, and a
// preference profile goes after it. profile: the one the prompts carry (preferences/model.js), or null for "None".
/**
 * @type {{
 *   session: (sessionId: string, profile?: AnalyzeProfile | null) => string,
 *   compaction: (sessionId: string, index: number, profile?: AnalyzeProfile | null) => string,
 *   context: (sessionId: string, profile?: AnalyzeProfile | null) => string,
 *   turn: (sessionId: string, turn: number, profile?: AnalyzeProfile | null) => string,
 * }}
 */
const ANALYZE_PROMPTS = {
  session: (sessionId, profile = null) => withPreferences(`Analyse a coding-agent session to find how to run such sessions better and cheaper.
It is exported as JSON; its about and docs fields say how to read it.
1. Run: ${exportCurl(sessionId, '&turns=0')}
   Read its totals, toolUses and compactions.
2. ${readSteps(sessionId)}
   Fetch a turn without &output=none only when a call's output matters.
3. ${readSetup('   ')}
${LOOK_FOR}
${CUT_SHORT}
${REPORT(sessionId, 'session', profile)}`, profile),

  compaction: (sessionId, index, profile = null) => withPreferences(`Analyse compaction #${index} of a coding-agent session: what its summary lost, and what that cost.
Run: ${exportCurl(sessionId, `&compaction=${index}`)}
It is the turn the compaction came in and the turn after, as JSON (its about and docs fields say how to read it). The
agent kept only the Compaction node's summary of the turns before (see tokensBefore, contextTokensAfter). Find:
- what the agent knew before (files read, decisions, the person's corrections) that the summary leaves out;
- what it had to read, ask or run again after, and what that cost (ModelStep costUsd and tokens);
- whether compacting at another turn, or with other customInstructions, would have kept that or cost less: name the
  turn and what /compact should keep. To see the context grow, follow each ModelStep's tokens.contextTokens.
For more turns either side, fetch &turns=<from>-<to> around its turnBefore and turnAfter (with &output=none, no tool
output).
${readSetup()}
What was lost that holds for every session belongs in a rule: the instruction files outlast a compaction.
${CUT_SHORT}
${REPORT(sessionId, `compaction-${index}`, profile)}`, profile),

  // when the session should have compacted, and what to keep: for a session with or without compactions
  context: (sessionId, profile = null) => withPreferences(`Analyse when a coding-agent session should have compacted its context, and how.
It is exported as JSON; its about and docs fields say how to read it.
1. Run: ${exportCurl(sessionId, '&turns=0')}
   Read its context, tokens, costUsd and compactions.
2. ${readSteps(sessionId)}
   Follow each ModelStep's tokens.contextTokens turn by turn.
3. ${readSetup('   ')}
Look for:
- the points where the context held more than the next turns needed (a task finished, a long tool output read, a
  subtask a subagent could have run), and what /compact, /clear or a subagent would have saved there: the context the
  later steps read again (their cacheReadTokens and costUsd);
- for each compaction: whether it came too late (auto, near the window's limit) or too early, and what the agent had to
  find out again after it (&compaction=<index> has its turns and summary);
- what /compact should keep at each point you propose (its customInstructions), and whether a setting (such as when
  auto-compact starts) or a rule would make it happen unasked.
${CUT_SHORT}
${REPORT(sessionId, 'context', profile)}`, profile),

  turn: (sessionId, turn, profile = null) => withPreferences(`Analyse turn ${turn} of a coding-agent session: where the agent went the wrong way, and what would have kept it on track.
Run: ${exportCurl(sessionId, `&turns=${turn}`)}
It is the turn's prompt and all until the next prompt, as JSON (its about and docs fields say how to read it). Go
through it step by step: what the agent tried, which tool calls failed or were interrupted and why, and where it went
wrong. The next prompt, if any, often says what the person had to correct:
${exportCurl(sessionId, `&turns=${turn + 1}&output=none`)}
Find the one sentence in the prompt, rule or check that would have kept the agent on track.
${readSetup()}
${WHERE_IT_GOES}
${CUT_SHORT}
${REPORT(sessionId, `turn-${turn}`, profile)}`, profile),
};
