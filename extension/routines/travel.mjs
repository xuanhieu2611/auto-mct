// A remembered spot is one map tile for one character on one game server.
const tile = value => Number.isSafeInteger(value) && value >= 0 && value <= 32767;
const count = value => Number.isSafeInteger(value) && value >= 0;

export function makeSpot(target, here) {
  const spot = {
    origin: target?.origin, characterId: target?.characterId,
    sceneId: here?.sceneId, sceneName: typeof here?.sceneName === 'string' ? here.sceneName.trim() : '',
    tx: here?.tx, ty: here?.ty,
  };
  return validSpot(spot) ? spot : null;
}

export function validSpot(spot) {
  return typeof spot?.origin === 'string' && Number.isSafeInteger(spot.characterId) && spot.characterId > 0
    && Number.isSafeInteger(spot.sceneId) && spot.sceneId > 0 && typeof spot.sceneName === 'string'
    && tile(spot.tx) && tile(spot.ty);
}

// The game or server can halt a walk the player didn't stop, as when a long walk on foot makes the character
// mount or the server corrects its position. Runners walk that leg again from where it stopped, after this
// pause, up to this many times per leg.
export const WALK_RESTARTS = 10;
export const WALK_RESTART_MS = 1000;
// A blocked walk, one that stood on the same tile or that the game couldn't go on with, is routed again at once this
// many times, then every JAM_RETRY_MS for as long as the routine runs.
export const JAM_RESTARTS = 2;
export const JAM_RETRY_MS = 5 * 60_000;
export const walkingAgain = message => `${message.replace(/ Đã dừng chuyến đi\.$/, '')} Đang đi lại…`;

export const walkingLater = message => `${message.replace(/ Đã dừng chuyến đi\.$/, '')} Sẽ thử lại sau ${JAM_RETRY_MS / 60_000} phút…`;

export const spotLabel = spot => `${spot.sceneName || `Bản đồ ${spot.sceneId}`} (${spot.tx}, ${spot.ty})`;

// Maps with no portal in, entered from an NPC's paid teleport menu instead.
// Cổ Mộ Mật Thất 1–5: Truyền Tống in Tương Dương, menu function 37 (the client's Cổ Mộ Mật Thất panel).
// The user lets floors 1 and 2 go without approval. Floors 3–5 always ask first, even when listed as free.
const npcEntries = [
  {
    floors: [20217, 20218, 20219, 20220, 20221], unapproved: [20217, 20218],
    npcId: 1656, npcName: 'Truyền Tống', npcSceneId: 20002, npcSceneName: 'Tương Dương', func: 37,
  },
];

// `approval` says whether the teleport waits for the user to approve its exact cost.
export function entryFor(sceneId) {
  const entry = npcEntries.find(({ floors }) => floors.includes(sceneId));
  if (!entry) return null;
  const { floors, unapproved, ...rest } = entry;
  return { ...rest, sceneId, approval: !unapproved.includes(sceneId) };
}

// The NPC leg of a trip walks to the NPC itself rather than a tile.
export const npcStop = (spot, entry) => ({
  origin: spot.origin, characterId: spot.characterId,
  sceneId: entry.npcSceneId, sceneName: entry.npcSceneName, npcId: entry.npcId, npcName: entry.npcName,
});

// A teleport quote as read from the NPC's menu, checked before asking for approval.
export function quoteProblem(quote, entry) {
  if (quote?.sceneId !== entry.sceneId || typeof quote.name !== 'string' || !quote.name.trim()) return 'Menu của NPC không có tầng đó.';
  if (!count(quote.cost) || !count(quote.levelMin) || !count(quote.levelMax) || !count(quote.copper) || !count(quote.level)) {
    return 'Không xác minh được giá hoặc điều kiện dịch chuyển.';
  }
  if (quote.open !== true) return `${quote.name} hiện chưa mở.`;
  if (quote.level < quote.levelMin) return `${quote.name} cần cấp ${quote.levelMin}.`;
  if (quote.copper < quote.cost) return `Không đủ đồng để tới ${quote.name}.`;
  return '';
}
