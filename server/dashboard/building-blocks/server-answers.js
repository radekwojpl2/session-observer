'use strict';
// Session Observer dashboard — what the server answers and sends, by the list the server itself sends by
// (server/lib/features/web/api-types.d.ts). A route is "<method> <path>" as the list names it, so an answer always has the
// type of the URL it came from. These are the only places that say what an answer is: nothing else casts or checks one.

// the URL of a route: the params it names in its path (<id>) go there, the others in the query
/** @type {<Route extends ApiRoute>(route: Route, params: RouteParams<Route>) => string} */
function serverUrl(route, params) {
  /** @type {Map<string, string>} */
  const rest = new Map(Object.entries(params));
  const path = route.slice(route.indexOf(' ') + 1).replace(/<(?<name>\w+)>/g, (_, name) => {
    const value = rest.get(name) ?? '';
    rest.delete(name);
    return encodeURIComponent(value);
  });
  return rest.size ? `${path}?${new URLSearchParams([...rest])}` : path;
}

// why a request failed: the server's error message, or the HTTP status when the reply is not JSON
/** @type {(response: Response) => Promise<string>} */
async function failureOfResponse(response) {
  /** @type {unknown} */
  const body = await response.json().catch(() => null);
  return isRecord(body) && isString(body.error) && body.error ? body.error : `HTTP ${response.status}`;
}

// The routes that answer a list; all others answer an object. The type check holds this to the list of answers.
/** @type {ListAnswers} */
const LIST_ANSWERS = {
  'GET /api/agents': true, 'GET /api/sessions': true, 'GET /api/events': true, 'GET /api/analyses': true, 'GET /api/limits': true, 'GET /api/limits/agents': true, 'GET /api/sessions/<id>/analyses': true,
  'GET /api/sessions/<id>/left-behind/packages': true, 'GET /api/storage/left-behind/packages': true,
};
// Whether an answer is a list or an object, as its route says. A light check: the type check already holds the server to
// the fields, so this is for a page left open while the server was updated.
/**
 * @template {ApiRoute} Route
 * @param {Route} route
 * @param {unknown} answer
 * @returns {answer is ApiAnswers[Route]}
 */
const isAnswerOf = (route, answer) => (Object.hasOwn(LIST_ANSWERS, route) ? Array.isArray(answer) : isRecord(answer));

// what a response of the route holds: its answer, or why there is none
/** @type {<Route extends ApiRoute>(route: Route, response: Response) => Promise<ServerAnswer<Route>>} */
async function readAnswer(route, response) {
  const { status } = response;
  if (!response.ok) return { answer: null, error: await failureOfResponse(response), status };
  const answer = await response.json();
  return isAnswerOf(route, answer) ? { answer, error: null, status } : { answer: null, error: 'unexpected answer: reload the page', status };
}

// asks the server. Like fetch, it throws only when no answer came
/** @type {<Route extends ApiRoute>(route: Route, params: RouteParams<Route>, body?: unknown) => Promise<ServerAnswer<Route>>} */
async function askServer(route, params, body) {
  const method = route.slice(0, route.indexOf(' '));
  const sent = body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  return readAnswer(route, await fetch(serverUrl(route, params), { method, ...sent }));
}

// the same for a caller that catches: an error of the server is thrown too
/** @type {<Route extends ApiRoute>(route: Route, params: RouteParams<Route>, body?: unknown) => Promise<ApiAnswers[Route]>} */
async function answerOrThrow(route, params, body) {
  const { answer, error } = await askServer(route, params, body);
  if (error !== null) throw new Error(error);
  return answer;
}

// each live message is an object
/**
 * @template {keyof LiveMessages} Name
 * @param {Name} _name
 * @param {unknown} message
 * @returns {message is LiveMessages[Name]}
 */
const isLiveMessage = (_name, message) => isRecord(message);

// calls take() with each live message of that name
/** @type {<Name extends keyof LiveMessages>(stream: EventSource, name: Name, take: (message: LiveMessages[Name]) => void) => void} */
function onLiveMessage(stream, name, take) {
  stream.addEventListener(name, sent => {
    const message = JSON.parse(sent.data);
    if (isLiveMessage(name, message)) take(message);
  });
}
