'use strict';
// Session Observer dashboard — the Git card of a session's Overview: the commits its `git commit` calls made and the
// pull requests it opened, viewed or merged (the server finds them: server/lib/features/git). A row opens the turn that
// made it; a PR's number opens the PR.
const SHA_SHOWN = 7;

function commitRowHtml(commit) {
  const branch = commit.branch || TEXT.gitWork.noBranch;
  const tooltip = [commit.sha, commit.subject, `${branch} · ${formatTime(commit.time)}`, commit.folder, TEXT.gitWork.openTurn].filter(Boolean).join('\n');
  return `<div class="vrow" data-seq="${commit.seq}" ${tooltipAttribute(tooltip)}>
    <span class="a">${iconSvg('git')}<span class="mono d">${escapeHtml(commit.sha.slice(0, SHA_SHOWN))}</span> ${escapeHtml(commit.subject)}</span><span class="b"><span class="mono">${escapeHtml(branch)}</span> · ${escapeHtml(formatTime(commit.time))}</span></div>`;
}

function prRowHtml(pr) {
  const done = [pr.created ? TEXT.gitWork.opened : '', pr.merged ? TEXT.gitWork.merged : ''].filter(Boolean).join(' · ');
  return `<div class="vrow" data-seq="${pr.seq}" ${tooltipAttribute(`${pr.url}\n${TEXT.gitWork.openTurn}`)}>
    <span class="a">${techBadgeIcon('github')}<a class="mono" href="${escapeHtml(pr.url)}" target="_blank" rel="noopener noreferrer">#${pr.number}</a> <span class="d">${escapeHtml(pr.repo)}</span></span><span class="b">${escapeHtml(done)}</span></div>`;
}

// the card, or '' when the session made no commit and worked on no PR
function gitCardHtml(session) {
  const commits = session?.git?.commits || [], prs = session?.git?.prs || [];
  if (!commits.length && !prs.length) return '';
  const note = [commits.length ? countOf(commits.length, 'commit') : '', prs.length ? countOf(prs.length, 'pullRequest') : ''].filter(Boolean).join(' · ');
  const rows = [...prs.map(prRowHtml), ...[...commits].reverse().map(commitRowHtml)];
  return overviewCardHtml(escapeHtml(TEXT.groups.git), escapeHtml(note), listHtml(rows), true);
}
