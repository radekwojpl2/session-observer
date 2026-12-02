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
// above this many events a session's whole export is likely too big for an agent to read at once (about 1 KB an event)
const WHOLE_EXPORT_MAX_EVENTS = 250;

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

// the prompts name no project, agent or file of its own (no repo, CLAUDE.md or /compact): they work for any session,
// and the export's about and docs fields tell the agent how to read it
const ABOUT_THE_EXPORT = 'It is one coding-agent session exported as JSON; its about and docs fields say how to read it.';

const ANALYZE_PROMPTS = {
  whole: sessionId => `Run: ${exportCurl(sessionId)}
${ABOUT_THE_EXPORT} Analyse the session:
- what was asked in each prompt, and whether the agent did it;
- where the time went (tool calls by durationMs) and where the tokens and cost went (ModelStep costUsd and tokens);
- each failed tool call (status failed): why it failed and what the agent did next;
- steps the agent repeated or did not need.
End with at most five changes to the prompts, the instructions the agent was given or its tools that would have made
the session shorter or cheaper, each with the timeline nodes that show why.`,

  parts: sessionId => `Analyse a coding-agent session exported as JSON (its about and docs fields say how to read it).
It may be too big to read whole, so:
1. Run: ${exportCurl(sessionId, '&turns=0')}
   Read its totals (turns, modelSteps, toolCalls, failures, toolTimeMs, tokens, costUsd), toolUses and compactions.
2. Choose the turns worth reading: the ones around each compaction, and the ones you expect the failures and the
   most cost in. Fetch them, a few turns at a time, without the tool output:
   ${exportCurl(sessionId, '&turns=<from>-<to>&output=none')}
   Each timeline node has its turn; selection says which turns a response holds. Each tool call has outputChars in
   place of its output: fetch a turn again without &output=none when a call's output matters.
3. Report where the session lost time and tokens, which tool calls failed and why, and at most five changes to the
   prompts or the instructions the agent was given, each with the turn numbers that show why.`,

  compaction: (sessionId, index) => `Run: ${exportCurl(sessionId, `&compaction=${index}`)}
It is the turn a context compaction came in and the first turn after it, from a coding-agent session exported as JSON
(its about and docs fields say how to read it). The Compaction node has the summary the agent made, tokensBefore and
contextTokensAfter. The agent kept only that summary from the turns before it. Compare the two sides:
- what the agent knew before (files read, decisions, the user's corrections) that the summary leaves out;
- what it had to read, ask or run again after it, and what that cost (ModelStep costUsd and tokens);
- whether the compaction came at a good point, and whether its customInstructions would have kept what was lost.
End with what the compaction should keep, and how to tell the agent to keep it, so the next one loses less.
For more turns on either side, fetch &turns=<from>-<to> with turnBefore and turnAfter from the compaction.`,

  turn: (sessionId, turn) => `Run: ${exportCurl(sessionId, `&turns=${turn}`)}
It is turn ${turn} of a coding-agent session exported as JSON (its about and docs fields say how to read it): its
prompt and everything until the next prompt. Go through it step by step: what the agent tried, which tool calls failed
or were interrupted and why, and where it went the wrong way. Say what in the prompt or the instructions the agent was
given would have kept it on track.`,
};
