// The answer of POST /api/sessions/<id>/explain, as it is written: one of these as JSON on each line.
export type ExplanationLine =
  | { type: 'start'; model: string; cut: boolean } // cut: part of the input was left out to fit
  | { type: 'text'; text: string } // the answer so far, instead of the text before
  | { type: 'done' }
  | { type: 'error'; kind: string; message: string };
