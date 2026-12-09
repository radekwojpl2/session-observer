'use strict';
// Deleting the day folders before a day (features/event-log/event-log-repository.js removeDaysBefore), on a data
// folder of the test's own: what counts as gone, and a file that cannot be deleted.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'so-delete-'));
process.env.OBSERVER_DATA_DIR = DATA_DIR; // read by building-blocks/config at require

const { test, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { sessionLogName } = require('../../server/lib/building-blocks/session-logs');
const { removeDaysBefore } = require('../../server/lib/features/event-log/event-log-repository');

const SESSIONS = path.join(DATA_DIR, 'sessions');
const write = (day, id, text = '{"event":"SessionStart"}\n') => {
  fs.mkdirSync(path.join(SESSIONS, day), { recursive: true });
  fs.writeFileSync(path.join(SESSIONS, day, sessionLogName(id)), text);
};
const exists = (day, id) => fs.existsSync(path.join(SESSIONS, day, sessionLogName(id)));

beforeEach(() => fs.rmSync(SESSIONS, { recursive: true, force: true }));

test('a session split over a deleted day and a kept one is not gone: its later file stays and it is not in names', () => {
  write('2026-01-01', 'split');
  write('2026-01-02', 'split');
  write('2026-01-01', 'old');
  const removed = removeDaysBefore('2026-01-02');
  assert.deepEqual(removed.names, [sessionLogName('old')]);
  assert.deepEqual(removed.days, ['2026-01-01']);
  assert.ok(exists('2026-01-02', 'split'));
});

test('a file that cannot be deleted is skipped and reported; the others are still deleted', () => {
  write('2026-01-01', 'a');
  write('2026-01-01', 'b');
  fs.mkdirSync(path.join(SESSIONS, '2026-01-01', sessionLogName('stuck'))); // unlink refuses a folder
  const removed = removeDaysBefore('2026-01-02');
  assert.deepEqual(removed.names.sort(), [sessionLogName('a'), sessionLogName('b')].sort());
  assert.equal(removed.failed.length, 1);
  assert.deepEqual(removed.days, [], 'the folder still holds the file that failed');
  assert.ok(!exists('2026-01-01', 'a') && !exists('2026-01-01', 'b'));
});

test('keptPinned counts the pinned sessions in the days deleted, not every pin', () => {
  write('2026-01-01', 'pinned-old');
  write('2026-01-01', 'old');
  write('2026-01-05', 'pinned-new');
  const keep = new Set(['pinned-old', 'pinned-new', 'pinned-gone'].map(sessionLogName));
  const removed = removeDaysBefore('2026-01-02', keep);
  assert.equal(removed.keptPinned, 1);
  assert.deepEqual(removed.names, [sessionLogName('old')]);
  assert.ok(exists('2026-01-01', 'pinned-old'));
});
