// omp's extension events, as contract events: pi's translation (agents/pi/translate.js), created with agent 'omp',
// which adds what omp has of its own: subagents in sessions of their own, and session_stop ending the main turn.
'use strict';
const { createPiTranslator } = require('../pi/translate');

const createOmpTranslator = options => createPiTranslator({ ...options, agent: 'omp' });

module.exports = { createOmpTranslator };
