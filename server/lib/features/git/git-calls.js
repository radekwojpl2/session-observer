// The git work of a session, from its shell calls: the calls that run `git commit`, and the pull requests that `gh pr
// create`, `gh pr view` and `gh pr merge` print. A commit's sha is not read from what `git commit` prints (`-q` prints
// nothing): each commit call is kept, with when it ran, for git-service.js to look up in the repository. The PRs are
// read here, from the output.
'use strict';
const path = require('path');
const { shellCommandOf, shellOutputOf } = require('../../agents/registry');

// `git` as a command word, not a word in a path (`.git/commit-msg`); then the words after it, one at a time: a quoted
// word or a plain one, up to the end of that command (; & | ( ) `). Read word by word, not with one pattern for the
// whole command, so a long command cannot make the match backtrack (CodeQL js/redos).
const GIT_WORD = /(?:^|[\s;&|(`"'])git(?:\.exe)?(?=\s)/g;
const NEXT_WORD = /\s*(?<word>"[^"]*"|'[^']*'|[^\s;&|()`"']+)/y;
const OPTIONS_WITH_VALUE = new Set(['-C', '-c']); // `git -C <folder>`, `git -c <name>=<value>`
const GH_PR = /(?:^|[\s;&|(`"'])gh(?:\.exe)?\s+pr\s+(?<action>create|view|merge)(?=$|[\s;&|)"'`])/gi;
// a call is over at its result, or when its turn ends: an interrupted call gets no result at all
const ANSWERS_A_CALL = new Set(['PostToolUse', 'PostToolUseFailure', 'PermissionDenied']);
const ENDS_THE_TURN = new Set(['UserPromptSubmit', 'Stop', 'StopFailure', 'Interrupt', 'SessionEnd']);

// the sessions with commit calls git-service.js has not looked up yet
const waitingSessions = new Set();

// the word at `index` in the command, or null; NEXT_WORD.lastIndex is then just past it
function wordAt(command, index) {
  NEXT_WORD.lastIndex = index;
  return NEXT_WORD.exec(command)?.groups.word ?? null;
}
const unquoted = word => (/^"[^"]*"$|^'[^']*'$/.test(word) ? word.slice(1, -1) : word);

// the folder a `git commit` runs in (its -C folder, or the call's own), or null when the command runs none: its git
// options are skipped (`git -C ../repo commit`, `git -c user.name=x commit`, `git --no-pager commit`)
function commitFolder(command, cwd) {
  for (const git of command.matchAll(GIT_WORD)) {
    let folder = null;
    let word = wordAt(command, git.index + git[0].length);
    while (word !== null && word.startsWith('-')) {
      if (OPTIONS_WITH_VALUE.has(word)) {
        const value = wordAt(command, NEXT_WORD.lastIndex);
        if (value === null) break;
        if (word === '-C') folder = unquoted(value);
      }
      word = wordAt(command, NEXT_WORD.lastIndex);
    }
    if (word !== 'commit') continue;
    if (!folder) return cwd;
    return cwd ? path.resolve(cwd, folder) : folder;
  }
  return null;
}

// ---- pull requests in what gh printed
const PR_URL = /(?<host>https?:\/\/[^\s/"'<>]+)\/(?<repo>[\w.-]+\/[\w.-]+)\/pull\/(?<number>\d+)/g;
const prOfUrl = ({ groups: { host, repo, number } }) => ({ url: `${host}/${repo}/pull/${number}`, repo, number: Number(number) });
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
    const own = firstUrlIn(/^url:\s*(?<url>\S+)/m.exec(output)?.groups.url) || firstUrlIn(/"url"\s*:\s*"(?<url>[^"]+)"/.exec(output)?.groups.url)
      || firstUrlIn(/View this pull request on GitHub:\s*(?<url>\S+)/.exec(output)?.groups.url) || (/^\s*\S+\s*$/.test(output) ? firstUrlIn(output) : null);
    if (own) found.push(own);
  }
  if (actions.has('merge')) {
    for (const { groups: { repo, number } } of output.matchAll(/pull request (?<repo>[\w.-]+\/[\w.-]+)#(?<number>\d+)/gi)) {
      found.push({ url: `https://github.com/${repo}/pull/${number}`, repo, number: Number(number), merged: true });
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
    const actions = new Set([...command.matchAll(GH_PR)].map(match => match.groups.action.toLowerCase()));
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
