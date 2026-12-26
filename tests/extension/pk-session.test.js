const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../extension/runner/pk-session.mjs');
const origin = 'http://localhost:3100';

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(key) { return key in data ? { [key]: data[key] } : {}; },
    async set(values) { Object.assign(data, values); },
  };
}

// A fake combat page that notes one fight per status check until it is stopped.
function combatFixture() {
  const calls = [];
  const target = { origin, characterId: 3, tabId: 1, documentId: 'pk' };
  let checks = 0;
  const reply = (patch = {}) => ({
    active: true, message: `Đang đánh ${checks}`, casts: checks,
    events: Array.from({ length: checks }, (_, i) => ({ at: i, text: `Đánh người ${i + 1}`, count: 1 })),
    stats: { ms: checks * 500, copper: 0, exp: 0 }, ...patch,
  });
  return {
    calls,
    prepare: async () => ({ target }),
    async command(_target, _id, command, given) {
      calls.push([command, given]);
      if (command === 'start') { checks = 0; return reply(); }
      if (command === 'stop') return reply({ active: false, message: 'Đã dừng Tự Đánh.' });
      checks++;
      return reply();
    },
  };
}

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };

async function session({ storage = memoryStorage(), otherBusy } = {}) {
  const { createPkSession } = await load;
  const combat = combatFixture();
  const pk = createPkSession({ combat, storage, otherBusy });
  await settle();
  return { pk, combat, storage };
}

test('Tự PK starts with the saved settings, players only, shows the fight, and stops', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const spare = { guild: false, party: true, spouse: false, names: ['Bạn'] };
  const { pk, combat } = await session({
    storage: memoryStorage({ pkSettings: { wholeMap: false, range: 15, jumpToPlayers: true, pkJumpStyle: 'retreat', spare } }),
  });
  const seen = [];
  pk.subscribe(snap => seen.push(snap.phase));
  assert.equal(pk.busy(), false);
  await pk.start();
  assert.deepEqual(combat.calls[0], ['start', {
    targetMode: 'playersOnly', mouseMove: false, wholeMap: false, range: 15, playerRange: 15, loot: null, revive: false, townOnDeath: false,
    oneShot: false, elites: true, tenthKill: false, jumpToPlayers: true, pkJumpStyle: 'retreat', spare, enemies: { names: [], guilds: [] }, switchTargets: false, showStatus: true,
  }]);
  assert.equal(pk.busy(), true);
  t.mock.timers.tick(500);
  await settle();
  const snap = pk.snapshot();
  assert.equal(snap.phase, 'on');
  assert.equal(snap.message, 'Đang đánh 1');
  assert.equal(snap.casts, 1);
  assert.deepEqual(snap.events.map(({ text }) => text), ['Đánh người 1']);
  assert.deepEqual(snap.stats, { ms: 500, copper: 0, exp: 0 });
  assert.equal(snap.settings.range, 15);

  // A second start while it runs sends nothing.
  await pk.start();
  assert.equal(combat.calls.filter(([name]) => name === 'start').length, 1);
  await pk.stop();
  assert.equal(pk.busy(), false);
  assert.equal(pk.snapshot().phase, 'off');
  assert.equal(pk.snapshot().message, 'Đã dừng Tự Đánh.');
  assert.deepEqual(seen.filter((phase, i) => phase !== seen[i - 1]), ['starting', 'on', 'stopping', 'off']);
});

test('Tự PK refuses to start while another routine controls the character', async () => {
  let other = true;
  const { pk, combat } = await session({ otherBusy: () => other });
  await pk.start();
  assert.deepEqual(combat.calls, []);
  assert.equal(pk.busy(), false);
  assert.equal(pk.snapshot().phase, 'off');
  assert.equal(pk.snapshot().message, 'Một chức năng khác đang chạy. Hãy dừng nó trước.');
  other = false;
  await pk.start();
  assert.equal(combat.calls[0][0], 'start');
  await pk.stop();
});

test('settings are saved normalized, shown at once, and win over a slower read of the saved ones', async () => {
  const { createPkSession } = await load;
  let release;
  const storage = memoryStorage({ pkSettings: { range: 50 } });
  const read = storage.get;
  storage.get = key => new Promise(resolve => { release = () => resolve(read(key)); });
  const pk = createPkSession({ combat: combatFixture(), storage });
  assert.equal(pk.snapshot().settings, null);
  // No settings yet, so nothing starts.
  await pk.start();
  assert.equal(pk.busy(), false);
  const seen = [];
  pk.subscribe(snap => seen.push(snap.settings));
  await pk.saveSettings({ wholeMap: false, range: 7, jumpToPlayers: 'yes' });
  const saved = { mouseMove: false, wholeMap: false, range: 7, jumpToPlayers: false, pkJumpStyle: 'around', spare: { guild: false, party: true, spouse: false, names: [] }, enemies: { names: [], guilds: [] }, switchTargets: false, tabKey: false };
  assert.deepEqual(pk.snapshot().settings, saved);
  assert.deepEqual(seen, [saved]);
  assert.deepEqual(storage.data.pkSettings, saved);
  release();
  await settle();
  assert.deepEqual(pk.snapshot().settings, saved);
});
