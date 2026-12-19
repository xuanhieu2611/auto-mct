const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../app/ports.mjs');
const loadDocuments = import('../../app/documents.mjs');

async function relay() {
  const { createPortRelay } = await load;
  const { createDocumentIds } = await loadDocuments;
  const documents = createDocumentIds('a1');
  documents.navigated();
  const host = [];
  const game = [];
  const ports = createPortRelay({
    documents,
    toHost: (...message) => host.push(message),
    toGame: (...message) => game.push(message),
  });
  return { ports, documents, host, game };
}

test('a port reaches the current page, and messages flow both ways', async () => {
  const { ports, host, game } = await relay();
  ports.connect({ portId: 1, documentId: 'a1:1', name: 'mct-skill-notices' });
  ports.gameMessage(1, { type: 'ready' });
  ports.hostMessage(1, { type: 'hello' });
  assert.deepEqual(game, [['port:connect', { portId: 1, name: 'mct-skill-notices' }], ['port:message', 1, { type: 'hello' }]]);
  assert.deepEqual(host, [['port:message', 1, { type: 'ready' }]]);
});

test('no document ID means the current page', async () => {
  const { ports, game } = await relay();
  ports.connect({ portId: 1, name: 'x' });
  assert.deepEqual(game, [['port:connect', { portId: 1, name: 'x' }]]);
});

test('a port aimed at an old page, or one the page refuses, ends with a Chrome error', async () => {
  const { NO_RECEIVER } = await load;
  const { ports, host, game } = await relay();
  ports.connect({ portId: 1, documentId: 'a1:0', name: 'x' });
  ports.connect({ portId: 2, documentId: 'a1:1', name: 'x' });
  ports.gameRefused(2);
  ports.gameMessage(2, { type: 'late' });
  assert.deepEqual(host, [['port:disconnect', 1, NO_RECEIVER], ['port:disconnect', 2, NO_RECEIVER]]);
  assert.deepEqual(game, [['port:connect', { portId: 2, name: 'x' }]]);
});

test('either side disconnecting tells only the other, once', async () => {
  const { ports, host, game } = await relay();
  ports.connect({ portId: 1, name: 'x' });
  ports.connect({ portId: 2, name: 'x' });
  ports.hostDisconnect(1);
  ports.hostDisconnect(1);
  ports.gameMessage(1, { type: 'late' });
  ports.gameDisconnect(2);
  ports.gameDisconnect(2);
  ports.hostMessage(2, { type: 'late' });
  assert.deepEqual(game.slice(2), [['port:disconnect', 1]]);
  assert.deepEqual(host, [['port:disconnect', 2, undefined]]);
});

test('a new page ends every port for the host, and a stopped host ends them for the page', async () => {
  const { ports, host, game } = await relay();
  ports.connect({ portId: 1, name: 'x' });
  ports.connect({ portId: 2, name: 'x' });
  ports.pageGone();
  assert.deepEqual(host, [['port:disconnect', 1, undefined], ['port:disconnect', 2, undefined]]);
  ports.connect({ portId: 3, name: 'x' });
  ports.hostGone();
  ports.pageGone();
  assert.deepEqual(game.slice(2), [['port:connect', { portId: 3, name: 'x' }], ['port:disconnect', 3]]);
  assert.equal(host.length, 2);
});

test('bad or repeated port IDs are ignored', async () => {
  const { ports, host, game } = await relay();
  for (const portId of [0, -1, 1.5, '1', undefined]) ports.connect({ portId, name: 'x' });
  ports.connect({ portId: 1, name: 'x' });
  ports.connect({ portId: 1, name: 'y' });
  assert.deepEqual(game, [['port:connect', { portId: 1, name: 'x' }]]);
  assert.deepEqual(host, []);
});
