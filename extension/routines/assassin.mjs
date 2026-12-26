// Thích Khách: take a Thích Khách Mật Lệnh at Lục Tiểu Phụng, find the player it names on their channel and map,
// defeat them with our Tự Đánh, hand the mission in and claim the reward, turn after turn while the game still gives
// free turns today. With the player's paid options on, a new target can be bought for 5 TPoint, and more turns taken
// with Mật Lệnh already in the bag. Every decision here reads the facts the assassin page reports.

// The client's own constants: the mission's task ID, the Mật Lệnh item, and Lục Tiểu Phụng, who gives and takes it.
export const TASK_ID = 20001;
export const LETTER_ID = 9709;
export const GIVER = { id: 1681, name: 'Lục Tiểu Phụng', sceneId: 20002, sceneName: 'Tương Dương' };
// The mission's status in game.cisha.state(): none, running, ready to hand in, over time, failed.
export const NONE = 0;
export const ACTIVE = 1;
export const READY = 2;
export const LATE = 3;
export const FAILED = 4;
// The extras the game allows a day, from Thích Khách Mật Lệnh, as the user said on 2026-12-22. The free turns are the
// server's own `limit`: 1, or 2 with VIP. So a day has at most `limit` + EXTRA_MAX turns. Autonhalam stops at 8 extras
// and 10 turns.
export const EXTRA_MAX = 10;
export const maxTurns = limit => limit + EXTRA_MAX;
// A new target costs this much TPoint, and is bought after more than DEATH_LIMIT deaths on one target. A run buys
// at most REROLL_LIMIT, so a string of unreachable targets can't keep spending.
export const REROLL_COST = 5;
export const DEATH_LIMIT = 3;
export const REROLL_LIMIT = 3;
// The fight: Tự Đánh's range around where it starts, how close to the Mật Lệnh's tile it starts, how long the target
// may stay out of sight before the Mật Lệnh is read again, how many walks to the target or lost sights a run allows
// for one target, and how long one fight may last.
export const PREY_RANGE = 30;
export const PREY_NEAR = 8;
export const LOST_MS = 20_000;
export const CHASE_LIMIT = 8;
export const FIGHT_MS = 3 * 60_000;
// The game refuses a channel change for a while after fighting. The channel page waits out the time the game says and
// asks once more; refused again, as when hit meanwhile, the change is tried in Tương Dương, where no monster comes, and
// given up after TOWN_CHANNEL_TRIES refusals there in a row.
export const TOWN_CHANNEL_TRIES = 3;
// While the target is offline, the Mật Lệnh is opened again this often: they may come back, or the game may name someone
// else. The game's own time limit on the mission ends the wait.
export const OFFLINE_READ_MS = 5000;
// The Mật Lệnh's window may fail to open this many times in a row before the run ends.
export const ORDER_TRIES = 3;

// The player's choices, saved per account. All paid options are off unless set; the count is 1 to EXTRA_MAX.
export function normalizeAssassinSettings(raw) {
  const settings = raw && typeof raw === 'object' ? raw : {};
  const count = settings.extraCount;
  return {
    rerollMap: settings.rerollMap === true,
    rerollDeaths: settings.rerollDeaths === true,
    extras: settings.extras === true,
    extraCount: Number.isSafeInteger(count) && count >= 1 && count <= EXTRA_MAX ? count : 1,
  };
}

// The game's day, in Vietnam's time (UTC+7), as YYYY-MM-DD, for counting the extras used today.
export const serverDay = now => new Date(now + 7 * 3_600_000).toISOString().slice(0, 10);

// The extras still allowed today, from the saved count `usage` ({ day, used }).
export function extrasLeft(settings, usage, now) {
  const used = usage?.day === serverDay(now) && Number.isSafeInteger(usage.used) ? usage.used : 0;
  return settings.extras ? Math.max(0, settings.extraCount - used) : 0;
}

// The next step, from one read of the game. `kills` counts the missions handed in this run, `extras` the extras still
// allowed today. Each step is one of:
// - wait: the game's Thích Khách data isn't in yet; read again.
// - claim: claim a reward waiting; go and accept: walk up to Lục Tiểu Phụng and take a free turn.
// - extra: start a turn with a Mật Lệnh already in the bag; hunt: find and defeat the target.
// - goEnd and handin: walk up to Lục Tiểu Phụng and hand the mission in.
// - done, or stop with `outcome` 'skipped' (nothing to do now) or 'stopped' (the player is needed).
export function nextAssassinStep(settings, facts, { kills = 0, extras = 0 } = {}) {
  const stop = (message, outcome = 'stopped') => ({ kind: 'stop', message, outcome });
  const none = message => (kills ? { kind: 'done', message } : stop(message, 'skipped'));
  if (facts.dead) return stop('Nhân vật đã chết. Hãy hồi sinh rồi bắt đầu lại.');
  if (!facts.known) return { kind: 'wait', message: 'Đang đọc dữ liệu Thích Khách…' };
  const { state } = facts;
  if (state.reward) return { kind: 'claim' };
  switch (state.status) {
    case READY: return facts.nearEnd ? { kind: 'handin' } : { kind: 'goEnd' };
    case LATE: return stop('Nhiệm vụ Thích Khách đã quá giờ. Hãy hủy nó trong game.');
    case FAILED: return stop('Nhiệm vụ Thích Khách đã thất bại. Hãy hủy nó trong game.');
    case ACTIVE: return state.target > 0 ? { kind: 'hunt' } : { kind: 'wait', message: 'Đang chờ game giao mục tiêu…' };
    case NONE:
      if (state.closed) return none('Giờ này game không cho nhận Thích Khách.');
      if (state.taken < state.limit) return facts.nearAccept ? { kind: 'accept' } : { kind: 'go' };
      if (state.taken >= maxTurns(state.limit)) return none(`Đã nhận đủ ${maxTurns(state.limit)} lượt Thích Khách hôm nay.`);
      if (!settings.extras) return none('Đã hết lượt Thích Khách miễn phí hôm nay.');
      if (extras <= 0) return none(`Đã dùng đủ ${settings.extraCount} Thích Khách Mật Lệnh hôm nay.`);
      if (!(facts.letters > 0)) return none('Không còn Thích Khách Mật Lệnh trong túi.');
      return { kind: 'extra' };
    default:
      return stop('Không hiểu trạng thái Thích Khách của game.');
  }
}

// Why the target named by `order` (the Mật Lệnh as the assassin page read it) can't be reached by walking there, or ''.
export function mapProblem(order, level) {
  if (order.sceneId === null) return `Không tìm thấy bản đồ ${order.map} để tới chỗ ${order.name}.`;
  if (order.levelLimit > level) return `${order.map} cần cấp ${order.levelLimit}.`;
  return '';
}

// Why no new target may be bought now for the reason `why` ('map' or 'deaths'), or ''.
export function rerollProblem(settings, why, rerolls) {
  if (why === 'map' && !settings.rerollMap) return 'Chưa bật Đổi mục tiêu khi không vào được map.';
  if (why === 'deaths' && !settings.rerollDeaths) return 'Chưa bật Đổi mục tiêu khi chết quá 3 lần.';
  if (rerolls >= REROLL_LIMIT) return `Đã đổi mục tiêu ${REROLL_LIMIT} lần trong lượt chạy này.`;
  return '';
}

// The travel page's destinations: Lục Tiểu Phụng, and the tile the Mật Lệnh names. Both fly free with Võ Lâm Lệnh
// when the server allows it, else walk.
export const giverTrip = (target, npc) => ({
  origin: target.origin, characterId: target.characterId, sceneId: npc.sceneId, sceneName: npc.sceneName,
  npcId: npc.id, npcName: npc.name, vipFlight: true,
});
export const preyTrip = (target, order) => ({
  origin: target.origin, characterId: target.characterId, sceneId: order.sceneId, sceneName: order.map,
  tx: order.x, ty: order.y, vipFlight: true,
});

// Tự Đánh's settings for the fight: only the target, by ID, within PREY_RANGE of where it starts, reviving or walking
// back after a death as the player's Tự Đánh settings say, and jumping as their Tự PK settings say.
export const preySettings = (order, { revive, townOnDeath, jumpToPlayers, pkJumpStyle = 'around' }) => ({
  targetMode: 'playersOnly', loot: null, range: PREY_RANGE, revive, townOnDeath, oneShot: false, elites: true,
  jumpToPlayers, pkJumpStyle, spare: 'none', prey: { id: order.target, name: order.name },
});

// The run's last line.
export const assassinSummary = kills => `Đã xong ${kills} lượt Thích Khách.`;
