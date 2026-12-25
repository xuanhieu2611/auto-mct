import { spotLabel, validSpot } from './travel.mjs';

export const OUTINGS = Object.freeze(['repair', 'potions', 'boss', 'socBau', 'spot']);
export const REPAIR_CAP = 500_000;
export const SUPPLY_POLL_MS = 10_000;
export const SPOT_EMPTY_MS = 30_000;
export const BOSS_WINDOW_MS = 180_000;
export const BOSS_REFRESH_MS = 30 * 60_000;
export const BOSS_LOOT_IDLE_MS = 1200;
export const BOSS_LOOT_MAX_MS = 20_000;
// Sóc Báu: 13:00-13:30 and 19:00-19:30 in Vietnam (UTC+7), whatever the computer's own time zone.
export const SOC_HOURS = Object.freeze([13, 19]);
export const SOC_LEAD_MS = 2 * 60_000;
export const SOC_SLOT_MS = 30 * 60_000;
export const SOC_SCENE = 20002;
export const SOC_NAME = 'Sóc Báu';
export const SOC_SETTLE_MS = 1500;
export const SOC_LOOK_MS = 4000;
export const SOC_FIGHT_MS = 150_000;
const VN_OFFSET_MS = 7 * 3600_000;
const DAY_MS = 86_400_000;

export const bossName = name => typeof name === 'string' ? name.normalize('NFC').trim().replace(/\s+/g, ' ') : '';

export function bossCatalog(rows) {
  const byName = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const name = bossName(row?.name);
    if (name && !byName.has(name)) byName.set(name, {
      name, level: Number.isSafeInteger(row.level) && row.level > 0 ? row.level : null, map: bossName(row.map),
    });
  }
  return [...byName.values()];
}

export function bossRound(reply) {
  const { readAt, secs, next } = reply ?? {};
  // An empty next field and zero seconds is also the client's empty response.
  if (!Number.isSafeInteger(readAt) || !Number.isSafeInteger(secs) || secs < 0 || (!secs && !next)) return null;
  const at = readAt + secs * 1000;
  return Number.isSafeInteger(at) ? at : null;
}

// Done is channel-local. A zero-HP row is only a fallback before the scheduled spawn.
export function bossChoice(rows, ticked, done = new Set(), waiting = true) {
  let best = null;
  for (const row of rows ?? []) {
    if (!row || !ticked.includes(bossName(row.name)) || done.has(row.id)
      || !Number.isSafeInteger(row.id) || !(row.id > 0) || !Number.isSafeInteger(row.sceneId) || !(row.sceneId > 0)
      || ![row.x, row.y].every(tile => Number.isInteger(tile) && tile >= 0 && tile <= 32767)
      || !Number.isFinite(row.percent) || row.percent < 0 || row.percent > 100 || (!waiting && row.percent === 0)) continue;
    if (!best || row.percent > best.percent) best = row;
  }
  return best;
}

export function bossLeave({ players, killedByOther, appeared, now, roundAt }) {
  if (players >= 5) return 'crowd';
  if (killedByOther) return 'other';
  if (!appeared && now >= roundAt + BOSS_WINDOW_MS) return 'missing';
  return null;
}

export function bossChannels(current, channels) {
  const valid = id => Number.isInteger(id) && id > 0 && id <= 255;
  return valid(current) ? [...new Set([current, ...(channels ?? [1, 2, 3, 4, 5, 6, 7, 8]).filter(valid)])] : [];
}

// The Sóc Báu slot open now, or the next one. `openAt` is 2 minutes before the start; the key names the Vietnam date.
export function socSlot(now) {
  const today = Math.floor((now + VN_OFFSET_MS) / DAY_MS);
  for (const day of [today, today + 1]) {
    for (const hour of SOC_HOURS) {
      const startAt = day * DAY_MS + hour * 3600_000 - VN_OFFSET_MS;
      const endAt = startAt + SOC_SLOT_MS;
      if (now < endAt) {
        return { key: `${new Date(day * DAY_MS).toISOString().slice(0, 10)}#${hour}`, hour, openAt: startAt - SOC_LEAD_MS, startAt, endAt };
      }
    }
  }
}

export const sameSpot = (a, b) => a.origin === b.origin && a.characterId === b.characterId
  && a.sceneId === b.sceneId && a.tx === b.tx && a.ty === b.ty;

export function rotationSpots(settings, target) {
  if (!settings.spotRotation || settings.wholeMap || settings.map) return [];
  return (settings.spots ?? []).filter(spot => validSpot(spot)
    && spot.origin === target.origin && spot.characterId === target.characterId);
}

export function nextSpot(spots, home) {
  return spots[(spots.findIndex(spot => sameSpot(spot, home)) + 1) % spots.length];
}

export const potionBuyList = potions => (potions?.items ?? []).map(({ name, count }) => ({ name, count }));

export function nextOuting(facts, settings, now) {
  const due = {
    repair: settings.repair === true && facts.repairStoneCount === 0 && facts.broken?.length > 0,
    potions: settings.potions?.enabled === true && potionBuyList(settings.potions).some(({ name }) => facts.counts?.[name] === 0),
    boss: settings.bossHunt?.enabled === true && settings.bossHunt.names?.length > 0
      && Number.isFinite(facts.bossDueMs) && Math.abs(facts.bossDueMs - now) <= BOSS_WINDOW_MS,
    socBau: settings.socBau === true && !!facts.socSlot && now >= facts.socSlot.openAt && now < facts.socSlot.endAt
      && facts.socDone !== true,
    spot: settings.spotRotation === true && settings.spots?.length >= 2 && !settings.wholeMap && !settings.map
      && Number.isInteger(facts.liveInRange) && facts.liveInRange < 2
      && Number.isFinite(facts.emptySinceMs) && now - facts.emptySinceMs >= SPOT_EMPTY_MS,
  };
  return OUTINGS.find(kind => due[kind]) ?? null;
}

export const outingStartMessage = kind => ({
  repair: 'Đang đi sửa đồ…', potions: 'Đang đi mua thuốc…', boss: 'Đang chuẩn bị săn Boss thế giới…',
  socBau: 'Đang chuẩn bị săn Sóc Báu…', spot: 'Đang đổi chỗ luyện…',
})[kind];

const outingName = kind => ({
  repair: 'Sửa đồ', potions: 'Mua thuốc', boss: 'Săn Boss thế giới', socBau: 'Săn Sóc Báu',
})[kind];

// A failed outing isn't tried again until the player's next Bắt đầu.
export const outingOffMessage = (kind, reason) => `${reason} Đã tắt ${outingName(kind)} tới lần Bắt đầu sau.`;
export const spotSkippedMessage = (spot, reason) => `Chưa đến được ${spotLabel(spot)}. ${reason} Bỏ qua chỗ này tới lần Bắt đầu sau.`;

// Why an outing that is due doesn't start from a floor whose teleport back needs the player's approval.
export const outingHeldMessage = (kind, home) => `Chưa đi ${({
  repair: 'sửa đồ', potions: 'mua thuốc', boss: 'săn Boss thế giới', socBau: 'săn Sóc Báu',
})[kind]}: quay lại ${spotLabel(home)} cần bạn duyệt dịch chuyển. Vẫn luyện tiếp.`;

export function outingSupply(kind, settings) {
  return kind === 'repair'
    ? { npcId: 1638, action: { op: 'repair', cap: REPAIR_CAP } }
    : { npcId: 1639, action: { op: 'buy', items: potionBuyList(settings.potions), cap: settings.potions.cap } };
}
