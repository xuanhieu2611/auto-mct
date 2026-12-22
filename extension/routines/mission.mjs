// Nhiệm Vụ Ngày and Nhiệm Vụ Tuần, round after round, from the client's own task store (game.tasks.store).
// Task IDs, types, states, and objective kinds come from the live client build 0df63b6751ac and user-approved
// live daily rounds (2026-12-19). See docs/findings/missions.md.
// A daily's 10th and 20th rounds (`milestones`) also offer items, rerolled with each Tăng phần thưởng press; `prize`
// is the one the player raises for. With Chỉ làm lần 10, 20, every other daily round is abandoned right after it is
// accepted (static, live build 7a6506502d9a; see docs/findings/missions.md).
export const MISSIONS = Object.freeze([
  Object.freeze({
    id: 'daily', taskId: 3002, type: 3, name: 'Nhiệm Vụ Ngày', label: 'Nhiệm vụ ngày', period: 'hôm nay', raises: true,
    milestones: Object.freeze([10, 20]), prize: Object.freeze({ id: 1215, name: 'Chân Long Đồng Nhân' }),
  }),
  Object.freeze({ id: 'weekly', taskId: 3001, type: 5, name: 'Nhiệm Vụ Tuần', label: 'Nhiệm vụ tuần', period: 'tuần này', raises: false }),
]);

export const missionById = id => MISSIONS.find(mission => mission.id === id) ?? null;

// The store's task states.
export const ACCEPTABLE = 0;
export const DOING = 1;
export const READY = 2;

// Objective kinds. Đánh bại, Tìm, Thu thập, and Bắt are supported; a Thu thập item is bought from the NPC shop at the
// objective's tile, and a Bắt mount is caught wild around it. Mua needs a purchase of another kind, so it is left to
// the player.
export const KILL = 1;
export const FIND = 2;
export const COLLECT = 3;
export const CATCH = 8;
const MANUAL_KINDS = new Map([[9, 'Mua']]);

// The reward panel's Mức độ tops out at 10. One Tăng phần thưởng press spends one Thưởng Phạt Lệnh and can raise
// it by more than one level (live: 1, 2, 5, 8, 9, 10).
export const TOP_REWARD = 10;
export const REWARD_ITEM_ID = 1014;

// How a daily's reward level is raised:
// - off: never.
// - prize: only on milestone rounds, until the items offered include the mission's prize or the level is 10.
// - top: every round, up to 10.
export const RAISES = Object.freeze(['off', 'prize', 'top']);

// Whether a run with Chỉ làm lần 10, 20 (`skip`) abandons the round in progress, the one after `round` rounds handed
// in: only a daily's round that isn't a milestone.
export const skipsRound = (mission, round, skip) => skip === true && !!mission.milestones && !mission.milestones.includes(round + 1);

// A Thu thập purchase costs at most this much đồng, tax included; a dearer one is left to the player. Live
// objectives were jewelry at 500 đồng.
export const BUY_LIMIT = 20_000;

// Tự Đánh hunts the objective monster this far around the objective's tile, as far as the client's own mission
// runner searches.
export const HUNT_RANGE = 30;
// With no kill counted for this long, something else is going on: other players taking the spawns, or a monster
// out of reach.
export const HUNT_STALL_MS = 3 * 60_000;

// Bắt waits this long between catches, as Autonhalam does, and stops after this long without a catch counted.
export const CATCH_GAP_MS = 3200;
export const CATCH_STALL_MS = 3 * 60_000;

// Each round gets this long from when its round number first appears. Walking, kills, menu clicks, and reward
// raises inside the round don't extend it. A round over its budget ends the run and leaves the mission as it is.
export const ROUND_LIMIT_MS = 15 * 60_000;

// The running round's budget, { round, max, since }: kept while the loop record's round stays the same, and started
// afresh at `now` when it changes. A read without the mission keeps it.
export const roundClock = (clock, task, now) =>
  (!task || clock?.round === task.round ? clock : { round: task.round, max: task.max, since: now });

// The message that ends a run whose round is over its budget at `now`, or null.
export function roundOverdue(mission, clock, now) {
  if (!clock || now - clock.since < ROUND_LIMIT_MS) return null;
  return `Lần ${clock.round + 1}/${clock.max} ${mission.name} đã quá ${ROUND_LIMIT_MS / 60_000} phút chưa xong. Đã dừng, nhiệm vụ vẫn giữ nguyên.`;
}

const objectiveLine = (objective, count) => {
  const verb = objective.kind === FIND ? 'Tìm' : objective.kind === KILL ? 'Đánh bại' : objective.kind === COLLECT ? 'Thu thập'
    : objective.kind === CATCH ? 'Bắt' : MANUAL_KINDS.get(objective.kind) ?? 'Mục tiêu';
  return objective.kind === FIND ? `${verb} ${objective.name}` : `${verb} ${objective.name} (${count}/${objective.need})`;
};

// The first objective not yet met, with its index, or null.
export function openObjective(task) {
  const index = task.objectives.findIndex((objective, i) => (task.counts[i] ?? 0) < objective.need);
  return index < 0 ? null : { index, objective: task.objectives[index] };
}

// The sum of the objective counts, which only grows while a round is in progress.
export const progressOf = task => task.counts.reduce((sum, count) => sum + Math.max(0, count ?? 0), 0);

// What the panel shows under the controls: the round, the reward level, and the open objective.
export function progressText(mission, task) {
  if (!task) return '';
  const done = task.round >= task.max;
  const round = done ? `Đã xong ${task.max}/${task.max} ${mission.period}` : `Lần ${task.round + 1}/${task.max}`;
  const parts = [round];
  if (!done && task.state !== ACCEPTABLE && task.state !== null) {
    parts.push(`Mức thưởng ${task.bonus}/${TOP_REWARD}`);
    const open = task.state === DOING ? openObjective(task) : null;
    if (open) parts.push(objectiveLine(open.objective, task.counts[open.index] ?? 0));
  }
  return parts.join(' · ');
}

const npcValid = npc => Number.isSafeInteger(npc?.id) && npc.id > 0 && Number.isSafeInteger(npc.sceneId) && npc.sceneId > 0;

// The next step of a run from one read of the game, as { kind, ... }:
// - done or stop, with a message: the run ends. A stop with `skip` is one the character can't do now (the game doesn't
//   offer the mission, or the character's level is outside it), which Hàng ngày passes over like a used-up phó bản.
// - reward: the reward panel for this mission is open; raise its level as `raise` (one of RAISES) says, up to 10 or
//   until `prize` is offered, then close it. A round `skip` abandons is never raised.
// - abandon: with `skip`, a daily round in progress that isn't the 10th or 20th; abandon it in the game's task window.
// - accept, handin, or find: walk to `npc` and pick this mission in its dialog. A hand-in with `submit` hands in
//   that item in the game's Nộp picker, and one with `mount` a mount of that template (horseId) in its mount picker.
// - hunt: Tự Đánh on `objective`, the objective at `index`.
// - buy: buy `count` of the Thu thập `objective` from the shop at its tile.
// - catch: catch the Bắt `objective`'s wild mounts around its tile until it is met.
// - wait: every objective is met and the server hasn't marked the round ready yet.
export function nextStep(mission, facts, { raise = 'off', skip = false } = {}) {
  const task = facts?.mission;
  if (!task || task.taskId !== mission.taskId || task.type !== mission.type) {
    return { kind: 'stop', message: `Không đọc được ${mission.name} trong game.` };
  }
  if (facts.dead) return { kind: 'stop', message: 'Nhân vật đã chết. Hãy hồi sinh rồi bắt đầu lại.' };
  const skipping = skipsRound(mission, task.round, skip);
  if (facts.panel === mission.taskId) {
    const open = !skipping && mission.raises && task.state === DOING && task.bonus < TOP_REWARD;
    if (open && raise === 'top') return { kind: 'reward', raise: true, prize: null };
    if (open && raise === 'prize' && mission.milestones.includes(task.round + 1)) return { kind: 'reward', raise: true, prize: mission.prize };
    return { kind: 'reward', raise: false, prize: null };
  }
  if (facts.panel) return { kind: 'stop', message: 'Bảng nhiệm vụ của game đang mở cho nhiệm vụ khác. Hãy đóng nó trước.' };
  if (task.state === ACCEPTABLE || task.state === null) {
    if (task.round >= task.max) return { kind: 'done', message: `Đã xong ${task.max}/${task.max} ${mission.name} ${mission.period}.` };
    if (task.state === null) return { kind: 'stop', skip: true, message: `Game chưa cho nhận ${mission.name}.` };
    if (facts.level < task.minLevel) return { kind: 'stop', skip: true, message: `${mission.name} cần cấp ${task.minLevel}.` };
    if (task.maxLevel > 0 && facts.level > task.maxLevel) {
      return { kind: 'stop', skip: true, message: `${mission.name} chỉ dành cho cấp ${task.maxLevel} trở xuống.` };
    }
    if (!npcValid(task.acceptNpc)) return { kind: 'stop', message: `Không biết NPC nhận ${mission.name}.` };
    return { kind: 'accept', npc: task.acceptNpc };
  }
  if (task.state === READY) {
    if (!npcValid(task.endNpc)) return { kind: 'stop', message: `Không biết NPC trả ${mission.name}.` };
    if (task.pickMount > 0) return { kind: 'handin', npc: task.endNpc, mount: task.pickMount };
    return task.pickItem > 0 ? { kind: 'handin', npc: task.endNpc, submit: task.pickItem } : { kind: 'handin', npc: task.endNpc };
  }
  if (task.state !== DOING) return { kind: 'stop', message: `${mission.name} đang ở trạng thái lạ (${task.state}).` };
  if (skipping) {
    if (task.canAbandon !== true) return { kind: 'stop', message: `Game không cho hủy ${mission.name}. Hãy tắt Chỉ làm lần 10, 20.` };
    return { kind: 'abandon' };
  }
  const open = openObjective(task);
  if (!open) return { kind: 'wait', message: 'Đã đủ mục tiêu. Đang chờ game cho trả nhiệm vụ…' };
  const { objective, index } = open;
  const manual = MANUAL_KINDS.get(objective.kind);
  if (manual) return { kind: 'stop', message: `Lần này là “${manual} ${objective.name}”. Auto MCT chưa làm loại này, hãy tự làm trong game.` };
  if (![KILL, FIND, COLLECT, CATCH].includes(objective.kind)) {
    return { kind: 'stop', message: `Không rõ mục tiêu “${objective.name}” (loại ${objective.kind}). Hãy tự làm trong game.` };
  }
  // A Bắt mount is found by its name, as the client's own runner finds it, so its ID isn't needed.
  const known = objective.kind === CATCH ? typeof objective.name === 'string' && objective.name.trim() !== ''
    : Number.isSafeInteger(objective.id) && objective.id > 0;
  if (!(Number.isSafeInteger(objective.sceneId) && objective.sceneId > 0 && known)) {
    return { kind: 'stop', message: `Không biết đi đâu cho “${objective.name}”.` };
  }
  if (objective.kind === CATCH) {
    // The client keeps no more mounts than the stable's slots, and Auto MCT never releases one.
    const { stable } = facts;
    if (!(Number.isSafeInteger(stable?.count) && Number.isSafeInteger(stable.max))) {
      return { kind: 'stop', message: 'Không đọc được chuồng thú cưỡi trong game.' };
    }
    if (stable.max > 0 && stable.count >= stable.max) {
      return { kind: 'stop', message: `Chuồng ngựa đã đầy (${stable.count}/${stable.max}). Hãy thả bớt thú cưỡi rồi bắt đầu lại.` };
    }
    return { kind: 'catch', index, objective };
  }
  if (objective.kind === FIND) {
    return { kind: 'find', index, npc: { id: objective.id, name: objective.name, sceneId: objective.sceneId, sceneName: objective.sceneName, x: objective.x, y: objective.y } };
  }
  if (objective.kind === COLLECT) return { kind: 'buy', index, objective, count: objective.need - Math.max(0, task.counts[index] ?? 0) };
  return { kind: 'hunt', index, objective };
}

// The travel page's destination for an NPC, flying free with Võ Lâm Lệnh when the server allows it.
export const npcTrip = (target, npc) => ({
  origin: target.origin, characterId: target.characterId, sceneId: npc.sceneId, sceneName: npc.sceneName,
  npcId: npc.id, npcName: npc.name, vipFlight: true,
});

// The travel page's destination for a hunt or a purchase: the objective's tile.
export const huntTrip = (target, objective) => ({
  origin: target.origin, characterId: target.characterId, sceneId: objective.sceneId, sceneName: objective.sceneName,
  tx: objective.x, ty: objective.y, vipFlight: true,
});

// Tự Đánh settings for a hunt: only the objective monster, around where it lives. `loot` is the Tự Đánh pickup
// filter, or null.
export const huntSettings = (objective, loot = null) => ({
  targetMode: 'monsters', loot, range: HUNT_RANGE, revive: false, oneShot: false, elites: true, jumpToPlayers: false,
  quarry: { cfgId: objective.id, name: objective.name },
});

// The mission page's settings for picking this mission in an NPC's dialog. `caught` lists the instance IDs of the
// mounts this round's Bắt caught, which a mount hand-in prefers.
export const talkSettings = (mission, step, caught = []) => ({
  op: step.kind, taskId: mission.taskId, name: mission.name, npcId: step.npc.id, index: step.index, submit: step.submit ?? 0,
  mount: step.mount ?? 0, caught,
});

// The mission page's settings for catching a Bắt objective's wild mounts on its map.
export const catchSettings = (mission, step) => ({
  op: 'catch', taskId: mission.taskId, index: step.index, name: step.objective.name.trim(), need: step.objective.need,
  sceneId: step.objective.sceneId, gap: CATCH_GAP_MS, stall: CATCH_STALL_MS,
});

// The mission page's settings for buying a Thu thập objective's item at its tile.
export const buySettings = (mission, step) => ({
  op: 'buy', taskId: mission.taskId, index: step.index, itemId: step.objective.id, name: step.objective.name, count: step.count,
  x: step.objective.x, y: step.objective.y, limit: BUY_LIMIT,
});

// The mission page's settings for abandoning the round in progress.
export const abandonSettings = mission => ({ op: 'abandon', taskId: mission.taskId, name: mission.name });

// The mission page's settings for the reward panel.
export const rewardSettings = (mission, step) => ({
  op: 'reward', taskId: mission.taskId, raise: step.raise, top: TOP_REWARD, itemId: REWARD_ITEM_ID, prize: step.prize ?? null,
});
