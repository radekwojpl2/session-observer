// scripts/new-agent.js: a new agent's folder from the template, registered, loading, and failing the conformance test
// only for its missing recorded session. It passes the type check too, where the checker is installed (tools/typecheck/).
// Zero dependencies — run with `node --test test/agents/new-agent.test.js`.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createAgent } = require('../../scripts/new-agent');

const ROOT = path.join(__dirname, '..', '..');
const LIB = path.join(ROOT, 'server', 'lib');
const COMPILER = path.join(ROOT, 'tools', 'typecheck', 'node_modules', 'typescript', 'bin', 'tsc');

// a copy of server/lib, without the recorded sessions, so the real one is left alone
function scratchLib() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'so-new-agent-'));
  fs.cpSync(LIB, path.join(root, 'server', 'lib'), { recursive: true, filter: file => path.basename(file) !== 'fixtures' });
  return { root, dir: path.join(root, 'server', 'lib', 'agents') };
}

test('a new agent gets a complete folder and its id in the registry', () => {
  const { root, dir } = scratchLib();
  try {
    createAgent('my-agent', 'My Agent', dir);
    for (const file of ['manifest.js', 'tools.js', 'translate.js', 'server.js', 'FIDELITY.md', 'fixtures/fixtures.json']) {
      assert.ok(fs.existsSync(path.join(dir, 'my-agent', file)), file);
    }
    assert.match(fs.readFileSync(path.join(dir, 'registry.js'), 'utf8'), /const AGENT_IDS = \['claude', 'codex', 'opencode', 'pi', 'omp', 'copilot', 'my-agent'\];/);
    const manifest = require(path.join(dir, 'my-agent', 'manifest.js'));
    assert.equal(manifest.id, 'my-agent');
    assert.equal(manifest.name, 'My Agent');
    const tools = require(path.join(dir, 'my-agent', 'tools.js'));
    assert.ok(Array.isArray(tools.roles.subagentCall) && Array.isArray(tools.pathFields));
    assert.equal(typeof require(path.join(dir, 'my-agent', 'translate.js')).createMyAgentTranslator, 'function');
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'my-agent', 'fixtures', 'fixtures.json'), 'utf8')).fixtures, [],
      'no recorded session yet: the conformance test fails until one is added');
    assert.match(fs.readFileSync(path.join(dir, 'my-agent', 'manifest.js'), 'utf8'), /\r\n/, 'CRLF, like the rest of the repository');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a bad or taken id is refused, and nothing is written', () => {
  const { root, dir } = scratchLib();
  try {
    assert.throws(() => createAgent('My Agent', 'My Agent', dir), /lower-case/);
    fs.mkdirSync(path.join(dir, 'taken'));
    assert.throws(() => createAgent('taken', 'Taken', dir), /already exists/);
    assert.match(fs.readFileSync(path.join(dir, 'registry.js'), 'utf8'), /const AGENT_IDS = \['claude', 'codex', 'opencode', 'pi', 'omp', 'copilot'\];/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

// the type check of a scratch copy's agent folder: { ok, output }
function typeCheck(root, id) {
  const config = path.join(root, 'tsconfig.json');
  fs.writeFileSync(config, JSON.stringify({ extends: path.join(ROOT, 'tsconfig.json'), include: [`server/lib/agents/${id}/`] }));
  const { status, stdout } = spawnSync(process.execPath, [COMPILER, '--project', config, '--pretty', 'false'], { cwd: root, encoding: 'utf8' });
  return { ok: status === 0, output: stdout };
}

test('a new agent passes the type check, which names a missing function and an unchecked field', { skip: !fs.existsSync(COMPILER) && 'the type checker is not installed' }, () => {
  const { root, dir } = scratchLib();
  try {
    createAgent('demo', 'Demo', dir);
    const fresh = typeCheck(root, 'demo');
    assert.ok(fresh.ok, fresh.output);

    const serverFile = path.join(dir, 'demo', 'server.js');
    const server = fs.readFileSync(serverFile, 'utf8');
    fs.writeFileSync(serverFile, server.replace(/^ {2}sessionContext:.*$/m, ''));
    assert.match(typeCheck(root, 'demo').output, /server\.js.*Property 'sessionContext' is missing/s);
    fs.writeFileSync(serverFile, server);

    fs.writeFileSync(path.join(dir, 'demo', 'rows.js'), `'use strict';
const { readTranscriptRows } = require('../../building-blocks/transcript-rows');
module.exports = { times: (readTranscriptRows('file') || []).map(row => row.timestamp) };
`);
    assert.match(typeCheck(root, 'demo').output, /rows\.js.*'row' is of type 'unknown'/s);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
