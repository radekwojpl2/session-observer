// Loaded into each Node process of a coverage run (NODE_OPTIONS in the workflow qodana_code_quality.yml). The tests
// stop a server with a signal, and a process that a signal ends writes no coverage; one that exits by itself does.
'use strict';
process.once('SIGTERM', () => process.exit());
