const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../extension/side-panel/pk-settings.mjs');

function memoryStorage(initial = {}) {
  const data = { ...initial };
  const writes = [];
  return {
    data,
    writes,
    async get(key) { return key in data ? { [key]: data[key] } : {}; },
    async set(values) {
      writes.push(values);
      Object.assign(data, values);
    },
  };
}

test('Tự PK defaults to the whole map, 20 tiles, no jumping, and sparing the party', async () => {
  const { DEFAULT_PK_SETTINGS, normalizePkSettings } = await load;
  assert.deepEqual(normalizePkSettings(), {
    mouseMove: false, wholeMap: true, range: 20, jumpToPlayers: false, pkJumpStyle: 'around', spare: { guild: false, party: true, spouse: false, names: [] }, enemies: { names: [], guilds: [] }, switchTargets: false, tabKey: false,
  });
  assert.deepEqual(normalizePkSettings(), DEFAULT_PK_SETTINGS);
});

test('malformed values fall back field by field, and names split as in Tự Đánh', async () => {
  const { DEFAULT_PK_SETTINGS, normalizePkSettings } = await load;
  assert.deepEqual(normalizePkSettings({ mouseMove: 'yes', wholeMap: 'no', range: 101, jumpToPlayers: 1, pkJumpStyle: 'up', spare: 7, enemies: 'x', switchTargets: 1, tabKey: 'on' }), DEFAULT_PK_SETTINGS);
  assert.equal(normalizePkSettings({ range: 0 }).range, 20);
  assert.equal(normalizePkSettings({ range: 2.5 }).range, 20);
  assert.equal(normalizePkSettings({ range: 100 }).range, 100);
  assert.deepEqual(normalizePkSettings({ spare: { guild: true, party: false, spouse: true, names: ' Một, Hai  Chữ\nMột ' } }).spare,
    { guild: true, party: false, spouse: true, names: ['Một', 'Hai  Chữ'] });
  assert.deepEqual(normalizePkSettings({ spare: { guild: true } }).spare, { guild: true, party: true, spouse: false, names: [] },
    'a choice that says nothing of the party spares it');
  assert.deepEqual(normalizePkSettings({ spare: 'guild' }).spare, { guild: true, party: false, spouse: false, names: [] });
});

test('Bắt đầu sends players only, never monsters, drops, or a revive, with the saved area, jump, and spare choices', async () => {
  const { pkStartSettings } = await load;
  const spare = { guild: true, party: false, spouse: false, names: ['Bạn'] };
  assert.deepEqual(pkStartSettings({ wholeMap: false, range: 12, jumpToPlayers: true, pkJumpStyle: 'retreat', spare }), {
    targetMode: 'playersOnly', mouseMove: false, wholeMap: false, range: 12, playerRange: 12, loot: null, revive: false, townOnDeath: false,
    oneShot: false, elites: true, tenthKill: false, jumpToPlayers: true, pkJumpStyle: 'retreat', spare, enemies: { names: [], guilds: [] }, switchTargets: false, showStatus: true,
  });
  assert.deepEqual(pkStartSettings(), {
    targetMode: 'playersOnly', mouseMove: false, wholeMap: true, range: 20, playerRange: 20, loot: null, revive: false, townOnDeath: false,
    oneShot: false, elites: true, tenthKill: false, jumpToPlayers: false, pkJumpStyle: 'around',
    spare: { guild: false, party: true, spouse: false, names: [] }, enemies: { names: [], guilds: [] }, switchTargets: false, showStatus: true,
  });
});

test('Di chuyển bằng chuột starts on the whole map without jumping, and leaves the saved area and jump choices alone', async () => {
  const { loadPkSettings, normalizePkSettings, pkStartSettings, savePkSettings } = await load;
  const saved = normalizePkSettings({ mouseMove: true, wholeMap: false, range: 12, jumpToPlayers: true, pkJumpStyle: 'retreat' });
  const storage = memoryStorage();
  await savePkSettings(storage, saved);
  const sent = pkStartSettings(await loadPkSettings(storage));
  assert.deepEqual([sent.mouseMove, sent.wholeMap, sent.jumpToPlayers], [true, true, false]);
  assert.deepEqual([storage.data.pkSettings.wholeMap, storage.data.pkSettings.range, storage.data.pkSettings.jumpToPlayers], [false, 12, true]);
  assert.deepEqual(await loadPkSettings(storage), saved);
});

test('Liên Đấu 3vs3 and Thích Khách fight the same whether Di chuyển bằng chuột is on or off', async () => {
  const { normalizePkSettings } = await load;
  const { arenaFight } = await import('../../extension/routines/arena.mjs');
  const { preySettings } = await import('../../extension/routines/assassin.mjs');
  const fights = mouseMove => {
    const pk = normalizePkSettings({ mouseMove, wholeMap: false, range: 12, jumpToPlayers: true, pkJumpStyle: 'retreat' });
    return [arenaFight({ preferBoss: true }, pk), preySettings({ target: 14, name: 'Kẻ Thù' }, { ...pk, revive: false, townOnDeath: false })];
  };
  assert.deepEqual(fights(true), fights(false));
  for (const fight of fights(true)) {
    assert.equal(fight.jumpToPlayers, true);
    assert.equal('mouseMove' in fight, false);
  }
});

test('Kẻ thù splits names and guilds as Chừa theo tên does, reaches Tự PK, and stays out of Liên Đấu 3vs3 and Thích Khách', async () => {
  const { normalizePkSettings, pkStartSettings } = await load;
  const { arenaFight } = await import('../../extension/routines/arena.mjs');
  const { preySettings } = await import('../../extension/routines/assassin.mjs');
  const enemies = { names: ['Kẻ A', 'Kẻ B'], guilds: ['Bang C'] };
  const pk = normalizePkSettings({ enemies: { names: ' Kẻ A,Kẻ B\nKẻ A, ', guilds: [' Bang C ', 7, ''], extra: 1 } });
  assert.deepEqual(pk.enemies, enemies);
  assert.deepEqual(pkStartSettings(pk).enemies, enemies);
  for (const fight of [arenaFight({ preferBoss: true }, pk), preySettings({ target: 14, name: 'x' }, { ...pk, revive: false, townOnDeath: false })]) {
    assert.equal('enemies' in fight, false);
  }
});

test('Đổi mục tiêu liên tục reaches Tự PK, and stays out of Liên Đấu 3vs3 and Thích Khách', async () => {
  const { normalizePkSettings, pkStartSettings } = await load;
  const { arenaFight } = await import('../../extension/routines/arena.mjs');
  const { preySettings } = await import('../../extension/routines/assassin.mjs');
  const pk = normalizePkSettings({ switchTargets: true });
  assert.equal(pkStartSettings(pk).switchTargets, true);
  for (const fight of [arenaFight({ preferBoss: true }, pk), preySettings({ target: 14, name: 'x' }, { ...pk, revive: false, townOnDeath: false })]) {
    assert.equal('switchTargets' in fight, false);
  }
});

test('Bật tắt bằng phím Tab stays with the panel and never reaches a fight', async () => {
  const { pkStartSettings } = await load;
  assert.equal('tabKey' in pkStartSettings({ tabKey: true }), false);
});

test('saved settings round-trip, normalized', async () => {
  const { loadPkSettings, savePkSettings } = await load;
  const storage = memoryStorage();
  const settings = { mouseMove: true, wholeMap: false, range: 35, jumpToPlayers: true, pkJumpStyle: 'retreat', spare: { guild: true, party: false, spouse: true, names: ['A'] }, enemies: { names: ['B'], guilds: ['C'] }, switchTargets: true, tabKey: true };
  await savePkSettings(storage, { ...settings, extra: true });
  assert.deepEqual(storage.data.pkSettings, settings);
  assert.deepEqual(await loadPkSettings(storage), settings);
});

test('an account without Tự PK settings is seeded once from Tự Đánh\'s, and the seed is saved', async () => {
  const { loadPkSettings } = await load;
  const training = {
    targetMode: 'playersOnly', wholeMap: true, range: 30, playerRange: 40, jumpToPlayers: true, pkJumpStyle: 'retreat',
    spare: { guild: true, party: false, spouse: true, names: ['Bạn'] }, loot: { enabled: true }, revive: true,
  };
  const storage = memoryStorage({ trainingSettings: training });
  const seeded = {
    mouseMove: false, wholeMap: true, range: 30, jumpToPlayers: true, pkJumpStyle: 'retreat', spare: { guild: true, party: false, spouse: true, names: ['Bạn'] }, enemies: { names: [], guilds: [] }, switchTargets: false, tabKey: false,
  };
  assert.deepEqual(await loadPkSettings(storage), seeded);
  assert.deepEqual(storage.data.pkSettings, seeded);
  // Later changes to Tự Đánh's settings don't reach Tự PK's.
  storage.data.trainingSettings = { ...training, range: 5, jumpToPlayers: false };
  assert.deepEqual(await loadPkSettings(storage), seeded);
  assert.equal(storage.writes.length, 1);
});

test('the seed keeps Toàn bản đồ on unless Tự Đánh fought players only with it off, and old spare choices carry over', async () => {
  const { loadPkSettings } = await load;
  const seed = async training => loadPkSettings(memoryStorage({ trainingSettings: training }));
  assert.equal((await seed({ targetMode: 'playersOnly', range: 15 })).wholeMap, true);
  assert.equal((await seed({ targetMode: 'playersOnly', wholeMap: false, range: 15 })).wholeMap, false);
  assert.equal((await seed({ targetMode: 'playersOnly', wholeMap: false })).range, 20);
  // A training area in a monster mode says nothing about PK.
  assert.equal((await seed({ targetMode: 'monsters', wholeMap: false })).wholeMap, true);
  assert.deepEqual((await seed({ spare: 'guild' })).spare, { guild: true, party: false, spouse: false, names: [] });
  assert.equal((await seed({ spare: { guild: false, party: false, spouse: false, names: [] } })).spare.party, false);
  // With neither saved, the defaults are saved.
  const empty = memoryStorage();
  const { DEFAULT_PK_SETTINGS } = await load;
  assert.deepEqual(await loadPkSettings(empty), DEFAULT_PK_SETTINGS);
  assert.deepEqual(empty.data.pkSettings, DEFAULT_PK_SETTINGS);
});

test('a storage failure still loads the defaults, and a failed seed save is tried again next time', async () => {
  const { loadPkSettings, DEFAULT_PK_SETTINGS } = await load;
  assert.deepEqual(await loadPkSettings({ async get() { throw new Error('unavailable'); } }), DEFAULT_PK_SETTINGS);
  const storage = memoryStorage({ trainingSettings: { range: 9 } });
  const set = storage.set;
  storage.set = async () => { throw new Error('full'); };
  assert.equal((await loadPkSettings(storage)).range, 9);
  assert.equal(storage.data.pkSettings, undefined);
  storage.set = set;
  assert.equal((await loadPkSettings(storage)).range, 9);
  assert.equal(storage.data.pkSettings.range, 9);
});
