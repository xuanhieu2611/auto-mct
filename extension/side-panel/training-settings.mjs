// Tự Đánh preferences saved between panel sessions. Anything missing or malformed falls back to its default.
import { bossName, sameSpot } from '../routines/outings.mjs';
import { makeSpot } from '../routines/travel.mjs';

// Where they are saved, in the account's own `storage.local`. Tự PK seeds its own settings from them once.
export const TRAINING_SETTINGS_KEY = 'trainingSettings';
const KEY = TRAINING_SETTINGS_KEY;
const CATEGORIES = ['money', 'equip', 'task', 'drug', 'material', 'other'];
const QUALITIES = [0, 2, 3, 4];
export const MAX_POTIONS = 5;
export const MAX_SPOTS = 10;

export const DEFAULT_TRAINING_SETTINGS = Object.freeze({
  targetMode: 'monsters',
  wholeMap: false,
  range: 20,
  playerRange: 15,
  oneShot: true,
  oneShotWalk: 'loop',
  elites: true,
  tenthKill: false,
  jumpToPlayers: false,
  pkJumpStyle: 'around',
  interceptName: '',
  spare: Object.freeze({ guild: false, party: false, spouse: false, names: Object.freeze([]) }),
  revive: true,
  walkBack: false,
  repair: false,
  repairStone: false,
  expPill: false,
  bossHunt: Object.freeze({ enabled: false, names: Object.freeze([]) }),
  socBau: false,
  spotRotation: false,
  spots: Object.freeze([]),
  potions: Object.freeze({ enabled: false, items: Object.freeze([]), cap: 100_000 }),
  loot: Object.freeze({ enabled: true, categories: CATEGORIES, minLevel: 0, minQuality: 0, ownSect: false }),
});

const integer = (value, min, max, fallback) => (Number.isInteger(value) && value >= min && value <= max ? value : fallback);
const flag = (value, fallback) => (typeof value === 'boolean' ? value : fallback);

function potionItems(raw) {
  const items = new Map();
  for (const entry of Array.isArray(raw) ? raw : []) {
    const name = typeof entry?.name === 'string' ? entry.name.normalize('NFC').trim().replace(/\s+/g, ' ') : '';
    if (name && !items.has(name) && integer(entry.count, 1, 9999, 0)) items.set(name, { name, count: entry.count });
    if (items.size === MAX_POTIONS) break;
  }
  return [...items.values()];
}

function trainingSpots(raw) {
  const spots = [];
  for (const entry of Array.isArray(raw) ? raw : []) {
    const spot = makeSpot(entry, entry);
    if (spot && !spots.some(saved => sameSpot(saved, spot))) spots.push(spot);
    if (spots.length === MAX_SPOTS) break;
  }
  return spots;
}

export function spareNames(raw) {
  const names = typeof raw === 'string' ? raw.split(/[,\r\n]+/) : Array.isArray(raw) ? raw : [];
  return [...new Set(names.filter(name => typeof name === 'string').map(name => name.trim()).filter(Boolean))];
}

// Whom to spare in player fights: guildmates, party members, the spouse, and exact names. A legacy single choice
// ('guild' or 'party') still counts. `party` applies when the saved choice says nothing about party members.
export function spareChoice(raw, party = false) {
  if (typeof raw === 'string') return { guild: raw === 'guild', party: raw === 'party', spouse: false, names: [] };
  return {
    guild: raw?.guild === true,
    party: typeof raw?.party === 'boolean' ? raw.party : party,
    spouse: raw?.spouse === true,
    names: spareNames(raw?.names),
  };
}

export function formatInterceptNames(raw) {
  return spareNames(typeof raw === 'string' ? raw.normalize('NFC') : '').join(', ');
}

export function normalizeTrainingSettings(raw) {
  const defaults = DEFAULT_TRAINING_SETTINGS;
  const settings = raw && typeof raw === 'object' ? raw : {};
  const loot = settings.loot && typeof settings.loot === 'object' ? settings.loot : {};
  return {
    // Chỉ đánh người chơi moved to Tự PK, so a saved one trains on monsters.
    targetMode: ['monsters', 'all', 'players'].includes(settings.targetMode) ? settings.targetMode : defaults.targetMode,
    wholeMap: flag(settings.wholeMap, defaults.wholeMap),
    range: integer(settings.range, 1, 100, defaults.range),
    playerRange: integer(settings.playerRange, 1, 100, defaults.playerRange),
    oneShot: flag(settings.oneShot, defaults.oneShot),
    // A saved Đi tới quái gần nhất switch, from before the choice had three modes, keeps its walk.
    oneShotWalk: ['loop', 'nearest', 'nearestArea'].includes(settings.oneShotWalk) ? settings.oneShotWalk
      : settings.seekMonsters === true ? 'nearest' : defaults.oneShotWalk,
    elites: flag(settings.elites, defaults.elites),
    tenthKill: flag(settings.tenthKill, defaults.tenthKill),
    jumpToPlayers: flag(settings.jumpToPlayers, defaults.jumpToPlayers),
    pkJumpStyle: settings.pkJumpStyle === 'retreat' ? 'retreat' : defaults.pkJumpStyle,
    interceptName: formatInterceptNames(settings.interceptName),
    spare: spareChoice(settings.spare),
    revive: flag(settings.revive, defaults.revive),
    walkBack: flag(settings.walkBack, defaults.walkBack),
    repair: flag(settings.repair, defaults.repair),
    repairStone: flag(settings.repairStone, defaults.repairStone),
    expPill: flag(settings.expPill, defaults.expPill),
    bossHunt: {
      enabled: settings.bossHunt?.enabled === true,
      names: [...new Set((Array.isArray(settings.bossHunt?.names) ? settings.bossHunt.names : []).map(bossName).filter(Boolean))],
    },
    socBau: flag(settings.socBau, defaults.socBau),
    spotRotation: flag(settings.spotRotation, defaults.spotRotation),
    spots: trainingSpots(settings.spots),
    potions: {
      enabled: flag(settings.potions?.enabled, defaults.potions.enabled),
      items: potionItems(settings.potions?.items),
      cap: integer(settings.potions?.cap, 1, Number.MAX_SAFE_INTEGER, defaults.potions.cap),
    },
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
    oneShot: settings.oneShot, oneShotWalk: settings.oneShotWalk, elites: settings.elites, jumpToPlayers: settings.jumpToPlayers,
    pkJumpStyle: settings.pkJumpStyle,
    ...(settings.interceptName && { interceptName: settings.interceptName }),
    tenthKill: settings.tenthKill,
    spare: settings.spare,
    repair: settings.repair, repairStone: settings.repairStone, expPill: settings.expPill, potions: settings.potions,
    spots: settings.spots, spotRotation: settings.spotRotation, bossHunt: settings.bossHunt, socBau: settings.socBau,
    // Boss thế giới and Sóc Báu pick up their drops even with Nhặt đồ off.
    ...((settings.bossHunt.enabled || settings.socBau) && { bossLoot: {
      categories: loot.categories.length ? loot.categories : CATEGORIES,
      minLevel: equip ? loot.minLevel : 0, minQuality: equip ? loot.minQuality : 0, ownSect: equip && loot.ownSect,
    } }),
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
