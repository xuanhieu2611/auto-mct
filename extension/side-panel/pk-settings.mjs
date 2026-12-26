// Tự PK preferences, saved apart from Tự Đánh's. Liên Đấu 3vs3 and Thích Khách fight with its jump settings too.
// Anything missing or malformed falls back to its default.
import { TRAINING_SETTINGS_KEY, spareChoice, spareNames } from './training-settings.mjs';

const KEY = 'pkSettings';

export const DEFAULT_PK_SETTINGS = Object.freeze({
  mouseMove: false,
  wholeMap: true,
  range: 20,
  jumpToPlayers: false,
  pkJumpStyle: 'around',
  spare: Object.freeze({ guild: false, party: true, spouse: false, names: Object.freeze([]) }),
  enemies: Object.freeze({ names: Object.freeze([]), guilds: Object.freeze([]) }),
  switchTargets: false,
  // Tab in the game starts and stops Tự PK (runner/pk-key.mjs).
  tabKey: false,
});

export function normalizePkSettings(raw) {
  const defaults = DEFAULT_PK_SETTINGS;
  const settings = raw && typeof raw === 'object' ? raw : {};
  return {
    mouseMove: typeof settings.mouseMove === 'boolean' ? settings.mouseMove : defaults.mouseMove,
    wholeMap: typeof settings.wholeMap === 'boolean' ? settings.wholeMap : defaults.wholeMap,
    range: Number.isInteger(settings.range) && settings.range >= 1 && settings.range <= 100 ? settings.range : defaults.range,
    jumpToPlayers: typeof settings.jumpToPlayers === 'boolean' ? settings.jumpToPlayers : defaults.jumpToPlayers,
    pkJumpStyle: settings.pkJumpStyle === 'retreat' ? 'retreat' : defaults.pkJumpStyle,
    spare: spareChoice(settings.spare, defaults.spare.party),
    enemies: { names: spareNames(settings.enemies?.names), guilds: spareNames(settings.enemies?.guilds) },
    switchTargets: typeof settings.switchTargets === 'boolean' ? settings.switchTargets : defaults.switchTargets,
    tabKey: typeof settings.tabKey === 'boolean' ? settings.tabKey : defaults.tabKey,
  };
}

// What Tự PK's Bắt đầu sends to the shared Tự Đánh engine: players only, never monsters or drops, and no revive or walk
// back, since it waits for the game's revive or the player's, as Liên Đấu 3vs3 does. With Di chuyển bằng chuột, the
// player goes anywhere on the map and Tự PK never jumps, whatever the saved area and jump choices.
export function pkStartSettings(saved) {
  const { mouseMove, wholeMap, range, jumpToPlayers, pkJumpStyle, spare, enemies, switchTargets } = normalizePkSettings(saved);
  return {
    targetMode: 'playersOnly', mouseMove, wholeMap: mouseMove || wholeMap, range, playerRange: range,
    loot: null, revive: false, townOnDeath: false, oneShot: false, elites: true, tenthKill: false, jumpToPlayers: jumpToPlayers && !mouseMove, pkJumpStyle, spare, enemies, switchTargets, showStatus: true,
  };
}

// The first Tự PK settings of an account that played PK in Tự Đánh, from Tự Đánh's saved settings as they were before
// the split: its area, jump, and spare choices. Toàn bản đồ comes from Tự Đánh only if it fought players only there;
// a training area says nothing about PK, so otherwise it stays on.
function seedFromTraining(training) {
  const saved = training && typeof training === 'object' ? training : {};
  const { range, jumpToPlayers, pkJumpStyle, spare } = saved;
  const wholeMap = saved.targetMode === 'playersOnly' ? saved.wholeMap : undefined;
  return normalizePkSettings({ wholeMap, range, jumpToPlayers, pkJumpStyle, spare });
}

// The saved settings. An account with none yet is seeded once from Tự Đánh's, and the seed is saved.
export async function loadPkSettings(storage) {
  let saved;
  try {
    ({ [KEY]: saved } = await storage.get(KEY));
  } catch {
    return normalizePkSettings();
  }
  if (saved !== undefined) return normalizePkSettings(saved);
  let training;
  try {
    ({ [TRAINING_SETTINGS_KEY]: training } = await storage.get(TRAINING_SETTINGS_KEY));
  } catch {
    return normalizePkSettings();
  }
  const seeded = seedFromTraining(training);
  try {
    await storage.set({ [KEY]: seeded });
  } catch {
    // The seed is read again next time.
  }
  return seeded;
}

export async function savePkSettings(storage, settings) {
  await storage.set({ [KEY]: normalizePkSettings(settings) });
}
