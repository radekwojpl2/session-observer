// The commits and PRs of a session (server/lib/features/git): a `git commit` call's commits are found in a real
// repository's reflogs, a PR in what `gh pr …` printed, and both reach the session's summary and its export.
// Run with `node --test test/server/git-work.test.js`.
'use strict';
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { ingest, sessionSummary, sessions } = require('../../server/lib/features/sessions/sessions');
const { resolveGitWork } = require('../../server/lib/features/git/git-service');
const { commitFolder, prsIn } = require('../../server/lib/features/git/git-calls');
const { sessionExport } = require('../../server/lib/features/export/session-export');

let repo;
const git = (...args) => execFileSync('git', args, { cwd: repo, encoding: 'utf8' }).trim();
const now = () => new Date().toISOString();
const send = (sessionId, agent, eventName, data = {}) =>
  ingest({ ts: now(), event: eventName, session_id: sessionId, agent, data: { hook_event_name: eventName, ...data } });

// a shell call that runs `command` (here: `run`, as the agent's shell would), with the result the agent reports
function shellCall(sessionId, agent, tool, id, command, run, { cwd = repo, response = '', result = 'PostToolUse' } = {}) {
  const input = { command };
  const pre = send(sessionId, agent, 'PreToolUse', { tool_name: tool, tool_use_id: id, tool_input: input, ...(cwd ? { cwd } : {}) });
  const preSeq = pre.events.at(-1).seq;
  let output = response;
  try { if (run) output = run() || response; } catch { /* a failed commit */ }
  if (result) send(sessionId, agent, result, { tool_name: tool, tool_use_id: id, tool_input: input, tool_response: output, ...(cwd ? { cwd } : {}) });
  return preSeq;
}

before(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'so-git-'));
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  git('config', 'commit.gpgsign', 'false');
});
after(() => fs.rmSync(repo, { recursive: true, force: true }));

// git keeps commit times in seconds: a test starts in a second no earlier commit was made in
const nextSecond = () => new Promise(resolve => setTimeout(resolve, 1000 - (Date.now() % 1000) + 5));

const writeFile = (name, text) => fs.writeFileSync(path.join(repo, name), text);

test('the folder a `git commit` runs in, and commands that are not one', () => {
  assert.equal(commitFolder('git commit -q -m "fix: x"', '/w'), '/w');
  assert.equal(commitFolder('git add -A && git commit -m "fix: y"', '/w'), '/w');
  assert.equal(commitFolder('git -c user.name=x commit --amend --no-edit', '/w'), '/w');
  assert.equal(commitFolder('git -C /other/repo commit -m z', '/w'), path.resolve('/w', '/other/repo'));
  assert.equal(commitFolder('git status', '/w'), null);
  assert.equal(commitFolder('git log --grep commit', '/w'), null);
  assert.equal(commitFolder('cat .git/commit-msg', '/w'), null);
  assert.equal(commitFolder('echo legit commit', '/w'), null);
  assert.equal(commitFolder('git -C "/my repo" --no-pager commit -m x', '/w'), path.resolve('/w', '/my repo'));
  assert.equal(commitFolder('git status; git commit -m x', '/w'), '/w');
  assert.equal(commitFolder('git -C', '/w'), null);
});

test('a long command of git options is read in linear time (CodeQL js/redos)', () => {
  for (const attack of ['git ' + '-c ! '.repeat(50000), 'git -c ' + '"" -c '.repeat(50000), 'git ' + '-C "" '.repeat(50000) + 'x']) {
    const started = Date.now();
    assert.equal(commitFolder(attack, '/w'), null);
    assert.ok(Date.now() - started < 1000, `${attack.slice(0, 20)}…: ${Date.now() - started} ms`);
  }
});

test('PRs in what gh printed: the one each action is about', () => {
  const created = prsIn('Creating pull request for feat into main in o/r\n\nhttps://github.com/o/r/pull/208\n', new Set(['create']));
  assert.deepEqual(created, [{ url: 'https://github.com/o/r/pull/208', repo: 'o/r', number: 208 }]);
  // a body that links to another PR: only the PR's own url
  const viewed = prsIn('title:\tx\nstate:\tOPEN\nurl:\thttps://github.com/o/r/pull/12\n--\nFollows https://github.com/o/r/pull/9', new Set(['view']));
  assert.deepEqual(viewed, [{ url: 'https://github.com/o/r/pull/12', repo: 'o/r', number: 12 }]);
  assert.equal(prsIn('{"number":12,"url":"https://github.com/o/r/pull/12"}', new Set(['view']))[0].number, 12);
  assert.equal(prsIn('https://github.com/o/r/pull/13\n', new Set(['view']))[0].number, 13);
  assert.deepEqual(prsIn('Body that links https://github.com/o/r/pull/9 only', new Set(['view'])), []);
  const merged = prsIn('✓ Squashed and merged pull request o/r#226 (ci: x)\n✓ Deleted local branch feat', new Set(['merge']));
  assert.deepEqual(merged, [{ url: 'https://github.com/o/r/pull/226', repo: 'o/r', number: 226 }]);
  // a view leaves nothing behind that makes the next create miss its URL
  prsIn('url:\thttps://github.com/o/r/pull/12\n', new Set(['view']));
  assert.equal(prsIn('https://github.com/o/r/pull/14\n', new Set(['create'])).length, 1);
});

test('Claude Code: `git commit -q` prints no sha, and the commit is found with its subject and branch', async () => {
  await nextSecond();
  send('G-claude', 'claude', 'SessionStart', { cwd: repo });
  send('G-claude', 'claude', 'UserPromptSubmit', { prompt: 'commit it', cwd: repo });
  writeFile('a.txt', 'a');
  git('add', '-A');
  const seq = shellCall('G-claude', 'claude', 'Bash', 'toolu_c1', 'git commit -q -m "fix: x"', () => git('commit', '-q', '-m', 'fix: x'), { response: { stdout: '', stderr: '' } });
  await resolveGitWork();
  const summary = sessionSummary(sessions.get('G-claude'));
  assert.equal(summary.git.commits.length, 1);
  const [commit] = summary.git.commits;
  assert.equal(commit.sha, git('rev-parse', 'HEAD'));
  assert.equal(commit.subject, 'fix: x');
  assert.equal(commit.branch, 'main');
  assert.equal(commit.seq, seq); // the call that made it, to open its turn
  assert.equal(summary.gitCalls, undefined);
  assert.equal(summary.gitLookups, undefined);
});

test('Codex: `git add -A && git commit -m`, on another branch', async () => {
  await nextSecond();
  git('switch', '-q', '-c', 'feat/y');
  send('G-codex', 'codex', 'SessionStart', { cwd: repo });
  writeFile('b.txt', 'b');
  shellCall('G-codex', 'codex', 'Bash', 'call_1', 'git add -A && git commit -m "fix: y"', () => { git('add', '-A'); return git('commit', '-m', 'fix: y'); });
  await resolveGitWork();
  const [commit] = sessionSummary(sessions.get('G-codex')).git.commits;
  assert.equal(commit.subject, 'fix: y');
  assert.equal(commit.branch, 'feat/y');
  git('switch', '-q', 'main');
});

test('OpenCode: its tool calls name no folder, so the session\'s is used', async () => {
  await nextSecond();
  send('G-opencode', 'opencode', 'SessionStart', { cwd: repo });
  writeFile('c.txt', 'c');
  git('add', '-A');
  shellCall('G-opencode', 'opencode', 'bash', 'call_1', 'git commit -m "docs: z"', () => git('commit', '-m', 'docs: z'), { cwd: null });
  await resolveGitWork();
  assert.equal(sessionSummary(sessions.get('G-opencode')).git.commits[0].subject, 'docs: z');
});

test('an interrupted call: its commits are looked up when its turn ends', async () => {
  await nextSecond();
  send('G-stopped', 'claude', 'SessionStart', { cwd: repo });
  writeFile('d.txt', 'd');
  git('add', '-A');
  shellCall('G-stopped', 'claude', 'Bash', 'toolu_s1', 'git commit -m "feat: w"', () => git('commit', '-q', '-m', 'feat: w'), { result: null });
  await resolveGitWork();
  assert.equal(sessionSummary(sessions.get('G-stopped')).git, null);
  send('G-stopped', 'claude', 'Stop');
  await resolveGitWork();
  assert.equal(sessionSummary(sessions.get('G-stopped')).git.commits[0].subject, 'feat: w');
});

test('a commit that failed, and a session with no git work, have no Git card', async () => {
  await nextSecond();
  send('G-nothing', 'claude', 'SessionStart', { cwd: repo });
  shellCall('G-nothing', 'claude', 'Bash', 'toolu_n1', 'git commit -m "nothing"', () => git('commit', '-m', 'nothing'), { result: 'PostToolUseFailure' });
  shellCall('G-nothing', 'claude', 'Bash', 'toolu_n2', 'git status', () => git('status'));
  await resolveGitWork();
  assert.equal(sessionSummary(sessions.get('G-nothing')).git, null);
  assert.equal(sessionExport(sessions.get('G-nothing')).git, undefined);
});

test('a repository that is gone: no commits, no failure', async () => {
  await nextSecond();
  send('G-gone', 'claude', 'SessionStart');
  shellCall('G-gone', 'claude', 'Bash', 'toolu_g1', 'git commit -m x', null, { cwd: path.join(repo, 'no-such-folder') });
  await resolveGitWork();
  assert.equal(sessionSummary(sessions.get('G-gone')).git, null);
});

test('PRs a session opened, viewed and merged, once each, and the export lists them with the commits', async () => {
  await nextSecond();
  send('G-pr', 'claude', 'SessionStart', { cwd: repo });
  send('G-pr', 'claude', 'UserPromptSubmit', { prompt: 'ship it', cwd: repo });
  writeFile('e.txt', 'e');
  git('add', '-A');
  shellCall('G-pr', 'claude', 'Bash', 'toolu_p0', 'git commit -m "feat: v"', () => git('commit', '-q', '-m', 'feat: v'));
  send('G-pr', 'claude', 'UserPromptSubmit', { prompt: 'open the PR', cwd: repo });
  const created = shellCall('G-pr', 'claude', 'Bash', 'toolu_p1', 'gh pr create --fill', null, { response: { stdout: 'https://github.com/o/r/pull/208\n', stderr: '' } });
  shellCall('G-pr', 'claude', 'Bash', 'toolu_p2', 'gh pr view 208', null, { response: { stdout: 'title:\tx\nurl:\thttps://github.com/o/r/pull/208\n--\nsee https://github.com/o/r/pull/7', stderr: '' } });
  shellCall('G-pr', 'claude', 'Bash', 'toolu_p3', 'gh pr merge 208 --squash', null, { response: { stdout: '✓ Squashed and merged pull request o/r#208 (x)', stderr: '' } });
  await resolveGitWork();
  const { prs } = sessionSummary(sessions.get('G-pr')).git;
  assert.equal(prs.length, 1);
  assert.deepEqual({ ...prs[0], ts: undefined, seq: undefined }, { number: 208, repo: 'o/r', url: 'https://github.com/o/r/pull/208', ts: undefined, seq: undefined });
  assert.ok(prs[0].seq > created); // the result of the call that first named it

  const exported = sessionExport(sessions.get('G-pr')).git;
  assert.deepEqual(exported.pullRequests, [{ number: 208, repo: 'o/r', url: 'https://github.com/o/r/pull/208', turn: 2 }]);
  assert.equal(exported.commits.length, 1);
  assert.deepEqual({ ...exported.commits[0], sha: undefined, time: undefined }, { sha: undefined, subject: 'feat: v', branch: 'main', time: undefined, turn: 1 });
});

test('a PR on a GitHub Enterprise host, then merged: one PR, with its own URL', () => {
  send('G-ghe', 'claude', 'SessionStart', { cwd: repo });
  shellCall('G-ghe', 'claude', 'Bash', 'toolu_e1', 'gh pr create --fill', null, { response: { stdout: 'https://github.example.com/o/r/pull/5\n', stderr: '' } });
  shellCall('G-ghe', 'claude', 'Bash', 'toolu_e2', 'gh pr merge 5 --auto --squash', null, { response: { stdout: '✓ Pull request o/r#5 will be automatically merged via squash when all requirements are met', stderr: '' } });
  const { prs } = sessionSummary(sessions.get('G-ghe')).git;
  assert.deepEqual(prs.map(pr => pr.url), ['https://github.example.com/o/r/pull/5']);
});

test('a branch deleted after its merge: the branch HEAD was on when the commit was made', () => {
  const { commitsOfReflog } = require('../../server/lib/features/git/git-repository');
  const line = (sha, selector, action, subject = '') => [sha, '1797117164', selector, action, subject].join('\x1f');
  const reflog = [ // newest first, as git prints it
    line('c3', 'HEAD@{0}', 'checkout: moving from feat/x to main'),
    line('c2', 'HEAD@{1}', 'commit: fix: two', 'fix: two'),
    line('c1', 'HEAD@{2}', 'commit: fix: one', 'fix: one'),
    line('c0', 'HEAD@{3}', 'checkout: moving from main to feat/x'),
    line('c9', 'HEAD@{4}', 'commit: detached', 'detached'),
    line('c8', 'HEAD@{5}', 'checkout: moving from main to c8c8c8c8'),
    line('c2', 'refs/remotes/origin/feat/x@{0}', 'update by push'),
  ].join('\n');
  const branches = Object.fromEntries(commitsOfReflog(reflog).map(commit => [commit.subject, commit.branch]));
  assert.deepEqual(branches, { 'fix: two': 'feat/x', 'fix: one': 'feat/x', detached: null });
});
