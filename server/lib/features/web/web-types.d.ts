// The functions that answer HTTP requests (routes.js).
import type { IncomingMessage, ServerResponse } from 'http';

export type Request = IncomingMessage;
export type Response = ServerResponse;

// answers one path, whatever the method
export type Endpoint = (request: Request, response: Response, url: URL) => void | Promise<void>;

// answers the requests that are its own; false when this one is not
export type Handler = (request: Request, response: Response, url: URL) => boolean;
