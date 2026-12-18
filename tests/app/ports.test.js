const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../app/ports.mjs');
const loadDocuments = import('../../app/documents.mjs');

async function relay() {
  const { createPortRelay } = await load;
  const { createDocumentIds } = await loadDocuments;
  const documents = createDocumentIds('a1');
  documents.navigated();
  const panel = [];
  const game = [];
  const ports = createPortRelay({
    documents,
    toPanel: (...message) => panel.push(message),
    toGame: (...message) => game.push(message),
  });
  return { ports, documents, panel, game };
}

test('a port reaches the current page, and messages flow both ways', async () => {
  const { ports, panel, game } = await relay();
  ports.connect({ portId: 1, documentId: 'a1:1', name: 'mct-skill-notices' });
  ports.gameMessage(1, { type: 'ready' });
  ports.panelMessage(1, { type: 'hello' });
  assert.deepEqual(game, [['port:connect', { portId: 1, name: 'mct-skill-notices' }], ['port:message', 1, { type: 'hello' }]]);
  assert.deepEqual(panel, [['port:message', 1, { type: 'ready' }]]);
});

test('no document ID means the current page', async () => {
  const { ports, game } = await relay();
  ports.connect({ portId: 1, name: 'x' });
  assert.deepEqual(game, [['port:connect', { portId: 1, name: 'x' }]]);
});

test('a port aimed at an old page, or one the page refuses, ends with a Chrome error', async () => {
  const { NO_RECEIVER } = await load;
  const { ports, panel, game } = await relay();
  ports.connect({ portId: 1, documentId: 'a1:0', name: 'x' });
  ports.connect({ portId: 2, documentId: 'a1:1', name: 'x' });
  ports.gameRefused(2);
  ports.gameMessage(2, { type: 'late' });
  assert.deepEqual(panel, [['port:disconnect', 1, NO_RECEIVER], ['port:disconnect', 2, NO_RECEIVER]]);
  assert.deepEqual(game, [['port:connect', { portId: 2, name: 'x' }]]);
});

test('either side disconnecting tells only the other, once', async () => {
  const { ports, panel, game } = await relay();
  ports.connect({ portId: 1, name: 'x' });
  ports.connect({ portId: 2, name: 'x' });
  ports.panelDisconnect(1);
  ports.panelDisconnect(1);
  ports.gameMessage(1, { type: 'late' });
  ports.gameDisconnect(2);
  ports.gameDisconnect(2);
  ports.panelMessage(2, { type: 'late' });
  assert.deepEqual(game.slice(2), [['port:disconnect', 1]]);
  assert.deepEqual(panel, [['port:disconnect', 2, undefined]]);
});

test('a new page ends every port for the panel, and a reloaded panel ends them for the page', async () => {
  const { ports, panel, game } = await relay();
  ports.connect({ portId: 1, name: 'x' });
  ports.connect({ portId: 2, name: 'x' });
  ports.pageGone();
  assert.deepEqual(panel, [['port:disconnect', 1, undefined], ['port:disconnect', 2, undefined]]);
  ports.connect({ portId: 3, name: 'x' });
  ports.panelGone();
  ports.pageGone();
  assert.deepEqual(game.slice(2), [['port:connect', { portId: 3, name: 'x' }], ['port:disconnect', 3]]);
  assert.equal(panel.length, 2);
});

test('bad or repeated port IDs are ignored', async () => {
  const { ports, panel, game } = await relay();
  for (const portId of [0, -1, 1.5, '1', undefined]) ports.connect({ portId, name: 'x' });
  ports.connect({ portId: 1, name: 'x' });
  ports.connect({ portId: 1, name: 'y' });
  assert.deepEqual(game, [['port:connect', { portId: 1, name: 'x' }]]);
  assert.deepEqual(panel, []);
});
