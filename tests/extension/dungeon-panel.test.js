const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument } = require('../fake-dom.js');

const load = import('../../extension/side-panel/dungeon-panel.mjs');
const loadRoutine = import('../../extension/routines/dungeon.mjs');

// A Phó bản session that keeps what the panel saves and starts.
function fakeSession(list) {
  const listeners = new Set();
  let snap = { phase: 'off', message: '', progress: '', queue: [], index: 0, results: [], list, facts: null };
  const session = {
    saved: [], started: null,
    snapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify(patch) {
      snap = { ...snap, ...patch };
      for (const listener of listeners) listener(snap);
    },
    busy: () => snap.phase !== 'off',
    saveList(next) {
      session.saved.push(next);
      session.notify({ list: next });
      return Promise.resolve();
    },
    startList(entries, loot, bossSpacing, revive) {
      session.started = { ids: entries.map(({ dungeon, oneShot }) => [dungeon.id, oneShot]), loot, bossSpacing, revive };
    },
    stop() {},
    check() {},
  };
  return session;
}

async function mount(session) {
  const { mountDungeonPanel } = await load;
  const document = createDocument();
  const byId = id => document.getElementById(id);
  byId('dungeon-lock').closest = () => document.createElement('section');
  byId('dungeon-loot').nextElementSibling = document.createElement('button');
  byId('dungeon-revive').checked = true;
  mountDungeonPanel({ document, session, loot: () => null, lootLabel: () => '', otherBusy: () => false, holder: () => null, onChange: () => {} });
  const rows = () => byId('dungeon-list').children.map(row => {
    const [on, , moves, one] = row.children;
    return { row, id: row.dataset.id, on: on.children[0], one: one.children[0], up: moves.children[0], down: moves.children[1] };
  });
  return { byId, rows };
}

const tick = input => {
  input.checked = !input.checked;
  input.dispatchEvent({ type: 'change' });
};

test('the panel shows the saved order, saves each change, and starts the ticked phó bản in that order', async () => {
  const { normalizeDungeonList } = await loadRoutine;
  const session = fakeSession(normalizeDungeonList([{ id: 'doanh-trai', on: true }, { id: 'lien-tram', on: false }]));
  const { byId, rows } = await mount(session);
  assert.deepEqual(rows().map(({ id }) => id), ['doanh-trai', 'lien-tram', 'thien-quan', 'luong-nghi', 'me-cung']);
  assert.deepEqual(rows().map(({ on }) => on.checked), [true, false, false, false, false]);
  assert.deepEqual(rows().map(({ one }) => one.checked), [false, true, false, false, false], 'each phó bản shows its own one-shot default');
  assert.deepEqual(rows().map(({ one }) => one.parentNode.hidden === true), [false, false, false, false, true],
    'Mê Cung fights nothing, so it has no one-shot choice');
  assert.equal(rows()[0].up.disabled, true);
  assert.equal(rows()[4].down.disabled, true);

  tick(rows()[2].on);
  rows()[2].up.click();
  rows()[1].up.click();
  tick(rows()[0].one);
  assert.deepEqual(session.saved.at(-1), [
    { id: 'thien-quan', on: true, oneShot: true },
    { id: 'doanh-trai', on: true, oneShot: false },
    { id: 'lien-tram', on: false, oneShot: true },
    { id: 'luong-nghi', on: false, oneShot: false },
    { id: 'me-cung', on: false, oneShot: false },
  ]);
  assert.deepEqual(rows().map(({ id }) => id), ['thien-quan', 'doanh-trai', 'lien-tram', 'luong-nghi', 'me-cung']);

  byId('start-dungeon').click();
  assert.deepEqual(session.started, { ids: [['thien-quan', true], ['doanh-trai', false]], loot: null, bossSpacing: false, revive: true });

  session.notify({ phase: 'clear', queue: [{ id: 'thien-quan', oneShot: true }, { id: 'doanh-trai', oneShot: false }], index: 1, dungeonId: 'doanh-trai' });
  assert.equal(byId('dungeon-queue').textContent, 'Phó bản 2/2: Doanh Trại');
  assert.equal(rows()[1].row.getAttribute('aria-current'), 'step');
  assert.ok(rows().every(({ on, up, down }) => on.disabled && up.disabled && down.disabled), 'the list locks while it runs');
});
