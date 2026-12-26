// An agent as GET /api/agents lists it: its manifest and its tools, and the events of the contract that it sends.
type DashboardAgent = import('../../../lib/agents/kit/agent-types').Agent & { events?: string[] };
// the fields of the manifest that name a text of the page
type AgentNoteField = 'contextNoteKey' | 'noSystemNoteKey';
