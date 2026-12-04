// omp loads the same extension as pi (agents/pi/capture/extension.js, for omp), so pi's installer installs it, in
// omp's folder. CLIs: scripts/setup-pi.js omp, and `session-observer install omp` (scripts/cli.js).
'use strict';

module.exports = { installer: require('../pi/setup').installerFor('omp') };
