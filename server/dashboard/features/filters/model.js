'use strict';
// Session Observer dashboard — what the search box matches in a session (its names, its folder and its id), and the
// project filter. The session list, Home, Usage and All activity show the sessions that match.

// whether the session matches the search text (state.searchText, already lowercased); with no text, every session does
/**
 * @param {DashboardSession} session
 * @param {string} [search]
 */
function sessionMatchesSearch(session, search = state.searchText) {
  return !search || [session.agentType, session.title, session.firstPrompt, session.cwd, session.id]
    .join(' ').toLowerCase().includes(search);
}

// ---- the project filter: a project is a session's folder, as the headings of the sessions list have it

const NO_PROJECT = ':none'; // the choice of the sessions with no folder (no folder is named so)

// a folder without the separators at its end: D:\repo and D:\repo\ are one project. '' : no folder
/** @param {string | null | undefined} folder */
const projectKeyOf = folder => String(folder || '').replace(/(?<=[^\\/:])[\\/]+$/, '');
/** @param {FilteredSession} session */
const projectChoiceOf = session => projectKeyOf(session.cwd) || NO_PROJECT;

// the project filter: an empty choice shows every project. A session that is not loaded is in none
/** @param {FilteredSession | null | undefined} session */
const isProjectShown = session => !state.project || (!!session && projectChoiceOf(session) === state.project);

// the project filter, for an event: its session's project. A new session's first events come before the session
// itself, so until the page has it, the event's own folder says
/** @param {DashboardEvent} event */
const isEventProjectShown = event =>
  isProjectShown(state.sessions.get(event.session_id) || (event.data?.cwd ? { cwd: event.data.cwd } : null));

// The project filter's choices, from the loaded sessions: [{ value, label, title }], A–Z by name, no folder last. Two
// folders with the same name show their path too. selected stays a choice when no loaded session is from it.
/**
 * @param {DashboardSession[]} sessions
 * @param {string} [selected]
 */
function projectChoices(sessions, selected = '') {
  /** @type {Map<string, DashboardSession | null>} */
  const folders = new Map(sessions.map(session => [projectChoiceOf(session), session]));
  if (selected && !folders.has(selected)) folders.set(selected, null);
  /** @param {string} value */
  const nameOf = value => (value === NO_PROJECT ? '' : baseName(value) || value);
  /** @param {string} name */
  const sameName = name => [...folders.keys()].filter(value => value !== NO_PROJECT && nameOf(value).toLowerCase() === name.toLowerCase()).length > 1;
  return [...folders.keys()]
    .sort((a, b) => (nameOf(a) || '\uffff').localeCompare(nameOf(b) || '\uffff', undefined, { sensitivity: 'base' }) || a.localeCompare(b))
    .map(value => {
      const name = nameOf(value);
      if (value === NO_PROJECT) return { value, label: TEXT.noProject, title: '' };
      return { value, label: sameName(name) ? `${name} — ${value}` : name, title: value };
    });
}

// the filter shows when the loaded sessions are from more than one project, or when one is picked
const seesSeveralProjects = () => new Set([...state.sessions.values()].map(projectChoiceOf)).size > 1;
