// JSON.parse gives `unknown`, not TypeScript's `any`: what it read came from outside, so json-guards.js narrows it.
interface JSON {
  parse(text: string, reviver?: (this: any, key: string, value: any) => any): unknown;
}
