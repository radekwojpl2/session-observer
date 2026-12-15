'use strict';
// Session Observer dashboard — what the search box matches in a session: its names, its folder and its id. The session
// list, Home and Usage show the sessions that match.

// whether the session matches the search text (state.searchText, already lowercased); with no text, every session does
function sessionMatchesSearch(session, search = state.searchText) {
  return !search || [session.agentType, session.title, session.firstPrompt, session.cwd, session.id]
    .join(' ').toLowerCase().includes(search);
}
