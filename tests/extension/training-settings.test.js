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
    revive: false, walkBack: true,
    loot: { enabled: true, categories: ['equip', 'money'], minLevel: 40, minQuality: 3, ownSect: true },
  };
  await saveTrainingSettings(storage, settings);
  assert.deepEqual(await loadTrainingSettings(storage), {
    ...settings, loot: { ...settings.loot, categories: ['money', 'equip'] },
  });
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
