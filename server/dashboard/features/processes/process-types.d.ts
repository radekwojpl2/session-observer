// The programs a session runs, or left running (GET /api/sessions/<id>/processes).
type ShownPrograms = import('../../../lib/features/processes/session-program-types').ShownPrograms;
type ShownProgram = ShownPrograms['programs'][number];
type SessionPrograms = ShownPrograms & { state: 'running' | 'stopped' | 'unknown' | 'unsupported' };

interface ProcessesView {
  sessionId: string | null;
  readAt: number;
  loading: boolean;
  data: SessionPrograms | null;
  error: string | null;
}

interface ProcessesView {
  sessionId: string | null;
  readAt: number;
  loading: boolean;
  data: SessionPrograms | null;
  error: string | null;
}

interface ProcessesView {
  sessionId: string | null;
  readAt: number;
  loading: boolean;
  data: SessionPrograms | null;
  error: string | null;
}
