const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../extension/routines/outings.mjs');
const items = [{ name: 'Ninh Hoàn', count: 200 }, { name: 'Thuốc khác', count: 30 }];
const settings = { repair: true, potions: { enabled: true, cap: 123_000, items } };

test('repair takes priority over an empty listed potion; only enabled trips are due', async () => {
  const { OUTINGS, nextOuting } = await load;
  const facts = { broken: [{ slot: 1 }], counts: { 'Ninh Hoàn': 20, 'Thuốc khác': 0 } };
  assert.deepEqual(OUTINGS, ['repair', 'potions', 'boss', 'socBau', 'spot']);
  assert.equal(nextOuting(facts, settings, 0), 'repair');
  assert.equal(nextOuting(facts, { ...settings, repair: false }, 0), 'potions');
  assert.equal(nextOuting(facts, {}, 0), null);
  assert.equal(nextOuting({ broken: [], counts: { 'Ninh Hoàn': 1, 'Không có trong danh sách': 0 } }, settings, 0), null);
});

test('rotation needs two spots and 30 seconds below two live monsters, after supplies', async () => {
  const { nextOuting, SPOT_EMPTY_MS } = await load;
  const facts = { liveInRange: 1, emptySinceMs: 500 };
  const options = { spotRotation: true, spots: [{}, {}] };
  const due = 500 + SPOT_EMPTY_MS;
  assert.equal(nextOuting(facts, options, due - 1), null);
  assert.equal(nextOuting(facts, options, due), 'spot');
  assert.equal(nextOuting({ ...facts, liveInRange: 2 }, options, due), null);
  assert.equal(nextOuting({ ...facts, liveInRange: null }, options, due), null);
  assert.equal(nextOuting({ ...facts, emptySinceMs: null }, options, due), null);
  assert.equal(nextOuting(facts, { ...options, spots: [{}] }, due), null);
  assert.equal(nextOuting(facts, { ...options, wholeMap: true }, due), null);
  assert.equal(nextOuting(facts, { ...options, spotRotation: false }, due), null);
  assert.equal(nextOuting({ ...facts, counts: { 'Ninh Hoàn': 0 } }, { ...options, ...settings }, due), 'potions');
});

test('the next spot wraps around and an unlisted home goes to the first spot', async () => {
  const { nextSpot, rotationSpots } = await load;
  const home = { origin: 'http://localhost:3100', characterId: 3, sceneId: 1, sceneName: 'Bãi', tx: 2, ty: 3 };
  const next = { ...home, sceneId: 2 };
  const spots = rotationSpots({ spotRotation: true, spots: [home, { ...home, characterId: 4 }, next] }, home);
  assert.deepEqual(spots, [home, next]);
  assert.equal(nextSpot(spots, { ...home, sceneName: '' }), next);
  assert.equal(nextSpot(spots, next), home);
  assert.equal(nextSpot(spots, { ...home, tx: 5 }), home);
});

test('boss rounds use the server countdown and take priority over rotation', async () => {
  const { bossRound, nextOuting } = await load;
  const due = bossRound({ readAt: 1000, secs: 200, next: '13:00' });
  assert.equal(due, 201000);
  assert.equal(bossRound({ readAt: 1000, secs: 0, next: '' }), null);
  const facts = { bossDueMs: due, liveInRange: 1, emptySinceMs: 0 };
  const hunt = { enabled: true, names: ['Khôi Khôi'] };
  assert.equal(nextOuting(facts, { bossHunt: hunt }, 20999), null);
  assert.equal(nextOuting(facts, { bossHunt: hunt }, 21000), 'boss');
  assert.equal(nextOuting(facts, { bossHunt: { ...hunt, names: [] } }, due), null);
  assert.equal(nextOuting(facts, { bossHunt: hunt, spotRotation: true, spots: [{}, {}] }, due), 'boss');
  assert.equal(nextOuting({ ...facts, broken: [{}] }, { bossHunt: hunt, repair: true }, due), 'repair');
});

test('bossChoice prefers the highest HP, then list order while waiting; bossLeave applies exact thresholds', async () => {
  const { bossChoice, bossLeave, bossChannels } = await load;
  const row = (id, percent) => ({ id, percent, name: `Boss ${id}`, sceneId: 20002, x: 5, y: 10 });
  const names = ['Boss 1', 'Boss 2', 'Boss 3'];
  const rows = [row(1, 0), row(2, 45), row(3, 60), row(4, 100)];
  assert.equal(bossChoice(rows, names), rows[2]);
  assert.equal(bossChoice(rows, names, new Set([3])), rows[1]);
  assert.equal(bossChoice(rows, names, new Set([2, 3])), rows[0]);
  assert.equal(bossChoice(rows, names, new Set([2, 3]), false), null);
  assert.equal(bossLeave({ players: 5 }), 'crowd');
  assert.equal(bossLeave({ players: 4, killedByOther: true }), 'other');
  assert.equal(bossLeave({ players: 4, appeared: false, roundAt: 10, now: 180009 }), null);
  assert.equal(bossLeave({ appeared: false, roundAt: 10, now: 180010 }), 'missing');
  assert.deepEqual(bossChannels(2, [1, 2, 3]), [2, 1, 3]);
  assert.deepEqual(bossChannels(8, null), [8, 1, 2, 3, 4, 5, 6, 7]);
});

test('repair has a fixed cap and a potion trip passes every target count', async () => {
  const { outingSupply, potionBuyList } = await load;
  assert.deepEqual(outingSupply('repair', settings), { npcId: 1638, action: { op: 'repair', cap: 500_000 } });
  assert.deepEqual(outingSupply('potions', settings), { npcId: 1639, action: { op: 'buy', cap: 123_000, items } });
  assert.notEqual(potionBuyList(settings.potions)[0], items[0]);
});
