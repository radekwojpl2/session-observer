'use strict';
// Session Observer dashboard — Compare, what each session left behind, in numbers: the programs it left running, its
// scratchpad, worktrees and untracked files (features/processes and features/left-behind show which). Less is better.

/** @param {DashboardSession} session */
const comparedPrograms = session => compareSourceOf('programs', session).data;
/** @param {DashboardSession} session */
const comparedLeftovers = session => compareSourceOf('left', session).data;

// the size of the scratchpad; undefined for an agent that has none to report. A folder that is gone holds nothing
/** @param {DashboardSession} session */
function scratchpadBytes(session) {
  const data = comparedLeftovers(session);
  return data && session.scratchpad ? data.scratchpad?.bytes ?? 0 : undefined;
}

/** @type {Record<'programs' | 'scratchpad' | 'worktrees' | 'untracked', CompareNumber>} */
const COMPARE_LEFT_METRICS = {
  // while the agent runs, its programs are not left behind
  programs: { id: 'programs', group: 'left', value: session => { const data = comparedPrograms(session); return data?.state === 'stopped' ? data.count : undefined; }, format: String, lessIsBetter: true, absolute: true },
  scratchpad: { id: 'scratchpad', group: 'left', value: scratchpadBytes, format: formatBytes, lessIsBetter: true, absolute: true, partial: session => !!comparedLeftovers(session)?.scratchpad?.moreFiles },
  worktrees: { id: 'worktrees', group: 'left', value: session => comparedLeftovers(session)?.worktrees.length, format: String, lessIsBetter: true, absolute: true },
  untracked: { id: 'untracked', group: 'left', value: session => comparedLeftovers(session)?.untracked.count, format: String, lessIsBetter: true, absolute: true },
};

// every value of every session is known, and there is nothing
/** @param {DashboardSession[]} sessions */
const isNothingLeft = sessions => sessions.every(session => !comparedLeftovers(session)?.scratchpad?.files
  && Object.values(COMPARE_LEFT_METRICS).every(metric => metric.value(session, null) === 0));
