// An error the model was asked to explain, and its answer so far.
interface Explanation {
  key: string;
  sessionId: string;
  seq: number;
  state: 'wait' | 'stream' | 'done' | 'stopped' | 'failed';
  answer: string;
  model: string;
  cut: boolean;
  error: string;
  shown: boolean;
  controller: AbortController | null;
}

// a line of the answer (POST /api/sessions/<id>/explain)
interface ExplanationLine {
  type?: 'start' | 'text' | 'done' | 'error';
  model?: string;
  cut?: boolean;
  text?: string;
  message?: string;
  kind?: string;
}
