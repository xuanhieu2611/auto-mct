const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../app/documents.mjs');

test('each main-frame load is a new document for the account', async () => {
  const { createDocumentIds } = await load;
  const documents = createDocumentIds('a1');
  assert.equal(documents.current(), 'a1:0');
  documents.navigated();
  documents.navigated();
  assert.equal(documents.current(), 'a1:2');
});

test('a script runs in the current document, or the one it names if that is still current', async () => {
  const { createDocumentIds } = await load;
  const documents = createDocumentIds('a1');
  documents.navigated();
  assert.equal(documents.claim(undefined), 'a1:1');
  assert.equal(documents.claim(null), 'a1:1');
  assert.equal(documents.claim('a1:1'), 'a1:1');
});

test('a script aimed at an earlier page or another account is refused', async () => {
  const { createDocumentIds } = await load;
  const documents = createDocumentIds('a1');
  documents.navigated();
  const before = documents.current();
  documents.navigated();
  assert.throws(() => documents.claim(before), /No document with id a1:1/);
  assert.throws(() => documents.claim('a2:2'), /No document with id a2:2/);
});
