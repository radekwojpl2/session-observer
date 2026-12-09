'use strict';
// The notes over the Context view (server/dashboard/features/context/render/prompt.js), run in a sandbox with the
// agents model they read: what a session with no system prompt shows, for each kind of agent.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DASHBOARD = path.join(__dirname, '../../server/dashboard');

function preludeSandbox() {
  const context = vm.createContext({
    TEXT: {
      instructionKinds: {},
      noSystem: 'No system prompt was recorded.',
      noInstructions: 'No instruction files.',
      codexNote: 'Read from the rollout.',
      harnessContextNote: name => `${name} context note`,
      harnessNoSystem: name => `${name} keeps only a fingerprint of this session's system prompt.`,
    },
    state: { sessions: new Map() },
    escapeHtml: text => String(text),
    splitMcpToolName: () => null,
    formatCompactNumber: String,
    localizeDecimal: String,
  });
  for (const file of ['features/agents/model/agents.js', 'features/context/render/prompt.js']) {
    vm.runInContext(fs.readFileSync(path.join(DASHBOARD, file), 'utf8'), context, { filename: file });
  }
  vm.runInContext(`setAgents([
    { id: 'claude', name: 'Claude Code' },
    { id: 'codex', name: 'Codex', contextNoteKey: 'codexNote' },
    { id: 'omp', name: 'omp', contextNoteKey: 'harnessContextNote', noSystemNoteKey: 'harnessNoSystem', instructionsInSystemPrompt: true },
  ]);`, context);
  return context;
}

test('a session with no system prompt says so, with the note its agent names, and the view still renders', () => {
  const context = preludeSandbox();
  const prelude = (agent, isMainAgent = true) => context.contextPreludeHtml({ agent, system: null, tools: [] }, 'p', isMainAgent);
  assert.match(prelude('claude'), /No system prompt was recorded\./);
  assert.match(prelude('codex'), /Read from the rollout\.[\s\S]*No system prompt was recorded\./);
  assert.match(prelude('omp'), /omp context note[\s\S]*omp keeps only a fingerprint/);
  assert.doesNotMatch(prelude('claude', false), /No system prompt/, 'a subagent: no notes on what is missing');
});
