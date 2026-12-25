const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../extension/side-panel/training-settings.mjs');

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(key) { return key in data ? { [key]: data[key] } : {}; },
    async set(values) { Object.assign(data, values); },
  };
}

test('first run loads the defaults', async () => {
  const { loadTrainingSettings, DEFAULT_TRAINING_SETTINGS } = await load;
  assert.deepEqual(await loadTrainingSettings(memoryStorage()), DEFAULT_TRAINING_SETTINGS);
});

test('saved settings round-trip', async () => {
  const { loadTrainingSettings, saveTrainingSettings } = await load;
  const storage = memoryStorage();
  const settings = {
    targetMode: 'all', wholeMap: true, range: 35, playerRange: 50, oneShot: true, oneShotWalk: 'nearest', elites: false, tenthKill: true, jumpToPlayers: true, pkJumpStyle: 'retreat',
    interceptName: 'Đối Thủ', spare: { guild: true, party: true, spouse: false, names: ['Hai  Chữ'] },
    revive: false, walkBack: true, repair: true, repairStone: true, expPill: true, spotRotation: false, spots: [],
    potions: { enabled: true, cap: 250_000, items: [{ name: 'Ninh Hoàn', count: 100 }] },
    loot: { enabled: true, categories: ['equip', 'money'], minLevel: 40, minQuality: 3, ownSect: true },
  };
  await saveTrainingSettings(storage, settings);
  assert.deepEqual(await loadTrainingSettings(storage), {
    ...settings, bossHunt: { enabled: false, names: [] }, socBau: false, loot: { ...settings.loot, categories: ['money', 'equip'] },
  });
});

test('only a single exact intercept name starts in a player mode', async () => {
  const { trainingStartSettings } = await load;
  assert.equal(trainingStartSettings({ targetMode: 'all', interceptName: '  Đối Thủ  ' }).interceptName, 'Đối Thủ');
  assert.equal(trainingStartSettings({ targetMode: 'all', interceptName: ' Một, Hai  Chữ\nBa\r\nMột, ' }).interceptName, 'Một, Hai  Chữ, Ba');
  assert.equal(trainingStartSettings({ targetMode: 'all', interceptName: ' ,\n ' }).interceptName, undefined);
  assert.equal(trainingStartSettings({ targetMode: 'monsters', interceptName: 'Đối Thủ' }).interceptName, 'Đối Thủ');
});

test('missing and invalid PK jump styles use Quanh mục tiêu', async () => {
  const { trainingStartSettings } = await load;
  assert.equal(trainingStartSettings({ jumpToPlayers: true }).pkJumpStyle, 'around');
  assert.equal(trainingStartSettings({ pkJumpStyle: 'unknown' }).pkJumpStyle, 'around');
  assert.equal(trainingStartSettings({ pkJumpStyle: 'retreat' }).pkJumpStyle, 'retreat');
});

test('old spare choices migrate and name lists split on commas and lines without changing names', async () => {
  const { loadTrainingSettings, trainingStartSettings } = await load;
  for (const legacy of ['none', 'guild', 'party']) {
    const saved = await loadTrainingSettings(memoryStorage({ trainingSettings: { spare: legacy } }));
    assert.deepEqual(saved.spare, { guild: legacy === 'guild', party: legacy === 'party', spouse: false, names: [] });
    assert.deepEqual(trainingStartSettings(saved).spare, saved.spare);
  }
  assert.deepEqual(trainingStartSettings({ spare: { spouse: true, names: '  Hai  Chữ,,\r\n Tên Khác, Hai  Chữ\n hai  Chữ ' } }).spare,
    { guild: false, party: false, spouse: true, names: ['Hai  Chữ', 'Tên Khác', 'hai  Chữ'] });
});

test('outings are opt-in and the potion list keeps up to five valid distinct names', async () => {
  const { normalizeTrainingSettings, trainingStartSettings } = await load;
  assert.equal(trainingStartSettings().repair, false);
  assert.equal(trainingStartSettings().repairStone, false);
  assert.equal(trainingStartSettings({ repairStone: true }).repairStone, true);
  assert.equal(trainingStartSettings().expPill, false);
  assert.equal(trainingStartSettings({ expPill: true }).expPill, true);
  assert.deepEqual(trainingStartSettings().potions, { enabled: false, items: [], cap: 100_000 });
  const valid = Array.from({ length: 5 }, (_, i) => ({ name: `Thuốc ${i + 1}`, count: i + 1 }));
  const saved = normalizeTrainingSettings({
    repair: 'yes',
    potions: { enabled: true, cap: -1, items: [null, { name: ' ', count: 1 }, { name: 'Low', count: 0 },
      { name: 'High', count: 10000 }, { name: 'Fraction', count: 1.5 }, { name: '  Thuốc  1 ', count: 1 },
      ...valid, { name: 'Extra', count: 9999 }] },
  });
  assert.equal(saved.repair, false);
  assert.deepEqual(saved.potions, { enabled: true, items: valid, cap: 100_000 });
  assert.deepEqual(trainingStartSettings(saved).potions, saved.potions);
});

test('boss hunts deduplicate selected names and use loot filters even if training loot is off', async () => {
  const { trainingStartSettings } = await load;
  const started = trainingStartSettings({ bossHunt: { enabled: true, names: ['  Khôi   Khôi ', null, '', 'Khôi Khôi'] },
    loot: { enabled: false, categories: ['equip'], minLevel: 40, minQuality: 3, ownSect: true } });
  assert.deepEqual(started.bossHunt, { enabled: true, names: ['Khôi Khôi'] });
  assert.deepEqual(started.bossLoot, { categories: ['equip'], minLevel: 40, minQuality: 3, ownSect: true });
  assert.equal(started.loot, null);
});

test('Sóc Báu is opt-in and loots with the loot filters even if training loot is off', async () => {
  const { normalizeTrainingSettings, trainingStartSettings } = await load;
  assert.equal(trainingStartSettings().socBau, false);
  assert.equal(trainingStartSettings().bossLoot, undefined);
  assert.equal(normalizeTrainingSettings({ socBau: 'yes' }).socBau, false);
  const started = trainingStartSettings({ socBau: true, loot: { enabled: false, categories: ['money'] } });
  assert.equal(started.socBau, true);
  assert.deepEqual(started.bossLoot, { categories: ['money'], minLevel: 0, minQuality: 0, ownSect: false });
  assert.equal(started.loot, null);
});

test('spot rotation defaults off and keeps ten distinct valid tiles in order', async () => {
  const { normalizeTrainingSettings, trainingStartSettings } = await load;
  assert.equal(trainingStartSettings().spotRotation, false);
  assert.deepEqual(trainingStartSettings().spots, []);
  const first = { origin: 'http://localhost:3100', characterId: 3, sceneId: 1, sceneName: 'Bãi thứ nhất', tx: 10, ty: 20 };
  const expected = Array.from({ length: 10 }, (_, i) => ({ ...first, sceneId: i + 1 }));
  const saved = normalizeTrainingSettings({ spotRotation: true, spots: [null, { ...first, ty: -1 },
    { ...first, sceneName: '  Bãi thứ nhất  ', other: true }, ...expected, { ...first, tx: 5 }] });
  assert.deepEqual(saved.spots, expected);
  assert.deepEqual(trainingStartSettings(saved).spots, expected);
  assert.equal(trainingStartSettings(saved).spotRotation, true);
});

test('a saved Chỉ đánh người chơi, which moved to Tự PK, trains on monsters', async () => {
  const { normalizeTrainingSettings, trainingStartSettings } = await load;
  for (const targetMode of ['monsters', 'all', 'players']) assert.equal(normalizeTrainingSettings({ targetMode }).targetMode, targetMode);
  assert.equal(normalizeTrainingSettings({ targetMode: 'playersOnly' }).targetMode, 'monsters');
  assert.equal(trainingStartSettings({ targetMode: 'playersOnly', jumpToPlayers: true }).targetMode, 'monsters');
});

test('malformed values fall back field by field', async () => {
  const { loadTrainingSettings, DEFAULT_TRAINING_SETTINGS } = await load;
  const storage = memoryStorage({
    trainingSettings: {
      targetMode: 'pvp', wholeMap: 'yes', range: 101, playerRange: 0, oneShot: 'yes', oneShotWalk: 'far', seekMonsters: 1, elites: 'no', tenthKill: 1, jumpToPlayers: 1, spare: 'both',
      revive: false, walkBack: 'on',
      loot: { enabled: true, categories: ['equip', 'gems'], minLevel: -1, minQuality: 1, ownSect: 1 },
    },
  });
  assert.deepEqual(await loadTrainingSettings(storage), {
    ...DEFAULT_TRAINING_SETTINGS, revive: false,
    loot: { ...DEFAULT_TRAINING_SETTINGS.loot, enabled: true, categories: ['equip'] },
  });
});

test('Hồi sinh tại chỗ is on by default, and a saved choice to turn it off stays', async () => {
  const { normalizeTrainingSettings, DEFAULT_TRAINING_SETTINGS } = await load;
  assert.equal(DEFAULT_TRAINING_SETTINGS.revive, true);
  assert.equal(normalizeTrainingSettings({ revive: 'no' }).revive, true);
  assert.equal(normalizeTrainingSettings({ revive: false }).revive, false);
});

test('a storage failure still loads the defaults', async () => {
  const { loadTrainingSettings, DEFAULT_TRAINING_SETTINGS } = await load;
  const storage = { async get() { throw new Error('unavailable'); } };
  assert.deepEqual(await loadTrainingSettings(storage), DEFAULT_TRAINING_SETTINGS);
});

test('saved settings give what Bắt đầu sends, or nothing while the panel would not start them', async () => {
  const { trainingStartSettings } = await load;
  const started = trainingStartSettings({
    targetMode: 'all', oneShot: true, tenthKill: true, walkBack: true, revive: false,
    loot: { enabled: true, categories: ['equip', 'money'], minLevel: 30, minQuality: 3, ownSect: true },
  });
  assert.equal(started.targetMode, 'all');
  assert.equal(started.oneShot, true);
  assert.equal(started.tenthKill, true);
  assert.equal(trainingStartSettings().tenthKill, false);
  assert.equal(trainingStartSettings().oneShotWalk, 'loop', 'the other walk is experimental, so not until chosen');
  assert.equal(trainingStartSettings({ oneShotWalk: 'nearest' }).oneShotWalk, 'nearest');
  assert.equal(trainingStartSettings({ oneShotWalk: 'nearestArea' }).oneShotWalk, 'nearestArea');
  assert.equal(trainingStartSettings({ seekMonsters: true }).oneShotWalk, 'nearest', 'the old switch keeps its walk');
  assert.equal(trainingStartSettings({ seekMonsters: true, oneShotWalk: 'loop' }).oneShotWalk, 'loop', 'a newer choice wins');
  assert.equal(started.townOnDeath, true);
  assert.equal(started.revive, false);
  assert.deepEqual(started.loot, { categories: ['money', 'equip'], minLevel: 30, minQuality: 3, ownSect: true });
  assert.equal(trainingStartSettings({ loot: { enabled: false } }).loot, null);
  assert.equal(trainingStartSettings({ loot: { enabled: true, categories: [] } }), null);
  assert.equal(trainingStartSettings({ targetMode: 'players', range: 30, playerRange: 20 }), null);
  assert.ok(trainingStartSettings({ targetMode: 'players', range: 30, playerRange: 20, wholeMap: true }));
});
