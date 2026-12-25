// The guards for what this browser saved (server/dashboard/building-blocks/json-guards.js): a value of another shape, as an
// older version of the dashboard may have written, gives the default.
'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', '..', 'server', 'dashboard', 'building-blocks', 'json-guards.js'), 'utf8');
const guards = saved => vm.compileFunction(`${SOURCE}\nreturn { savedRecord, savedList, isString, isBoolean };`, ['storage'])({ get: (key, fallback) => saved ?? fallback });
const same = value => JSON.parse(JSON.stringify(value)); // of this realm

test('a saved object: its fields of the right type', () => {
  const read = saved => { const { savedRecord, isBoolean } = guards(saved); return same(savedRecord('key', isBoolean)); };
  assert.deepEqual(read('{"key":true,"io":false}'), { key: true, io: false });
  assert.deepEqual(read('{"key":true,"io":"no","raw":null}'), { key: true });
  for (const other of [undefined, '["key"]', 'null', '7', '"key"', '{"key":', '']) assert.deepEqual(read(other), {}, String(other));
});

test('a saved list: its items of the right type', () => {
  const read = saved => { const { savedList, isString } = guards(saved); return same(savedList('key', isString)); };
  assert.deepEqual(read('["route","chat"]'), ['route', 'chat']);
  assert.deepEqual(read('["route",3,null,{}]'), ['route']);
  for (const other of [undefined, '{"0":"route"}', 'null', '"route"', '[', '']) assert.deepEqual(read(other), [], String(other));
});
