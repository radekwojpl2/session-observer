// The types of the events in the log, made from the event contract (event-contract.js): a field is added there, never here.
import type { COMMON, ENVELOPE, EVENTS } from './event-contract';

// what a field of each contract type holds
export interface FieldValues {
  string: string;
  number: number;
  boolean: boolean;
  object: Record<string, unknown>;
  array: unknown[];
  any: unknown;
}

export interface FieldSpec {
  type: keyof FieldValues;
  required: boolean;
  about: string;
}

export interface EventSpec {
  category: string | null;
  agents: string[];
  about: string;
  fields: Record<string, FieldSpec>;
}

type ValueOf<Spec> = Spec extends { type: infer Type extends keyof FieldValues } ? FieldValues[Type] : never;

// a list of contract fields → the object that has them; one that is not required can be missing or null
type FieldsOf<Specs> = {
  [Name in keyof Specs as Specs[Name] extends { required: true } ? Name : never]: ValueOf<Specs[Name]>;
} & {
  [Name in keyof Specs as Specs[Name] extends { required: true } ? never : Name]?: ValueOf<Specs[Name]> | null;
};

export type EventName = keyof typeof EVENTS;

// the `data` of an event: EventData<'ModelStep'>
export type EventData<Name extends EventName> = FieldsOf<(typeof EVENTS)[Name]['fields']> & FieldsOf<typeof COMMON>;

// an agent session that started another one
export interface ParentSession {
  agent: string;
  session_id: string;
  tool_call_id?: string;
}

// a line of the log, whatever its event
export type LoggedEvent = Omit<FieldsOf<typeof ENVELOPE>, 'parents'> & { parents?: ParentSession[] | null };

// a line of the log with an event of the contract; KnownEvent alone is any of them, told apart by `event`
export type KnownEvent<Name extends EventName = EventName> = {
  [Each in Name]: Omit<LoggedEvent, 'event' | 'data'> & { event: Each; data: EventData<Each> };
}[Name];

// every field of every event, each optional: what code that takes events of any kind can read
type AllFields = {
  [Name in EventName]: (typeof EVENTS)[Name]['fields'];
}[EventName] | typeof COMMON;
type NameOf<Specs> = Specs extends unknown ? keyof Specs : never;
type ValueIn<Specs, Name extends PropertyKey> = Specs extends unknown ? (Name extends keyof Specs ? ValueOf<Specs[Name]> : never) : never;
export type AnyEventData = { [Name in NameOf<AllFields>]?: ValueIn<AllFields, Name> | null };
