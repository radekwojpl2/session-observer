'use strict';
// Session Observer dashboard — the Processes card of a session's Overview: the agent and the programs under it, or the
// ones it left running, each with its CPU use, memory and start. It opens and closes; closed, nothing is read.

// the badge of a session that left programs running, in the sessions list and on Home, or ''. short: only the number
/**
 * @param {DashboardSession} session
 * @param {boolean} [short]
 */
function leftRunningBadgeHtml(session, short = false) {
  if (!session.leftRunning) return '';
  const label = escapeHtml(TEXT.processes.leftRunning(session.leftRunning));
  return `<span class="left-running" title="${label}"${short ? ` aria-label="${label}"` : ''}>⚠ ${short ? session.leftRunning : label}</span>`;
}

/** @param {ShownProgram} program */
function processRowHtml(program) {
  const text = TEXT.processes, cpu = program.cpu;
  const badge = program.isAgent ? ` <span class="proc-agent">${escapeHtml(text.agent)}</span>` : '';
  return `<tr><td class="proc-name" style="--depth:${program.depth}" ${tooltipAttribute(`${program.name} ${program.args}`.trim())}><b>${escapeHtml(program.name)}</b>${badge} <span class="mono">${escapeHtml(program.args)}</span></td>`
    + `<td>${program.pid}</td><td>${cpu === null ? '–' : `${cpu}%`}<span class="proc-bar"><i style="width:${Math.min(100, cpu || 0)}%"></i></span></td>`
    + `<td>${escapeHtml(formatBytes(program.memory))}</td><td>${program.started ? escapeHtml(formatAgo(program.started)) : '–'}</td></tr>`;
}

/** @param {ShownProgram[]} programs */
const processesTableHtml = programs => {
  const text = TEXT.processes, heads = [text.program, text.pid, text.cpu, text.memory, text.started];
  return `<table class="proc"><thead><tr>${heads.map(head => `<th>${escapeHtml(head)}</th>`).join('')}</tr></thead><tbody>${programs.map(processRowHtml).join('')}</tbody></table>`;
};

// what the card says beside its title, and its body
/** @param {DashboardSession} session */
function processesParts(session) {
  const text = TEXT.processes, { data, error } = processesView;
  if (isProcessesShut) return ['', ''];
  if (processesView.sessionId !== session.id) return ['', noneHtml(text.reading)];
  if (error) return ['', noneHtml(text.cantRead(error))];
  const { state: agentState, count, programs } = /** @type {SessionPrograms} */ (data);
  if (!programs.length) return ['', noneHtml(text[agentState === 'running' ? 'stopped' : agentState])];
  const memory = programs.reduce((total, program) => total + program.memory, 0), cpu = programs.reduce((total, program) => total + (program.cpu || 0), 0);
  const sums = `${text.cpu} ${cpu}% · ${formatBytes(memory)}`, foot = `<div class="proc-foot">${escapeHtml(text.note)}</div>`;
  if (agentState !== 'stopped') return [`${text.running(count)} · ${sums}`, processesTableHtml(programs) + foot];
  return [`${text.leftRunning(count)} · ${sums}`, `<div class="proc-left"><b>${escapeHtml(text.leftRunning(count))}.</b> ${escapeHtml(text.leftHelp)}</div>${processesTableHtml(programs)}${foot}`];
}

/** @param {DashboardSession} session */
function processesCardHtml(session) {
  const [note, body] = processesParts(session), label = escapeHtml(isProcessesShut ? TEXT.expand : TEXT.collapse);
  const toggle = `<button class="proc-toggle" type="button" data-processes-toggle aria-expanded="${!isProcessesShut}" title="${label}" aria-label="${label}">${isProcessesShut ? '▸' : '▾'}</button>`;
  return `<div class="vcard wide" id="processesCard"><div class="vh">${toggle}${escapeHtml(TEXT.processes.title)}<span>${escapeHtml(note)}</span></div>${body}</div>`;
}
