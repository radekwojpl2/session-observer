// The window of a running agent: its newest picture, or the text of its console.
interface ScreenText {
  cols: number;
  rows: number;
  cursor: [character: number, row: number] | null;
  lines?: [text: string, colors: number][][];
}

interface ScreenShot {
  url?: string; // object URL of the newest picture
  window?: string | null; // which window it is
  reason?: string | null; // why there is no picture
  minimized?: boolean;
  inFront?: boolean | null; // its tab is; null: can't tell
  screen?: ScreenText;
  textReason?: string | null; // why there is no text
  noConsoleAt?: number | null; // when the server said it has no console
}
