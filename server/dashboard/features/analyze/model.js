'use strict';
// Session Observer dashboard — Analyze view, its data: the selected session's JSON export (/api/export,
// docs/export.md) read with &turns=0, so its totals and compactions without its timeline, and the prompts that hand the
// export to an agent. The prompts are in English whatever the page's language: they are for the agent to read.
const analyzeView = {
  sessionId: null, version: null, fetchedAt: 0, loading: false,
  data: null, error: null, // the export's session fields (turns, toolCalls, failures, costUsd, eventCount, compactions)
  html: '', renderKey: '',
};
// the compaction and the turn the prompts name, for the session they were picked in
let analyzeChoice = { sessionId: null, compaction: 1, turn: null };
const ANALYZE_REFETCH_MS = 5000;

// the session the view shows: the selected one, or the only one there is
function analyzeSessionId() {
  if (state.scope !== ALL_SESSIONS) return state.scope;
  return state.sessions.size === 1 ? [...state.sessions.keys()][0] : null;
}

function fetchAnalyzeSummary(sessionId, version) {
  if (analyzeView.loading) return;
  analyzeView.loading = true;
  const loaded = fields => Object.assign(analyzeView, { sessionId, version, fetchedAt: Date.now(), renderKey: '', ...fields });
  fetch(exportPath(sessionId, '&turns=0'))
    .then(response => response.json())
    .then(data => loaded({ data: data.error ? null : data, error: data.error || null }))
    .catch(error => loaded({ data: null, error: String(error.message || error) }))
    .finally(() => { analyzeView.loading = false; viewNeedsDrawing = true; });
}

// the compaction and turn picked for this session: the first compaction and the last turn until one is picked
function analyzeChoiceFor(sessionId, data) {
  if (analyzeChoice.sessionId !== sessionId) analyzeChoice = { sessionId, compaction: 1, turn: null };
  const compactions = data?.compactions || [];
  const turns = data?.turns || 0;
  return {
    compaction: compactions.find(compaction => compaction.index === analyzeChoice.compaction) || compactions[0] || null,
    turn: Math.min(analyzeChoice.turn ?? turns, turns),
  };
}

// ---- the prompts
const exportPath = (sessionId, query = '') => `/api/export?session=${encodeURIComponent(sessionId)}${query}`;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const isRemoteDashboard = () => !LOOPBACK_HOSTS.has(location.hostname);
// the curl line the agent runs; from another machine it needs the server's OBSERVER_TOKEN
const exportCurl = (sessionId, query = '') =>
  `curl -s${isRemoteDashboard() ? ' -H "Authorization: Bearer <OBSERVER_TOKEN>"' : ''} "${location.origin}${exportPath(sessionId, query)}"`;

// The prompts ask an agent for changes to how such sessions run: rules, skills, hooks and settings for the agent, and
// habits for the person prompting it, each ready to apply, with its evidence and what it would save. They name no
// project, agent or file of its own: the export's about and docs fields tell the agent how to read it.
// how much of a session the steps without their tool output (&output=none) fit at once: about 450 bytes an event
const ONE_READ_MAX_EVENTS = 250;
// indent: for its second line, under a numbered step
const readSetup = (indent = '') => `If you can read its workingDirectory, first read the instruction files, skills and settings the agent
${indent}works with there, so that you do not propose what is already in place.`;
const CUT_SHORT = 'Long strings were cut short when they were recorded: draw no conclusion from where a text ends.';
// The report is an HTML file, which every agent can write and any browser opens with its links working: a terminal
// shows a link's whole address, or none it can click. name: the file's name, made from the session id and what the
// prompt is about, so one analysis replaces the last of its kind.
const reportFileName = (sessionId, about = '') =>
  `session-analysis-${String(sessionId).replace(/[^\w-]/g, '').slice(0, 8)}${about}.html`;
const REPORT = name => `Report a table, ranked by estimated saving, with these columns:
- type: rule, skill, hook, permission, tool, prompt habit, or model/effort;
- the change, ready to apply: a rule's text; a skill's name, when-to-use line and steps; a hook's event and command;
  a setting and its value; or how to word the prompt; each in a <pre>, so it copies exactly;
- evidence: the turns and tool calls that show the need for it, each a link made from the export's inspect templates
  (a turn's number in {turn}, a tool call's id in {id}) with a short label, such as T8 or the tool's name, so the
  person can open it in the dashboard;
- estimated saving, in tokens, cost or minutes, from the export's numbers.
Write the report as one self-contained HTML page, with no outside scripts, styles or fonts, to ${name} in the
system's temp folder, not in the project. In your answer, give that file's full path and the three largest savings,
one line each.
Only what the session shows: leave out a type it gives no evidence for, and generic advice. Propose; change nothing
else.`;
const LOOK_FOR = `Look for:
- token use: what drove the cost (the context read again at every model step shows as cacheReadTokens), large
  outputs (outputChars), files read more than once, searches that found nothing, failed calls tried again, and a
  costly model or effort for simple steps;
- friction: prompts where the person corrected or repeated themselves, permission waits (PermissionRequest events),
  interrupted calls, and questions the agent's instructions could have answered;
- procedures that will come up again: step sequences the agent worked out, or the person spelled out (skills);
- facts the agent had to find out, or be told, that hold for every session (rules).`;

const ANALYZE_PROMPTS = {
  session: sessionId => `Analyse a coding-agent session to find how to run such sessions better and cheaper. It is exported
as JSON; its about and docs fields say how to read it.
1. Run: ${exportCurl(sessionId, '&turns=0')}
   Read its totals (turns, modelSteps, toolCalls, failures, toolTimeMs, tokens, costUsd, context), toolUses and
   compactions.
2. Read its steps without the tool output:
   ${exportCurl(sessionId, '&output=none')}
   If its eventCount is over ${ONE_READ_MAX_EVENTS}, fetch a few turns at a time instead:
   ${exportCurl(sessionId, '&turns=<from>-<to>&output=none')}
   Each tool call has outputChars in place of its output: fetch a turn again without &output=none only when a call's
   output matters.
3. ${readSetup('   ')}
${LOOK_FOR}
${CUT_SHORT}
${REPORT(reportFileName(sessionId))}`,

  compaction: (sessionId, index) => `Run: ${exportCurl(sessionId, `&compaction=${index}`)}
It is the turn a context compaction came in and the first turn after it, from a coding-agent session exported as JSON
(its about and docs fields say how to read it). The Compaction node has the summary the agent made, tokensBefore and
contextTokensAfter. The agent kept only that summary from the turns before it. Compare the two sides:
- what the agent knew before (files read, decisions, the person's corrections) that the summary leaves out;
- what it had to read, ask or run again after it, and what that cost (ModelStep costUsd and tokens);
- whether the compaction came at a good point, and whether its customInstructions would have kept what was lost.
For more turns on either side, fetch &turns=<from>-<to> with turnBefore and turnAfter from the compaction, and add
&output=none to leave the tool output out.
${readSetup()}
What the agent lost that holds for every session belongs in a rule: the instruction files outlast a compaction, and the
summary may not keep it.
${CUT_SHORT}
${REPORT(reportFileName(sessionId, `-compaction-${index}`))}`,

  turn: (sessionId, turn) => `Run: ${exportCurl(sessionId, `&turns=${turn}`)}
It is turn ${turn} of a coding-agent session exported as JSON (its about and docs fields say how to read it): its
prompt and everything until the next prompt. Go through it step by step: what the agent tried, which tool calls failed
or were interrupted and why, and where it went the wrong way. The next prompt, if there is one, often says what the
person had to correct: ${exportCurl(sessionId, `&turns=${turn + 1}&output=none`)}
Find the one sentence in the prompt, or the one rule, that would have kept the agent on track.
${readSetup()}
${CUT_SHORT}
${REPORT(reportFileName(sessionId, `-turn-${turn}`))}`,
};
