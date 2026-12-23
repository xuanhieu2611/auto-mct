const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../extension/side-panel/queue-drag.mjs');

test('an item lands before the first row whose middle is below the pointer, else at the end', async () => {
  const { dropIndex } = await load;
  const middles = [20, 60, 100];
  assert.equal(dropIndex(middles, 0), 0);
  assert.equal(dropIndex(middles, 19), 0);
  assert.equal(dropIndex(middles, 20), 1, 'a pointer on a middle is past it');
  assert.equal(dropIndex(middles, 59), 1);
  assert.equal(dropIndex(middles, 99), 2);
  assert.equal(dropIndex(middles, 140), 3);
  assert.equal(dropIndex([], 50), 0, 'an empty queue takes it first');
});
