// What each URL of the API answers, and what each message of the live updates holds. The server sends by this list
// (sendAnswer in http.js, broadcast in live-messages.js) and the dashboard reads by it (building-blocks/server-answers.js),
// so a change of an answer that only one side makes fails the type check. The types themselves are the features'.
// An error is not here: any URL can answer { error } with a status of 400 or more (sendError in http.js). Nor is
// POST /api/sessions/<id>/explain, which answers line by line: the page checks each line (features/explanations/model.js).
import type { NoContext, PublicAgent, SessionContext } from '../../agents/kit/agent-types';
import type { FocusResult, WindowPicture, WindowText } from '../../building-blocks/process-types';
import type { Report, SessionReport } from '../analyses/analysis-types';
import type { FileDiff, SessionChanges } from '../changes/change-types';
import type { DeletedDays, LogHistory } from '../event-log/event-log-types';
import type { SentExport } from '../export/export-types';
import type { KeptPackage, LeftOfAllSessions, LeftOfSession } from '../left-behind/left-behind-types';
import type { Limit, LimitsAgent, ReadNowResult } from '../limits/limit-types';
import type { ListedModels, ModelState, TestResult } from '../model/model-types';
import type { ProgramsLeftRunning, SessionPrograms } from '../processes/session-program-types';
import type { SessionEvent, SessionSummary } from '../sessions/session-types';
import type { StorageUse } from '../storage/storage-types';
import type { TagState } from '../tags/tag-types';
import type { UpdateStatus } from '../updates/update-types';
import type { UsageOfDays } from '../usage/usage-types';

// "<method> <path>", with <name> for a part of the path that is a value
export interface ApiAnswers {
  'GET /api/health': { ok: true; version: string | null; port: number; log: string; sessions: number };
  'GET /api/agents': PublicAgent[];
  'GET /api/sessions': SessionSummary[];
  'DELETE /api/sessions/<id>': { ok: true };
  'PUT /api/sessions/<id>/pin': { pinned: boolean };
  'DELETE /api/sessions/<id>/pin': { pinned: boolean };
  'POST /api/sessions/<id>/focus': FocusResult;
  'GET /api/sessions/<id>/picture': Omit<WindowPicture, 'image'>; // when there is no picture; else the answer is a JPEG
  'GET /api/sessions/<id>/text': WindowText;
  'PUT /api/sessions/<id>/tags': { tags: string[] };
  'GET /api/sessions/<id>/analyses': Report[];
  'PUT /api/sessions/<id>/analyses/<kind>': { ok: true; kind: string; view: string };
  'DELETE /api/sessions/<id>/analyses/<kind>': { ok: true };
  'GET /api/sessions/<id>/left-behind': LeftOfSession;
  'GET /api/sessions/<id>/left-behind/packages': KeptPackage[];
  'GET /api/sessions/<id>/processes': SessionPrograms;
  'GET /api/events': SessionEvent[];
  'GET /api/history': LogHistory;
  'POST /api/history/older': LogHistory;
  'POST /api/clear': { ok: true };
  'GET /api/context': SessionContext | NoContext;
  'GET /api/changes': SessionChanges;
  'GET /api/changes/diff': FileDiff;
  'GET /api/export': SentExport;
  'GET /api/analyses': SessionReport[];
  'GET /api/usage': UsageOfDays;
  'GET /api/limits': Limit[];
  'GET /api/limits/agents': LimitsAgent[];
  'PUT /api/limits/read-now': { agents: LimitsAgent[] };
  'POST /api/limits/read-now': ReadNowResult;
  'GET /api/storage': StorageUse;
  'POST /api/storage/delete-before': DeletedDays;
  'GET /api/storage/left-behind': LeftOfAllSessions;
  'GET /api/storage/left-behind/packages': KeptPackage[];
  'PUT /api/storage/left-behind/packages/<id>/keep': { kept: boolean };
  'DELETE /api/storage/left-behind/packages/<id>/keep': { kept: boolean };
  'GET /api/processes/left-running': ProgramsLeftRunning;
  'GET /api/update': UpdateStatus;
  'GET /api/model': ModelState;
  'PUT /api/model': ModelState;
  'POST /api/model/models': ListedModels;
  'POST /api/model/test': TestResult;
  'GET /api/tags': TagState;
  'PUT /api/tags': TagState;
  'POST /api/tags/again': { queued: number };
}

export type ApiRoute = keyof ApiAnswers;

// the messages of GET /api/stream, by their event name
export interface LiveMessages {
  hello: { version: string | null; canPictureWindows: boolean; startedAt: number }; // the first one
  session: SessionSummary;
  'session-deleted': { id: string };
  event: SessionEvent;
  history: LogHistory;
  analyses: { id: string; reports: Report[] };
  model: ModelState;
  tags: TagState;
  limits: { limits: Limit[] };
  reset: Record<string, never>;
}
