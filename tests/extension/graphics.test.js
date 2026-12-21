import test from 'node:test';
import assert from 'node:assert/strict';
import { graphicsPage } from '../../extension/game/graphics-page.mjs';
import { createGraphicsSession } from '../../extension/runner/graphics-session.mjs';

const origin = 'https://h5.mongchiton.vn';
const tick = () => new Promise(resolve => setTimeout(resolve, 0));
async function until(condition, rounds = 200) {
  for (let i = 0; i < rounds && !condition(); i++) await tick();
  assert.ok(condition(), 'condition not met');
}

// The live client's settings definitions for the keys Đồ họa nhẹ touches (chunk-YEPKRDTS.js on build 0df63b6751ac).
const DEFINITIONS = [
  { name: 'hidePlayers', key: 0, def: 0, values: [0, 1] },
  { name: 'hideNames', key: 1, def: 0, values: [0, 1] },
  { name: 'noShake', key: 2, def: 1, values: [0, 1] },
  { name: 'hideMonsterNames', key: 100, def: 0, values: [0, 1] },
  { name: 'fpsCap', key: 101, def: 0, values: [0, 30, 60] },
  { name: 'renderScale', key: 102, def: 200, values: [75, 100, 150, 200] },
  { name: 'effects', key: 103, def: 2, values: [0, 1, 2] },
];

// The game's settings store as the client builds it: `set(name, value, skipSend)` changes the value, tells the bus,
// and sends the settings packet unless skipped; `applyServer` is a value from the server. Every packet is in `sent`.
function settingsStore(bus, definitions, server) {
  const sent = [];
  const byName = new Map(definitions.map(d => [d.name, d]));
  const values = new Map(definitions.map(d => [d.name, server[d.name] ?? d.def]));
  const changed = (name, value, fromServer) => bus.emit('settings:changed', { key: name, value, server: fromServer });
  return {
    sent, byName, values,
    get: name => values.get(name),
    set(name, value, skipSend = false) {
      const d = byName.get(name);
      if (!d || d.locked || !d.values.includes(value)) return false;
      if (values.get(name) !== value) {
        values.set(name, value);
        changed(name, value, false);
      }
      if (!skipSend) sent.push([d.key, value]);
      return true;
    },
    applyServer(name, value) {
      if (values.get(name) === value) return;
      values.set(name, value);
      changed(name, value, true);
    },
  };
}

// One game window. `reload()` starts a new document whose store holds the server's values again, as a page reload
// does. `game` is the page adapter's stand-in, bound to documents like Chrome's.
function gameFixture(t, { server = {}, definitions = DEFINITIONS } = {}) {
  let documentId = 0;
  let window;
  let store;
  function load() {
    documentId++;
    const listeners = new Map();
    const bus = {
      on: (name, fn) => listeners.set(name, [...(listeners.get(name) ?? []), fn]),
      off: (name, fn) => listeners.set(name, (listeners.get(name) ?? []).filter(f => f !== fn)),
      emit: (name, payload) => { for (const fn of listeners.get(name) ?? []) fn(payload); },
      count: name => (listeners.get(name) ?? []).length,
    };
    store = settingsStore(bus, definitions, server);
    window = { vlcm: { game: { self: { id: 42 }, settings: store }, bus } };
    Object.defineProperty(globalThis, 'window', { value: window, configurable: true });
  }
  const previous = Object.fromEntries(['window', 'location'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  Object.defineProperty(globalThis, 'location', { value: { origin, pathname: '/choi/' }, configurable: true });
  load();
  t.after(() => {
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const values = () => Object.fromEntries(['fpsCap', 'renderScale', 'effects', 'hidePlayers', 'hideNames', 'hideMonsterNames', 'noShake']
    .map(name => [name, store.get(name)]));
  return {
    command: name => graphicsPage(name, origin, 42, '', {}),
    store: () => store,
    values,
    reload: load,
    page: {
      prepare: async () => ({ target: { tabId: 1, documentId: `doc-${documentId}`, characterId: 42, origin } }),
      async command(target, _runId, name) {
        if (target.documentId !== `doc-${documentId}`) throw new Error('The game document changed');
        return graphicsPage(name, origin, target.characterId, '', {});
      },
    },
  };
}

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    get: async key => (key in data ? { [key]: data[key] } : {}),
    set: async (items) => { Object.assign(data, items); },
  };
}

const LOW = { fpsCap: 30, effects: 0, hidePlayers: 1, hideNames: 1, hideMonsterNames: 1, noShake: 1 };

test('apply sets the low values for this window only and leaves Độ nét hình ảnh alone', t => {
  const f = gameFixture(t);
  const result = f.command('apply');
  assert.deepEqual(f.values(), { ...LOW, renderScale: 200 });
  assert.deepEqual(f.store().sent, [], 'nothing goes to the server');
  assert.deepEqual(result.applied, ['fpsCap', 'effects', 'hidePlayers', 'hideNames', 'hideMonsterNames', 'noShake']);
  assert.deepEqual(result.skipped, [{ name: 'renderScale', reason: 'server' }]);
  assert.equal(result.message, 'Đồ họa nhẹ đang bật. Không đổi: Độ nét hình ảnh (game sẽ lưu lên máy chủ).');
  // Again changes nothing and adds no second listener.
  assert.deepEqual(f.command('apply').applied, result.applied);
  assert.equal(window.vlcm.bus.count('settings:changed'), 1);
  assert.deepEqual(f.store().sent, []);
});

test('apply skips and reports a key the game lacks or a value it does not allow', t => {
  const f = gameFixture(t, {
    definitions: DEFINITIONS.filter(d => d.name !== 'hideMonsterNames')
      .map(d => (d.name === 'fpsCap' ? { ...d, values: [0, 60] } : d.name === 'noShake' ? { ...d, locked: true } : d)),
  });
  const result = f.command('apply');
  assert.deepEqual(result.applied, ['effects', 'hidePlayers', 'hideNames']);
  assert.deepEqual(result.skipped, [
    { name: 'renderScale', reason: 'server' }, { name: 'fpsCap', reason: 'value' },
    { name: 'hideMonsterNames', reason: 'unknown' }, { name: 'noShake', reason: 'value' },
  ]);
  assert.equal(f.store().get('fpsCap'), 0);
  assert.match(result.message, /Giới hạn khung hình \(game không cho giá trị này\), Ẩn tên quái \(game không có\)/);
});

test('restore puts back each original, keeps what the player changed, and lets go', t => {
  const f = gameFixture(t, { server: { fpsCap: 60, effects: 1, noShake: 1 } });
  f.command('apply');
  // The player shows other players again from the game's own settings, which the game sends.
  f.store().set('hidePlayers', 0);
  assert.deepEqual(f.store().sent, [[0, 0]]);
  assert.deepEqual(f.command('apply').skipped.at(-1), { name: 'hidePlayers', reason: 'player' });
  assert.equal(f.store().get('hidePlayers'), 0);
  const result = f.command('restore');
  assert.deepEqual(result.restored, ['fpsCap', 'effects', 'hideNames', 'hideMonsterNames']);
  assert.deepEqual(f.values(), { fpsCap: 60, renderScale: 200, effects: 1, hidePlayers: 0, hideNames: 0, hideMonsterNames: 0, noShake: 1 });
  assert.deepEqual(f.store().sent, [[0, 0]], 'restoring sends nothing');
  assert.equal(window.vlcm.bus.count('settings:changed'), 0);
  assert.deepEqual(f.command('restore').restored, []);
});

test('a value the server pushes while on becomes the original and the low value goes back on', async t => {
  const f = gameFixture(t);
  f.command('apply');
  f.store().applyServer('effects', 1);
  assert.equal(f.store().get('effects'), 1, 'the game hears the server first');
  await tick();
  assert.equal(f.store().get('effects'), 0);
  f.command('restore');
  assert.equal(f.store().get('effects'), 1);
  assert.deepEqual(f.store().sent, []);
});

test('the session is off by default, applies when switched on, reapplies after a reload, and restores when off', async t => {
  const f = gameFixture(t, { server: { effects: 1 } });
  const storage = memoryStorage();
  const session = createGraphicsSession({ page: f.page, storage, keepMs: 5 });
  await tick();
  assert.equal(session.snapshot().on, false);
  assert.deepEqual(f.values(), { fpsCap: 0, renderScale: 200, effects: 1, hidePlayers: 0, hideNames: 0, hideMonsterNames: 0, noShake: 1 });

  await session.setOn(true);
  assert.equal(storage.data.lowGraphics, true);
  await until(() => f.store().get('fpsCap') === 30);
  assert.deepEqual(f.values(), { ...LOW, renderScale: 200 });

  f.reload();
  assert.equal(f.store().get('effects'), 1, 'a reload brings the server values back');
  await until(() => f.store().get('effects') === 0);
  assert.deepEqual(f.values(), { ...LOW, renderScale: 200 });

  await session.setOn(false);
  assert.equal(storage.data.lowGraphics, false);
  assert.deepEqual(f.values(), { fpsCap: 0, renderScale: 200, effects: 1, hidePlayers: 0, hideNames: 0, hideMonsterNames: 0, noShake: 1 });
  assert.equal(session.snapshot().message, 'Đã tắt Đồ họa nhẹ và trả lại cài đặt đồ họa cũ.');
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(f.store().get('fpsCap'), 0, 'nothing applies after switching off');
  assert.deepEqual(f.store().sent, []);
});

test('a saved switch turns on by itself, and end stops it without restoring', async t => {
  const f = gameFixture(t);
  const session = createGraphicsSession({ page: f.page, storage: memoryStorage({ lowGraphics: true }), keepMs: 5 });
  await until(() => f.store().get('effects') === 0);
  assert.equal(session.snapshot().on, true);
  await session.end();
  f.reload();
  for (let i = 0; i < 5; i++) await tick();
  assert.equal(f.store().get('effects'), 2);
});
