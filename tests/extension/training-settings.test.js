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
    targetMode: 'all', wholeMap: true, range: 35, playerRange: 50, oneShot: true, elites: false, tenthKill: true, jumpToPlayers: true, spare: 'party',
    revive: false, walkBack: true, repair: true, spotRotation: false, spots: [],
    potions: { enabled: true, cap: 250_000, items: [{ name: 'Ninh Hoàn', count: 100 }] },
    loot: { enabled: true, categories: ['equip', 'money'], minLevel: 40, minQuality: 3, ownSect: true },
  };
  await saveTrainingSettings(storage, settings);
  assert.deepEqual(await loadTrainingSettings(storage), {
    ...settings, bossHunt: { enabled: false, names: [] }, socBau: false, loot: { ...settings.loot, categories: ['money', 'equip'] },
  });
});

test('outings are opt-in and the potion list keeps up to five valid distinct names', async () => {
  const { normalizeTrainingSettings, trainingStartSettings } = await load;
  assert.equal(trainingStartSettings().repair, false);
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

test('players-only mode is a saved target mode', async () => {
  const { normalizeTrainingSettings } = await load;
  assert.equal(normalizeTrainingSettings({ targetMode: 'playersOnly' }).targetMode, 'playersOnly');
});

test('malformed values fall back field by field', async () => {
  const { loadTrainingSettings, DEFAULT_TRAINING_SETTINGS } = await load;
  const storage = memoryStorage({
    trainingSettings: {
      targetMode: 'pvp', wholeMap: 'yes', range: 101, playerRange: 0, oneShot: 'yes', elites: 'no', tenthKill: 1, jumpToPlayers: 1, spare: 'both',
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
    targetMode: 'playersOnly', oneShot: true, tenthKill: true, walkBack: true, revive: false,
    loot: { enabled: true, categories: ['equip', 'money'], minLevel: 30, minQuality: 3, ownSect: true },
  });
  assert.equal(started.oneShot, false, 'Chỉ đánh người chơi never one-shots monsters');
  assert.equal(started.tenthKill, false, 'nor saves a Liên trảm kill');
  assert.equal(trainingStartSettings({ tenthKill: true }).tenthKill, true);
  assert.equal(started.townOnDeath, true);
  assert.equal(started.revive, false);
  assert.deepEqual(started.loot, { categories: ['money', 'equip'], minLevel: 30, minQuality: 3, ownSect: true });
  assert.equal(trainingStartSettings({ loot: { enabled: false } }).loot, null);
  assert.equal(trainingStartSettings({ loot: { enabled: true, categories: [] } }), null);
  assert.equal(trainingStartSettings({ targetMode: 'players', range: 30, playerRange: 20 }), null);
  assert.ok(trainingStartSettings({ targetMode: 'players', range: 30, playerRange: 20, wholeMap: true }));
});
