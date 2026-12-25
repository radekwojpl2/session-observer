// What the dashboard scripts get from outside: the browser. TypeScript's own `dom` types describe it; these make a few
// of them say what the page needs. A name that a dashboard script defines never goes here.

// what the server or the browser's storage holds is `unknown`, not `any`, until the code says or checks what it is
interface JSON {
  parse(text: string, reviver?: (this: any, key: string, value: any) => any): unknown;
}
interface Body {
  json(): Promise<unknown>;
}

// a selector finds one of the page's HTML elements. The Route's SVG elements are found this way too: the code uses only
// what they share with HTML ones (dataset, classList, getBoundingClientRect…).
interface ParentNode {
  querySelector<Found extends Element = HTMLElement>(selectors: string): Found | null;
  querySelectorAll<Found extends Element = HTMLElement>(selectors: string): NodeListOf<Found>;
}
interface Element {
  closest<Found extends Element = HTMLElement>(selectors: string): Found | null;
}

// a missing key or value is in no map and no set: asking for one is no mistake
interface Map<K, V> {
  get(key: K | null | undefined): V | undefined;
  has(key: K | null | undefined): boolean;
  delete(key: K | null | undefined): boolean;
}
interface Set<T> {
  has(value: T | null | undefined): boolean;
}
