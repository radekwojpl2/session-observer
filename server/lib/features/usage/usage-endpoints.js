// Usage endpoints (HTTP).
//   GET /api/usage?from=<YYYY-MM-DD>&to=<YYYY-MM-DD>[&tz=<IANA time zone>]
//       what each session cost and used per day, in that time zone (UTC when it is missing or unknown):
//       { from, to, timeZone, days: [{ day, session, tags, prompts, models: { <model>: { usd, unpriced, steps, input,
//       output, cache_read, cache_write } } }] }. Only the sessions in memory count: the dashboard says which days
//       are loaded (GET /api/history). tags: the session's tags (features/tags); the dashboard groups by them (Topic):
//       a session with 2 tags gives half of its prompts, cost and tokens to each.
'use strict';
/** @import { Endpoint } from '../web/web-types' */
const { sendAnswer, sendError } = require('../web/http');
const service = require('./usage-service');

/** @type {Endpoint} */
function getUsage(request, response, url) {
  const params = url.searchParams;
  const usage = service.usageByDay({ from: params.get('from'), to: params.get('to'), timeZone: params.get('tz') });
  if (!usage) return sendError(response, 400, `from and to are days (YYYY-MM-DD), from before to, at most ${service.DAYS_MAX} days`);
  sendAnswer(response, 'GET /api/usage', usage);
}

module.exports = { getUsage };
