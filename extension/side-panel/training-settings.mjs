// Tự Đánh preferences saved between panel sessions. Anything missing or malformed falls back to its default.
const KEY = 'trainingSettings';
const CATEGORIES = ['money', 'equip', 'task', 'drug', 'material', 'other'];
const QUALITIES = [0, 2, 3, 4];

export const DEFAULT_TRAINING_SETTINGS = Object.freeze({
  targetMode: 'monsters',
  wholeMap: false,
  range: 20,
  playerRange: 15,
  oneShot: false,
  elites: true,
  tenthKill: false,
  jumpToPlayers: false,
  spare: 'none',
  revive: true,
  walkBack: false,
  loot: Object.freeze({ enabled: false, categories: CATEGORIES, minLevel: 0, minQuality: 0, ownSect: false }),
});

const integer = (value, min, max, fallback) => (Number.isInteger(value) && value >= min && value <= max ? value : fallback);
const flag = (value, fallback) => (typeof value === 'boolean' ? value : fallback);

export function normalizeTrainingSettings(raw) {
  const defaults = DEFAULT_TRAINING_SETTINGS;
  const settings = raw && typeof raw === 'object' ? raw : {};
  const loot = settings.loot && typeof settings.loot === 'object' ? settings.loot : {};
  return {
    targetMode: ['monsters', 'all', 'players', 'playersOnly'].includes(settings.targetMode) ? settings.targetMode : defaults.targetMode,
    wholeMap: flag(settings.wholeMap, defaults.wholeMap),
    range: integer(settings.range, 1, 100, defaults.range),
    playerRange: integer(settings.playerRange, 1, 100, defaults.playerRange),
    oneShot: flag(settings.oneShot, defaults.oneShot),
    elites: flag(settings.elites, defaults.elites),
    tenthKill: flag(settings.tenthKill, defaults.tenthKill),
    jumpToPlayers: flag(settings.jumpToPlayers, defaults.jumpToPlayers),
    spare: ['none', 'guild', 'party'].includes(settings.spare) ? settings.spare : defaults.spare,
    revive: flag(settings.revive, defaults.revive),
    walkBack: flag(settings.walkBack, defaults.walkBack),
    loot: {
      enabled: flag(loot.enabled, defaults.loot.enabled),
      categories: Array.isArray(loot.categories)
        ? CATEGORIES.filter(category => loot.categories.includes(category))
        : [...defaults.loot.categories],
      minLevel: integer(loot.minLevel, 0, 65535, defaults.loot.minLevel),
      minQuality: QUALITIES.includes(loot.minQuality) ? loot.minQuality : defaults.loot.minQuality,
      ownSect: flag(loot.ownSect, defaults.loot.ownSect),
    },
  };
}

// What Tự Đánh's Bắt đầu sends for these saved settings, as Hàng ngày starts it, or null while the panel wouldn't let
// them start: Nhặt đồ with no item type, or a player range below the training range.
export function trainingStartSettings(saved) {
  const settings = normalizeTrainingSettings(saved);
  const { loot, targetMode } = settings;
  if (loot.enabled && !loot.categories.length) return null;
  if (!settings.wholeMap && targetMode === 'players' && settings.playerRange < settings.range) return null;
  // The equipment filter applies only while Trang bị is picked up.
  const equip = loot.categories.includes('equip');
  return {
    targetMode,
    loot: loot.enabled ? {
      categories: loot.categories, minLevel: equip ? loot.minLevel : 0, minQuality: equip ? loot.minQuality : 0, ownSect: equip && loot.ownSect,
    } : null,
    wholeMap: settings.wholeMap, range: settings.range, playerRange: settings.playerRange,
    revive: settings.revive, townOnDeath: settings.walkBack,
    oneShot: targetMode !== 'playersOnly' && settings.oneShot, elites: settings.elites, jumpToPlayers: settings.jumpToPlayers,
    tenthKill: targetMode !== 'playersOnly' && settings.tenthKill,
    spare: settings.spare,
  };
}

export async function loadTrainingSettings(storage) {
  try {
    const { [KEY]: saved } = await storage.get(KEY);
    return normalizeTrainingSettings(saved);
  } catch {
    return normalizeTrainingSettings();
  }
}

export async function saveTrainingSettings(storage, settings) {
  await storage.set({ [KEY]: normalizeTrainingSettings(settings) });
}
