// Phó bản clearing. On one map: kill every normal monster, then each boss in turn, then walk out. On a
// chain of floors: clear each floor until its gate to the next one opens, go through, and walk out
// after the last. Scene IDs, boss names, gates, and exits come from VLCM-Offline's copy of the client
// data. Liên Trảm's monster and boss counts are user-reported for the live server, and one-shot
// clearing is the user's choice for it. Lưỡng Nghi's rounds, boss, and HUD come from one user-run
// clear watched live.
const TUONG_DUONG = Object.freeze({ sceneId: 20002, sceneName: 'Tương Dương' });

// Doanh Trại floors alternate between two maps: odd floors are scenes 20060–20069 with the next gate at
// (86, 29), even floors 20110–20119 with it at (79, 46). Floor 20's gate at (79, 46) leads to Tương Dương.
const campFloors = Object.freeze(Array.from({ length: 20 }, (_, i) => Object.freeze({
  sceneId: i % 2 ? 20110 + (i - 1) / 2 : 20060 + i / 2, mapName: `Doanh Trại ${i + 1}`,
  gate: Object.freeze(i % 2 ? { tx: 79, ty: 46 } : { tx: 86, ty: 29 }),
})));

// Thiên Quan reuses the same map for all 13 stages. The advance gate becomes a town exit on stage 13.
const thienQuanGate = Object.freeze({ tx: 16, ty: 15 });
const thienQuanFloors = Object.freeze(Array.from({ length: 13 }, (_, i) => Object.freeze({
  sceneId: 20038 + i, mapName: `Thiên Quan ${i + 1}`, gate: thienQuanGate,
})));

export const DUNGEONS = Object.freeze([
  Object.freeze({
    id: 'lien-tram', name: 'Liên Trảm', mapName: 'Khu Liên Trảm', sceneId: 20032, level: 15,
    normals: 1200, bosses: 8, bossNames: Object.freeze(['Quan Liên Trảm']),
    exit: TUONG_DUONG, gate: Object.freeze({ tx: 133, ty: 17 }),
  }),
  Object.freeze({ id: 'thien-quan', name: 'Thiên Quan', level: 20, floors: thienQuanFloors, paidGates: true, exit: TUONG_DUONG }),
  Object.freeze({ id: 'doanh-trai', name: 'Doanh Trại', level: 25, floors: campFloors, exit: TUONG_DUONG }),
  Object.freeze({
    id: 'phu-tu', name: 'Phu Tử Trận', mapName: 'Phu Tử Trận', sceneId: 20175, level: 30,
    ordered: true, exit: TUONG_DUONG,
  }),
  // A party dungeon in 5 rounds of Thủ Vệ Lưỡng Nghi, each starting once the last is cleared, with
  // Chủ Lưỡng Nghi standing near the middle the whole time. The HUD shows `Lượt: n/5` and no kill
  // count, and turns to `BOSS: 5/5` once the last round is cleared. Only then is the boss fought: the
  // user reports it is far too strong before. The monsters' gender rule is ignored, as the user chose.
  Object.freeze({
    id: 'luong-nghi', name: 'Lưỡng Nghi', mapName: 'Lưỡng Nghi Trận', sceneId: 20176, level: 35,
    rounds: 5, bosses: 1, bossNames: Object.freeze(['Chủ Lưỡng Nghi']), bossesLast: true,
    exit: TUONG_DUONG, gate: Object.freeze({ tx: 45, ty: 111 }),
  }),
  // 16 floors walked without fighting. Each floor's two gates can lead up, back, or to the secret room, so the
  // run learns which one goes up. Reaching floor 16 finishes it, and its gate to Tương Dương leads out.
  Object.freeze({ id: 'me-cung', name: 'Mê Cung', level: 40, maze: true, mazeFloors: 16, exit: TUONG_DUONG }),
  Object.freeze({
    id: 'van-thu', name: 'Vạn Thú', mapName: 'Vạn thú tập kích', sceneId: 20195, level: 50,
    rally: Object.freeze({ tx: 54, ty: 54 }), exit: TUONG_DUONG, gate: Object.freeze({ tx: 42, ty: 30 }),
  }),
]);

export const dungeonById = id => DUNGEONS.find(dungeon => dungeon.id === id) ?? null;

// Bosses come one at a time. If none shows up for this long, something else is going on.
export const BOSS_WAIT_MS = 120_000;

// The server says a phó bản is finished with "Phần thưởng phó bản đã gửi vào thư", as the user saw
// after clearing Thiên Quan 13, whose HUD has no kill count. On a one-map dungeon or a chain's last
// floor it ends clearing, so the run picks up and walks out instead of searching an empty map. Drops
// from the last kill can land a moment after it, so a session keeps going this long to see them.
export const REWARD_SETTLE_MS = 2000;
const rewarded = progress => Number.isFinite(progress?.rewardedMs);

// While a phase is running, one that is over still hits a boss left at 0 HP until it goes, and then
// picks up the wanted drops in sight, so the last boss's loot isn't left behind. The page lets a
// boss at 0 HP go after a while, and tries each drop only once, so this ends.
const settling = progress => progress?.looting === true || progress?.bossDown === true
  || (rewarded(progress) && progress.rewardedMs < REWARD_SETTLE_MS);

export const emptyTotals = () => ({ normals: 0, elites: 0, hud: null, rewarded: false });

// Tự Đánh settings for one phase. Clearing skips bosses, except one that attacks first, or stops at
// that attack where bosses come last. A dungeon whose normal monsters fall to about one skill clears
// them one shot each, moving on at once. The boss phase also takes any monster clearing left behind,
// and bosses always get every shot. `loot` is the Tự Đánh pickup filter, or null to pick nothing up.
// `revive` presses the phó bản's Hồi sinh once per death, spending a Hoa Hồng.
export function phaseSettings(dungeon, phase, loot = null, oneShot = true, bossSpacing = false, revive = false) {
  const clearing = phase === 'clear';
  return {
    targetMode: 'monsters', loot, revive, oneShot: clearing && oneShot, bossSpacing, jumpToPlayers: false,
    map: {
      sceneId: dungeon.sceneId, name: dungeon.mapName, bossNames: [...dungeon.bossNames],
      normals: true, elites: !clearing, idle: clearing ? 'sweep' : 'rally',
      ...(clearing && dungeon.bossesLast && { bossesLast: true }),
    },
  };
}

export const ORDER_HINT_WAIT_MS = 60_000;
export const ORDER_EQUIPMENT_MESSAGE = 'Hãy cất thú chiến, tắt ám khí và cung trước khi vào Phu Tử Trận.';
const noOrder = 'Không đọc được gợi ý lượt mới trong 60 giây. Đã dừng trong Phu Tử Trận.';

export function parseOrderHint(hint) {
  if (typeof hint !== 'string') return [];
  const text = hint.normalize('NFC').toLowerCase()
    .replace(/<[^>]*>|&(?:#\w+|\w+);/g, ' ')
    .replace(/\([^()]*\)|\[[^\[\]]*\]|\{[^{}]*\}|【[^【】]*】/g, ' ')
    .replace(/gợi\s*ý\s*lượt\s*này/g, ' ').trim();
  return /^(?:null|undefined)$/.test(text) ? [] : text.match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu) ?? [];
}

// A completed order is not a cleared dungeon. Keep the notice watcher running while the next hint
// is missing or still shows the completed order, including when waiting for the final reward.
export function orderedWaveStep(hint, previous, waitedMs, status = null) {
  if (rewarded(status?.progress)) return { kind: settling(status.progress) && status.active ? 'wait' : 'exit' };
  if (status && !status.active) return { kind: 'stop', message: status.message };
  const order = parseOrderHint(hint);
  if (status && !status.orderDone) {
    return !order.length && waitedMs >= ORDER_HINT_WAIT_MS ? { kind: 'stop', message: noOrder } : { kind: 'fight' };
  }
  if (order.length && order.join(' ') !== previous?.join(' ')) return { kind: 'start', order };
  return waitedMs >= ORDER_HINT_WAIT_MS ? { kind: 'stop', message: noOrder } : { kind: 'wait' };
}

export function orderedSettings(dungeon, order, loot, bossSpacing, revive) {
  const settings = phaseSettings({ ...dungeon, bossNames: ['Khôi Khôi'] }, 'clear', loot, false, bossSpacing, revive);
  return { ...settings, singleTarget: true, map: { ...settings.map, elites: true, order } };
}

// Kills so far: earlier sessions plus the running one, the latest dungeon HUD reading, and whether
// any session got the reward notice.
export const addKills = (totals, progress) => ({
  normals: totals.normals + (progress?.normals ?? 0),
  elites: totals.elites + (progress?.elites ?? 0),
  hud: progress?.hud ?? totals.hud,
  rewarded: totals.rewarded === true || rewarded(progress),
});

// A HUD with the server's kill count, Đã hạ. Lưỡng Nghi's shows only its rounds.
const counts = hud => Number.isSafeInteger(hud?.total);

// The routine counts a kill only when it sees a monster alive, then dead, and misses one that dies
// and vanishes between two looks. The HUD's Đã hạ is the server's count of every kill, bosses
// included, so it wins when shown. Its BOSS wave means every boss before it is dead. The reward
// notice means every monster is dead.
export function kills(dungeon, totals) {
  const { hud } = totals;
  if (totals.rewarded) return { normals: dungeon.rounds ? totals.normals : dungeon.normals, elites: dungeon.bosses, cleared: true };
  if (!counts(hud)) return { normals: totals.normals, elites: totals.elites, cleared: false };
  if (hud.killed >= hud.total) return { normals: dungeon.normals, elites: dungeon.bosses, cleared: true };
  const wave = hud.stage === 'BOSS' ? hud.round ?? 1 : 1;
  const elites = Math.min(dungeon.bosses, Math.max(totals.elites, wave - 1));
  return { normals: Math.min(dungeon.normals, Math.max(0, hud.killed - elites)), elites, cleared: false };
}

// A dungeon in rounds has cleared them all once its HUD turns from Lượt to BOSS.
const roundsCleared = (dungeon, hud) => hud?.stage === 'BOSS' && hud.round === dungeon.rounds && hud.rounds === dungeon.rounds;

// 'done' when the phase is over, a reason to stop, or null to keep going.
// Clearing is over at the expected count, or after a whole sweep of the map finds nothing left,
// so a miscounted kill or a wrong total can't keep it searching forever. With the HUD, the boss
// phase goes on until it shows every monster dead, so a straggler from clearing is fought too.
// A dungeon in rounds clears them until its HUD turns to BOSS. Its rounds keep coming as long as
// monsters die, so an empty sweep doesn't end clearing there, and a long wait with nothing in sight stops.
export function phaseOutcome(dungeon, phase, totals, progress) {
  const { normals, elites, cleared } = kills(dungeon, totals);
  const minutes = BOSS_WAIT_MS / 60000;
  if (cleared) return 'done';
  if (phase === 'clear' && dungeon.rounds) {
    if (roundsCleared(dungeon, totals.hud)) return 'done';
    if (!(progress?.idleMs >= BOSS_WAIT_MS)) return null;
    const { hud } = totals;
    const at = hud?.stage ? `, và bảng phó bản đang hiện ${hud.stage} ${hud.round}/${hud.rounds}` : ', và bảng phó bản không hiện lượt';
    return `Không thấy quái trong ${minutes} phút${at}. Đã dừng trong phó bản.`;
  }
  if (phase === 'clear') return normals >= dungeon.normals || progress?.emptySweeps > 0 ? 'done' : null;
  if (!counts(totals.hud) && elites >= dungeon.bosses) return 'done';
  if (progress?.idleMs >= BOSS_WAIT_MS) {
    return elites < dungeon.bosses
      ? `Không có boss xuất hiện trong ${minutes} phút sau ${elites}/${dungeon.bosses}. Đã dừng trong phó bản.`
      : `Không thấy quái trong ${minutes} phút, nhưng bảng phó bản mới hiện Đã hạ ${totals.hud.killed}/${totals.hud.total}. Đã dừng trong phó bản.`;
  }
  return null;
}

export function runningOutcome(dungeon, phase, totals, progress) {
  const outcome = phaseOutcome(dungeon, phase, totals, progress);
  return outcome === 'done' && settling(progress) ? null : outcome;
}

export function progressText(dungeon, totals) {
  const { normals, elites } = kills(dungeon, totals);
  const boss = `Boss ${Math.min(elites, dungeon.bosses)}/${dungeon.bosses}`;
  if (!dungeon.rounds) return `Quái ${Math.min(normals, dungeon.normals)}/${dungeon.normals} · ${boss}`;
  const { hud } = totals;
  const round = totals.rewarded || roundsCleared(dungeon, hud) ? `Lượt ${dungeon.rounds}/${dungeon.rounds} xong`
    : hud?.stage === 'Lượt' ? `Lượt ${hud.round}/${hud.rounds}` : `Lượt ?/${dungeon.rounds}`;
  return `${round} · Quái ${normals} · ${boss}`;
}

// The way out: a walk to the exit's map through the dungeon's own gate.
export const exitSpot = (target, dungeon) => ({
  origin: target.origin, characterId: target.characterId, anywhere: true,
  sceneId: dungeon.exit.sceneId, sceneName: dungeon.exit.sceneName,
});

// At the gate, the server asks whether to leave, and the walk stops there. The leave page confirms that
// one prompt once. `map` is a one-map dungeon or the last floor of a chain. A dungeon in rounds has no
// kill count on its HUD, so the page checks its rounds and that its boss is dead instead. A chain's
// last floor without a kill count counts as cleared with no monster alive in sight (`emptyMap`).
export const leaveSettings = (map, exit = map.exit, emptyMap = false) => ({
  sceneId: map.sceneId, mapName: map.mapName, gate: { ...map.gate },
  exitSceneId: exit.sceneId, exitName: exit.sceneName,
  ...(map.rounds && { rounds: map.rounds, bossNames: [...map.bossNames] }),
  ...(emptyMap && { emptyMap }),
});

// Vạn Thú is a defence: monsters come from the west, east, and south toward a gate in the north, and
// (54, 54) stands in front of it. Chasing one across the map lets the others through, so one session
// holds that tile, fights every monster within this many tiles of it, and walks back onto it between
// fights. Its monster names and counts are unknown, so it fights them all.
export const VAN_THU_EMPTY_MS = 240_000;
export const VAN_THU_GUARD_RANGE = 10;

export function vanThuSettings(dungeon, loot, oneShot, bossSpacing, revive) {
  const settings = phaseSettings({ ...dungeon, bossNames: [] }, 'clear', loot, oneShot, bossSpacing, revive);
  return { ...settings, range: VAN_THU_GUARD_RANGE,
    map: { ...settings.map, elites: true, watchEmpty: true, idle: 'guard', spot: { ...dungeon.rally } } };
}

export function vanThuClear(progress) {
  if (rewarded(progress) || hudCleared(progress?.hud)) return 'reported';
  return progress?.emptyMs >= VAN_THU_EMPTY_MS ? 'searched' : null;
}

export const vanThuRunningClear = progress => settling(progress) ? null : vanThuClear(progress);

export const vanThuProgress = progress => counts(progress?.hud) ? `Đã hạ ${progress.hud.killed}/${progress.hud.total}`
  : `Quái ${(progress?.normals ?? 0) + (progress?.elites ?? 0)}`;

// Floor chains.

// The floor the character stands on, or -1.
export const floorIndex = (dungeon, sceneId) => dungeon.floors.findIndex(floor => floor.sceneId === sceneId);

// If nothing is in sight for this long and the floor still isn't cleared, something else is going on.
export const FLOOR_WAIT_MS = 120_000;

// The player's pickup filter with money always in it.
const withMoney = loot => loot ? { ...loot, categories: [...new Set(['money', ...loot.categories])] }
  : { categories: ['money'], minLevel: 0, minQuality: 0, ownSect: false };

// One Tự Đánh session per floor, fighting every monster on it. A floor with a next gate reports
// whether the server has opened it.
export function floorSettings(dungeon, index, loot = null, oneShot = true, bossSpacing = false, revive = false) {
  const floor = dungeon.floors[index];
  const last = index === dungeon.floors.length - 1;
  return {
    targetMode: 'monsters', loot, revive, oneShot, bossSpacing, jumpToPlayers: false,
    // Doanh Trại 5 and 15 hold money monsters. One-shot farming would move on before their drops are picked up.
    ...(dungeon.id === 'doanh-trai' && (index === 4 || index === 14)
      && { moneyFirst: true, oneShot: false, loot: withMoney(loot) }),
    map: {
      sceneId: floor.sceneId, name: floor.mapName, bossNames: [], normals: true, elites: true, idle: 'sweep',
      ...(!last && { gate: { ...floor.gate } }),
    },
  };
}

export const hudCleared = hud => counts(hud) && hud.total > 0 && hud.killed >= hud.total;

// 'done' when the floor is cleared, a reason to stop, or null to keep going. A floor is cleared once
// the server opens its gate to the next one. On the last floor, an already-open exit is not proof.
// Use the reward notice, the kill count or, without either, an empty map: a clean sweep, or the
// floor wait with no monster in sight, as the user chose, since a run started after the reward
// notice never sees it. The runner applies each dungeon's exit rules, and the leave page checks the
// HUD, the reward, or that no monster is alive in sight independently before clicking any confirmation.
export function floorOutcome(dungeon, index, progress) {
  const last = index === dungeon.floors.length - 1;
  const hud = progress?.hud ?? null;
  const empty = progress?.emptySweeps > 0 || progress?.idleMs >= FLOOR_WAIT_MS;
  if (last ? rewarded(progress) || hudCleared(hud) || (!counts(hud) && empty) : progress?.gateOpen === true) return 'done';
  if (!(progress?.idleMs >= FLOOR_WAIT_MS)) return null;
  const minutes = FLOOR_WAIT_MS / 60000;
  const floor = dungeon.floors[index];
  if (last) return `Không thấy quái trong ${minutes} phút, nhưng bảng phó bản mới hiện Đã hạ ${hud.killed}/${hud.total}. Đã dừng trong ${floor.mapName}.`;
  const next = dungeon.floors[index + 1].mapName;
  return progress?.gateOpen === false
    ? `Không thấy quái trong ${minutes} phút, và cổng sang ${next} vẫn đóng. Đã dừng trong ${floor.mapName}.`
    : `Không thấy quái trong ${minutes} phút, và game chưa cho biết cổng sang ${next} đã mở chưa. Đã dừng trong ${floor.mapName}.`;
}

// While the session runs, a cleared floor still picks up the wanted drops in sight before moving on.
export function floorRunningOutcome(dungeon, index, progress) {
  const outcome = floorOutcome(dungeon, index, progress);
  return outcome === 'done' && settling(progress) ? null : outcome;
}

// Kills come from the HUD's Đã hạ when shown, otherwise from what this floor's session saw die.
export function floorProgressText(dungeon, index, progress) {
  const hud = progress?.hud;
  const kills = counts(hud) ? `Đã hạ ${hud.killed}/${hud.total}` : `Quái ${(progress?.normals ?? 0) + (progress?.elites ?? 0)}`;
  const done = rewarded(progress) && index === dungeon.floors.length - 1 ? ' · Đã nhận phần thưởng phó bản' : '';
  return `Tầng ${index + 1}/${dungeon.floors.length} · ${kills}${done}`;
}

// The walk onto a floor's gate, a tile on the floor itself.
export const gateSpot = (target, floor) => ({
  origin: target.origin, characterId: target.characterId,
  sceneId: floor.sceneId, sceneName: floor.mapName, tx: floor.gate.tx, ty: floor.gate.ty,
});

// Standing at an open gate, the client goes through on its own. The cross page waits for the next floor.
export const crossSettings = (floor, next, paidGate = false) => ({
  sceneId: floor.sceneId, mapName: floor.mapName, gate: { ...floor.gate },
  nextSceneId: next.sceneId, nextName: next.mapName,
  ...(paidGate && { paidGate }),
});

// Mê Cung. Walked gate by gate without fighting, learning which of each floor's two gates goes up, as Autonhalam
// does. The floor comes from the map name, "Mê Cung 3"; "Mê Cung Thần Bí" is the secret room. Every floor but 16
// has two gates besides the open one to Tương Dương, and both name the next floor whichever way they really lead.

// Once a map has loaded, the run waits this long for it to settle before reading its gates.
export const MAZE_SETTLE_MS = 500;

const squash = text => String(text ?? '').normalize('NFC').replace(/\s+/g, ' ').trim();
const mazeFloorOf = name => {
  const found = /^Mê Cung (\d{1,2})$/.exec(squash(name));
  const floor = found ? Number(found[1]) : 0;
  return floor >= 1 && floor <= 16 ? floor : 0;
};

// Where the character stands in Mê Cung: `{ floor }`, `{ secret: true }`, or null outside it.
export function mazeRoom(sceneName) {
  const floor = mazeFloorOf(sceneName);
  if (floor) return { floor };
  return /^Mê Cung Thần Bí( \d+)?$/.test(squash(sceneName)) ? { secret: true } : null;
}

// What the run remembers while it climbs: the gate (1 or 2) known to go up from a floor, the gates that led back,
// the gate to try first on a floor with neither, and the gate just taken, judged once a normal floor loads.
export const mazeMemory = () => ({ prefer: 1, known: {}, bad: {}, pending: null });

// A gate taken from `pending.floor` goes up if it led to a higher floor. One that led to the same or a lower floor
// is bad there, and the other is preferred from then on.
export function learnMazeGate(memory, floor) {
  const { pending } = memory;
  if (!pending) return memory;
  const known = { ...memory.known };
  const bad = { ...memory.bad };
  if (floor > pending.floor) {
    known[pending.floor] = pending.gate;
    delete bad[pending.floor];
    return { prefer: pending.gate, known, bad, pending: null };
  }
  if (known[pending.floor] === pending.gate) delete known[pending.floor];
  bad[pending.floor] = [...new Set([...(bad[pending.floor] ?? []), pending.gate])];
  return { prefer: 3 - pending.gate, known, bad, pending: null };
}

// The gate to take from a floor: the one known to go up, else the preferred one, else the other, never a bad one.
export function mazeChoice(memory, floor, available = [1, 2]) {
  const bad = memory.bad[floor] ?? [];
  return [memory.known[floor], memory.prefer, 3 - memory.prefer].find(gate => available.includes(gate) && !bad.includes(gate)) ?? null;
}

// Open gates from the map check, each `{ tx, ty, target, targetName, open }`.
const openGates = gates => (Array.isArray(gates) ? gates : []).filter(gate => gate?.open === true);
const toTown = gate => gate.target === TUONG_DUONG.sceneId;

// The next step from where the character stands, given the map check's `gates`: `{ gate, number }` for a floor's
// gate 1 or 2, `{ gate, exit: true }` for floor 16's way out, `{ gate, secret: true }` for the secret room's way
// back, or `{ stop }` with the reason. The game labels no gate by number, so gate 1 is the left one, by x then y.
export function mazeStep(memory, room, gates, tried = []) {
  const open = openGates(gates);
  if (room.secret) {
    const back = open.filter(gate => !toTown(gate) && mazeFloorOf(gate.targetName));
    return back.length === 1 ? { gate: back[0], secret: true }
      : { stop: 'Không thấy đúng một cổng từ Mê Cung Thần Bí về Mê Cung. Đã dừng.' };
  }
  const here = `Mê Cung ${room.floor}`;
  if (room.floor === 16) {
    const out = open.filter(toTown);
    return out.length === 1 ? { gate: out[0], exit: true } : { stop: `Không thấy cổng ra ${TUONG_DUONG.sceneName} ở ${here}. Đã dừng.` };
  }
  // Number both gates before filtering closed ones, so the right gate never becomes gate 1.
  const pair = (gates ?? []).filter(gate => !toTown(gate)).sort((a, b) => a.tx - b.tx || a.ty - b.ty);
  if (pair.length !== 2) return { stop: `${here} cần đúng 2 cổng ngoài cổng về thành, nhưng đọc được ${pair.length}. Đã dừng.` };
  if (!mazeChoice(memory, room.floor)) return { stop: `Cả hai cổng của ${here} đều dẫn lùi. Đã dừng.` };
  const available = [1, 2].filter(number => pair[number - 1].open === true && !tried.includes(number));
  const number = mazeChoice(memory, room.floor, available);
  if (!number) return { stop: `${here} không còn cổng khác để thử. Đã dừng.` };
  return { gate: pair[number - 1], number };
}

export const mazeProgressText = (dungeon, room) =>
  (room.secret ? 'Mê Cung Thần Bí' : `Tầng ${room.floor}/${dungeon.mazeFloors}`);

// The walk onto a gate of the map the character is on.
export const mazeGateSpot = (target, facts, gate) => ({
  origin: target.origin, characterId: target.characterId,
  sceneId: facts.sceneId, sceneName: facts.sceneName, tx: gate.tx, ty: gate.ty,
});

// Standing on a Mê Cung gate, the client goes through on its own. The cross page waits for any map to load after
// the one the map check saw (`fromSeq`), since the gate's real destination isn't known.
export const mazeCrossSettings = (facts, gate) => ({
  sceneId: facts.sceneId, mapName: facts.sceneName, gate: { tx: gate.tx, ty: gate.ty }, maze: true, fromSeq: facts.loadSeq,
});

// Floor 16's reward NPC approach tile from the Flash reference. H5 verifies the NPC before interacting.
export const MAZE_REWARD_SPOT = Object.freeze({ tx: 84, ty: 64 });

// After claiming the reward, confirm floor 16's leave prompt without a combat clear check (`reached`).
export const mazeLeaveSettings = (dungeon, facts, gate) => ({
  sceneId: facts.sceneId, mapName: facts.sceneName, gate: { tx: gate.tx, ty: gate.ty },
  exitSceneId: dungeon.exit.sceneId, exitName: dungeon.exit.sceneName, reached: true,
});
