// The types of the dashboard's text. The English table (translations/en.js) sets them: a text added there has its type.

// A table, or a group in one: texts, functions that put values in a text, and groups. The values are `any` inside the
// tables only, so that a new text needs no types; who uses TEXT gets the stricter TextValue.
interface TextGroup {
  [key: string]: string | ((...values: any[]) => string) | TextGroup;
}

// what a text can have put in it: no objects
type TextValue = string | number | boolean | null | undefined;

// the texts of the English table, whose functions take as many values as the English ones
type TextOf<Group, Value> = {
  [Key in keyof Group]: Group[Key] extends (...values: infer Values) => string
    ? (...values: { [Index in keyof Values]: Value }) => string
    : Group[Key] extends string ? string : TextOf<Group[Key], Value>;
};

type TextTable = TextOf<typeof ENGLISH_TEXT, any>; // one language's: every text of the English one
type PageText = TextOf<typeof ENGLISH_TEXT, TextValue>; // TEXT

// `noun` in a table: pluralNoun() with the table's language filled in
type PluralForms = (one: string, few?: string, many?: string) => (count: number) => string;
