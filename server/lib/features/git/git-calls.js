// The git work of a session, from its shell calls: the calls that run `git commit`, and the pull requests that `gh pr
// create`, `gh pr view` and `gh pr merge` print. A commit's sha is not read from what `git commit` prints (`-q` prints
// nothing): each commit call is kept, with when it ran, for git-service.js to look up in the repository. The PRs are
// read here, from the output.
'use strict';
const path = require('path');
const { shellCommandOf, shellOutputOf } = require('../../agents/registry');

// `git commit`, also with options before it (`git -C ../repo commit`, `git -c user.name=x commit`), not a word in a path
const GIT_COMMIT = /(?:^|[\s;&|(`"'])git(?:\.exe)?((?:\s+(?:-C\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)|-c\s+\S+|--[\w-]+(?:=\S+)?))*)\s+commit(?=$|[\s;&|)"'`])/i;
const GH_PR = /(?:^|[\s;&|(`"'])gh(?:\.exe)?\s+pr\s+(create|view|merge)(?=$|[\s;&|)"'`])/gi;
// a call is over at its result, or when its turn ends: an interrupted call gets no result at all
const ANSWERS_A_CALL = new Set(['PostToolUse', 'PostToolUseFailure', 'PermissionDenied']);
const ENDS_THE_TURN = new Set(['UserPromptSubmit', 'Stop', 'StopFailure', 'Interrupt', 'SessionEnd']);

// the sessions with commit calls git-service.js has not looked up yet
const waitingSessions = new Set();

// the folder a `git commit` runs in: its -C folder, or the call's own
function commitFolder(command, cwd) {
  const match = GIT_COMMIT.exec(command);
  if (!match) return null;
  const folder = /-C\s+("[^"]*"|'[^']*'|[^\s;&|]+)/.exec(match[1] || '')?.[1]?.replace(/^["']|["']$/g, '');
  if (!folder) return cwd;
  return cwd ? path.resolve(cwd, folder) : folder;
}

// ---- pull requests in what gh printed
const PR_URL = /https?:\/\/[^\s/"'<>]+\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)/g;
const prOfUrl = match => ({ url: `${match[0].match(/^https?:\/\/[^/]+/)[0]}/${match[1]}/${match[2]}/pull/${match[3]}`, repo: `${match[1]}/${match[2]}`, number: Number(match[3]) });
const firstUrlIn = text => { PR_URL.lastIndex = 0; const match = PR_URL.exec(text || ''); return match ? prOfUrl(match) : null; };

// the PR each action is about: `gh pr create` prints its URL last; `gh pr view` names its own on a `url:` line (or in
// its --json, or alone with -q .url), and its body can link to others; `gh pr merge` prints "merged pull request o/r#12"
function prsIn(output, actions) {
  const found = [];
  if (actions.has('create')) {
    const urls = [...output.matchAll(PR_URL)];
    if (urls.length) found.push({ ...prOfUrl(urls.at(-1)), created: true });
  }
  if (actions.has('view')) {
    const own = firstUrlIn(/^url:\s*(\S+)/m.exec(output)?.[1]) || firstUrlIn(/"url"\s*:\s*"([^"]+)"/.exec(output)?.[1])
      || firstUrlIn(/View this pull request on GitHub:\s*(\S+)/.exec(output)?.[1]) || (/^\s*\S+\s*$/.test(output) ? firstUrlIn(output) : null);
    if (own) found.push(own);
  }
  if (actions.has('merge')) {
    for (const match of output.matchAll(/pull request ([\w.-]+)\/([\w.-]+)#(\d+)/gi)) {
      found.push({ url: `https://github.com/${match[1]}/${match[2]}/pull/${match[3]}`, repo: `${match[1]}/${match[2]}`, number: Number(match[3]), merged: true });
    }
  }
  return found;
}

const gitOf = session => (session.git ||= { commits: [], prs: [] });

// adds a PR the session worked on, or what it did to one it already has; the turn it links to is the one that opened
// it, or else the first that named it
function addPr(session, pr, event) {
  const prs = gitOf(session).prs;
  const known = prs.find(each => each.url === pr.url);
  if (!known) {
    prs.push({ number: pr.number, repo: pr.repo, url: pr.url, created: !!pr.created, merged: !!pr.merged, ts: event.ts, seq: event.seq });
    return;
  }
  if (pr.created && !known.created) Object.assign(known, { created: true, ts: event.ts, seq: event.seq });
  if (pr.merged) known.merged = true;
}

// ---- commit calls, until git-service.js looks them up
function lookUpLater(session, call, endTs) {
  session.gitLookups.push({ folder: call.folder, from: call.ts, to: endTs, seq: call.seq });
  waitingSessions.add(session);
}

// takes one event of the session (sessions.js ingest)
function trackGitWork(session, event, data) {
  if (event.event === 'PreToolUse') {
    const command = shellCommandOf(data.tool_name, data.tool_input);
    const folder = command && commitFolder(command, data.cwd || session.cwd);
    if (folder) session.gitCalls.set(data.tool_use_id || `seq:${event.seq}`, { folder, ts: event.ts, seq: event.seq });
    return;
  }
  if (ANSWERS_A_CALL.has(event.event)) {
    const call = session.gitCalls.get(data.tool_use_id);
    if (call) {
      session.gitCalls.delete(data.tool_use_id);
      lookUpLater(session, call, event.ts);
    }
    if (event.event !== 'PostToolUse') return;
    const command = shellCommandOf(data.tool_name, data.tool_input);
    if (!command) return;
    const actions = new Set([...command.matchAll(GH_PR)].map(match => match[1].toLowerCase()));
    if (!actions.size) return;
    for (const pr of prsIn(shellOutputOf(data.tool_response), actions)) addPr(session, pr, event);
    return;
  }
  if (ENDS_THE_TURN.has(event.event) && session.gitCalls.size) {
    for (const call of session.gitCalls.values()) lookUpLater(session, call, event.ts);
    session.gitCalls.clear();
  }
}

// the sessions waiting for a look-up, taken from the list
function takeWaitingSessions() {
  const taken = [...waitingSessions];
  waitingSessions.clear();
  return taken;
}

module.exports = { trackGitWork, takeWaitingSessions, gitOf, commitFolder, prsIn };
