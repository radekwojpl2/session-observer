'use strict';
// Session Observer dashboard — what the server answers and sends, by the list the server itself sends by
// (server/lib/features/web/api-types.d.ts). A route is "<method> <path>" as the list names it, so an answer always has the
// type of the URL it came from. These are the only places that say what an answer is: nothing else casts one.

// the URL of a route: the params it names in its path (<id>) go there, the others in the query
/** @type {<Route extends ApiRoute>(route: Route, params: RouteParams<Route>) => string} */
function serverUrl(route, params) {
  /** @type {Map<string, string>} */
  const rest = new Map(Object.entries(params));
  const path = route.slice(route.indexOf(' ') + 1).replace(/<(\w+)>/g, (_, name) => {
    const value = rest.get(name) ?? '';
    rest.delete(name);
    return encodeURIComponent(value);
  });
  return rest.size ? `${path}?${new URLSearchParams([...rest])}` : path;
}

// why a request failed: the server's error message, or the HTTP status when the reply is not JSON
/** @type {(response: Response) => Promise<string>} */
const failureOfResponse = async response => /** @type {{ error?: string }} */ (await response.json().catch(() => ({}))).error || `HTTP ${response.status}`;

// what a response of the route holds: its answer, or why there is none
/** @type {<Route extends ApiRoute>(route: Route, response: Response) => Promise<ServerAnswer<Route>>} */
async function readAnswer(route, response) {
  const { status } = response;
  if (!response.ok) return { answer: null, error: await failureOfResponse(response), status };
  return { answer: /** @type {ApiAnswers[typeof route]} */ (await response.json()), error: null, status };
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

// calls take() with each live message of that name
/** @type {<Name extends keyof LiveMessages>(stream: EventSource, name: Name, take: (message: LiveMessages[Name]) => void) => void} */
function onLiveMessage(stream, name, take) {
  stream.addEventListener(name, message => take(/** @type {LiveMessages[typeof name]} */ (JSON.parse(message.data))));
}
