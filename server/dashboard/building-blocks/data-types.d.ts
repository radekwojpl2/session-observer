// What the server sends the page, by the types the server itself is checked with (server/lib/).
type DashboardSession = import('../../lib/features/sessions/session-types').SessionSummary;
// an event as sent; DashboardEvent is what the page makes of it (features/events/page-types.d.ts)
type SentEvent = import('../../lib/features/sessions/session-types').SessionEvent;
type OlderDays = Pick<import('../../lib/features/event-log/event-log-types').LogHistory, 'loadedFrom' | 'olderDays'>;

// ---- what each URL answers and each live message holds (building-blocks/server-answers.js)
type ApiAnswers = import('../../lib/features/web/api-types').ApiAnswers;
type ApiRoute = import('../../lib/features/web/api-types').ApiRoute;
type LiveMessages = import('../../lib/features/web/api-types').LiveMessages;

// the routes that answer a list
type ListAnswers = { [Route in ApiRoute as ApiAnswers[Route] extends unknown[] ? Route : never]: true };
type ServerAnswer<Route extends ApiRoute> = { answer: ApiAnswers[Route]; error: null; status: number } | { answer: null; error: string; status: number };

// the names in a route's path: "id" and "kind" of "GET /api/sessions/<id>/analyses/<kind>"
type NamesInPath<Route extends string> = Route extends `${string}<${infer Name}>${infer Rest}` ? Name | NamesInPath<Rest> : never;
// a value for each of them, and what goes in the query
type RouteParams<Route extends ApiRoute> = Record<NamesInPath<Route>, string> & Record<string, string>;
