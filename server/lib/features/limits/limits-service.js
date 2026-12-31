// Limits service: the usage limits as they are now, and the message to the open pages when one changes.
'use strict';
/** @import { Limit, LimitsAgent } from './limit-types' */
const { AGENT_IDS, agentInstaller, agentServer } = require('../../agents/registry');
const { broadcast } = require('../web/live-messages');
const { readLimits } = require('./limits-repository');

// after its reset time a reading says nothing about the new window: how much is used is not known, which is not 0
/** @type {(now?: number) => Limit[]} */
const currentLimits = (now = Date.now()) => readLimits().map(limit =>
  (limit.resetsAt && Date.parse(limit.resetsAt) <= now ? { ...limit, usedPercent: null, reached: false } : limit));

// an agent with no installer (Claude Code) loads Session Observer as a plugin
/** @type {(id: string) => boolean} */
function isInstalled(id) {
  try {
    const installer = agentInstaller(id);
    return !installer || Boolean(installer.installed());
  } catch { return false; }
}

// the agents that Session Observer is installed for
/** @type {() => LimitsAgent[]} */
const limitsAgents = () => AGENT_IDS.filter(isInstalled).map(agent => ({ agent, setup: agentServer(agent)?.limitsSetup?.() ?? null }));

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

module.exports = { currentLimits, limitsAgents, sendChangedLimits };
