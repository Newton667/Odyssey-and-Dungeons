// Unit test for server/homebrewInbox.js. Node's built-in runner, no extra deps:
//   node --test server/homebrewInbox.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readInbox } = require('./homebrewInbox.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'ond-inbox-'));
const write = (dir, name, content) => fs.writeFileSync(path.join(dir, name), typeof content === 'string' ? content : JSON.stringify(content));

test('missing folder → empty, no throw', () => {
  assert.deepEqual(readInbox(path.join(os.tmpdir(), 'ond-inbox-does-not-exist-' + Date.now())), { entries: [], errors: [] });
});

test('single item and array files get stable ids; skips _drafts, dotfiles and non-json', () => {
  const dir = tmp();
  write(dir, 'flame-tongue.json', { type: 'weapon', name: 'Flame Tongue' });
  write(dir, 'potions.json', [{ type: 'item', name: 'Potion A' }, { type: 'item', name: 'Potion B' }]);
  write(dir, '_draft.json', { type: 'item', name: 'Hidden' });
  write(dir, '.hidden.json', { type: 'item', name: 'Hidden' });
  write(dir, 'README.md', '# not json');
  const { entries, errors } = readInbox(dir);
  assert.deepEqual(errors, []);
  assert.deepEqual(entries.map(e => [e.id, e.item.name]), [
    ['flame-tongue', 'Flame Tongue'], ['potions#0', 'Potion A'], ['potions#1', 'Potion B'],
  ]);
});

test('hash is stable for the same content and changes with it', () => {
  const dir = tmp();
  write(dir, 'a.json', { type: 'item', name: 'A', description: 'one' });
  const h1 = readInbox(dir).entries[0].hash;
  assert.equal(readInbox(dir).entries[0].hash, h1);
  write(dir, 'a.json', { type: 'item', name: 'A', description: 'two' });
  assert.notEqual(readInbox(dir).entries[0].hash, h1);
});

test('bad JSON and non-object entries are reported, the rest still load', () => {
  const dir = tmp();
  write(dir, 'broken.json', '{ "type": "item", ');
  write(dir, 'mixed.json', [{ type: 'item', name: 'Good' }, 'nope', null]);
  const { entries, errors } = readInbox(dir);
  assert.deepEqual(entries.map(e => e.id), ['mixed#0']);
  assert.equal(errors.length, 3);
  assert.match(errors[0].error, /^Not valid JSON/);
  assert.deepEqual(errors.slice(1).map(e => e.error), ['Entry 2 is not an object', 'Entry 3 is not an object']);
});
