// What models cost, and what a session's model steps cost.

// USD per million tokens
export interface Rates {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  cache_write_1h: number;
}

// long: the rates of a request whose prompt is over `above` tokens
export interface Price extends Rates {
  long?: Rates & { above: number };
}

export interface SessionCost {
  usd: number;
  priced: number;
  unpriced: number;
  reported: number;
}
