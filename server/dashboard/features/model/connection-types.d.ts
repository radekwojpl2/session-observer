// Settings → Model: the server's state, and the form before it is saved.
type ModelState = import('../../../lib/features/model/model-types').ModelState;
type ModelTestResult = import('../../../lib/features/model/model-types').TestResult;

interface ModelDraft {
  provider: string;
  url: string;
  model: string;
  key: string;
  removeKey: boolean;
  contextTokens: number;
}

// what a save, a test or a delete came to
interface ActionResult {
  ok: boolean;
  text: string;
}

interface ModelConnectionView {
  answer: ModelState | null;
  error: string | null;
  draft: ModelDraft | null;
  models: string[] | null;
  modelsError: string | null;
  modelsFor: string | null;
  busy: 'save' | 'test' | null;
  result: ActionResult | null;
}
