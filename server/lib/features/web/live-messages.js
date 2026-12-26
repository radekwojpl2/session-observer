// The live updates as the features send them: each message holds what api-types.d.ts says.
'use strict';
/** @import { LiveMessages } from './api-types' */
const liveUpdates = require('../../building-blocks/live-updates');

/** @type {<Name extends keyof LiveMessages>(name: Name, message: LiveMessages[Name]) => void} */
const broadcast = (name, message) => liveUpdates.broadcast(name, message);

module.exports = { broadcast };
