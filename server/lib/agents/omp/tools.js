// omp's tools: pi's, and its task tool, which starts subagents (each a session of its own).
'use strict';
const pi = require('../pi/tools');

module.exports = {
  groups: {
    files: [...pi.groups.files, 'glob'],
    shell: pi.groups.shell,
  },
  roles: {
    ...pi.roles,
    subagentCall: ['task'],
    subagent: ['task'],
  },
  pathFields: pi.pathFields,
};
