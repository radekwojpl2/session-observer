// Limits service: the usage limits as they are now, and the message to the open pages when one changes.
'use strict';
/** @import { Limit } from './limit-types' */
const { broadcast } = require('../web/live-messages');
const { readLimits } = require('./limits-repository');

// after its reset time a reading says nothing about the new window: how much is used is not known, which is not 0
/** @type {(now?: number) => Limit[]} */
const currentLimits = (now = Date.now()) => readLimits().map(limit =>
  (limit.resetsAt && Date.parse(limit.resetsAt) <= now ? { ...limit, usedPercent: null, reached: false } : limit));

let lastSent = '[]';

// tells the open pages when a limit has a new reading or its window was reset. It looks at the files: a status line
// script writes them outside the server.
function sendChangedLimits() {
  const limits = currentLimits();
  const text = JSON.stringify(limits);
  if (text === lastSent) return;
  lastSent = text;
  broadcast('limits', { limits });
}

module.exports = { currentLimits, sendChangedLimits };
