import { COMBAT_LEASE_MS } from '../game/combat-page.mjs';
import {
  addKills, crossSettings, emptyTotals, exitSpot, floorIndex, floorOutcome, floorProgressText, floorRunningOutcome, floorSettings,
  gateSpot, kills, learnMazeGate, leaveSettings, MAZE_REWARD_SPOT, MAZE_SETTLE_MS, mazeCrossSettings, mazeGateSpot, mazeLeaveSettings, mazeMemory,
  mazeProgressText, mazeRoom, mazeStep, ORDER_EQUIPMENT_MESSAGE, orderedSettings, orderedWaveStep, parseOrderHint,
  phaseOutcome, phaseSettings, progressText, runningOutcome, vanThuClear, vanThuProgress, vanThuRunningClear, vanThuSettings,
} from '../routines/dungeon.mjs';
import { townDungeonEntry } from '../routines/dungeon-entry.mjs';
import { afterPass, attemptCount, lastCount, queueSummary } from '../routines/dungeon-queue.mjs';
import { WALK_RESTARTS, WALK_RESTART_MS, walkingAgain } from '../routines/travel.mjs';

// The previous phase's last walk or cast can still be finishing when the next one starts.
const START_TRIES = 20;
const START_RETRY_MS = 300;
const WALK_LEASE_MS = 2000;
const FLOOR_LOAD_TRIES = 61;
const FLOOR_LOAD_POLL_MS = 500;
// The page sends the game's Stop again every few seconds while its Tự Đánh stays on.
const NATIVE_STOP_TRIES = 30;
const NATIVE_STOP_POLL_MS = 500;
// A money floor starts the game's Tự Đánh again whenever it goes off or its settings change, for example after a
// death, a click, or Z. A session that ran this long counts as working, so only quick failures in a row add up.
const NATIVE_RESTARTS = 3;
const NATIVE_STEADY_MS = 60_000;
const NATIVE_RESTART_PAUSE_MS = 3000;
// A finished walk can still leave the character off a floor's gate. It is walked to the gate at most this many times.
const GATE_WALKS = 3;
const UNVERIFIED_STOP = 'Chưa xác nhận Tự Đánh của game đã dừng. Hãy kiểm tra trong game.';

// Runs a queue of phó bản in turn (see runList), each entered from Tương Dương or cleared from inside. On one map: every
// normal monster, then the bosses, then the walk out through the dungeon's gate. Each phase is its own Tự Đánh
// session, and its kills add up. On a chain of floors: from the floor the character is on, each floor until its next
// gate opens, then through that gate, and out through the last floor's gate. At Thiên Quan's paid gates the crossing
// page confirms the 1 Hoa Hồng prompt once. Mê Cung is walked without fighting: from each floor through the gate
// learned to go up, then claim the reward and leave through floor 16's gate.
// `loot` is the Tự Đánh pickup filter for every phase, or null.
// `fighter` runs the leased combat page, `walker` the leased travel page, `leaver` the page that
// confirms the leave prompt at the gate, `prober` the map check and ordered preflight, and `crosser` the page that
// waits at an open gate for the next floor.
export function createDungeonRun({ fighter, walker, leaver, prober, crosser, entrant, mazeReward, onState }) {
  let session = null;
  // `queue` is the queue being run, each entry's phó bản ID, Một chiêu một quái, and Hết lượt choice, `index` the entry
  // running, `pass` its pass (more than 1 only with Hết lượt), `count` the attempts Truyền Tống's list showed before
  // this pass entered ({ used, max }, or null until read), and `results` how each entry before it ended: `done`,
  // `skipped`, or `stopped`, with its message and how many passes finished.
  let state = { phase: 'off', message: '', progress: '', queue: [], index: 0, pass: 1, count: null, results: [] };
  const update = patch => { state = { ...state, ...patch }; onState(state); };
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  function finish(s, message) {
    if (session !== s) return;
    session = null;
    update({ phase: 'off', message });
  }
  // How one pass of a queue entry ended. Only `stopped` ends the queue. A skip keeps the entry's own reason apart.
  const done = message => ({ outcome: 'done', message });
  const skip = (message, reason) => ({ outcome: 'skipped', message, reason });
  const quit = message => ({ outcome: 'stopped', message });

  async function begin(adapter, s, settings) {
    const crossing = adapter === crosser;
    for (let tries = 1; ; tries++) {
      if (s.stopping) return { active: false, message: 'Đã dừng.' };
      const result = await adapter.command(s.target, s.id, 'start', settings);
      if (result.active) s.page = adapter;
      if (!result.retry || result.active || s.stopping) return result;
      if (tries >= (crossing ? FLOOR_LOAD_TRIES : START_TRIES)) {
        return crossing ? { ...result, message: 'Bản đồ sau vẫn chưa tải xong sau 30 giây.' } : result;
      }
      if (crossing) update({ message: result.message });
      await pause(crossing ? FLOOR_LOAD_POLL_MS : START_RETRY_MS);
    }
  }

  async function readFloor(s) {
    for (let tries = 1; !s.stopping; tries++) {
      const result = await prober.command(s.target, '', 'read');
      if (!result.retry || s.stopping) return result;
      if (tries >= FLOOR_LOAD_TRIES) return { message: 'Bản đồ vẫn chưa tải xong sau 30 giây.' };
      update({ message: result.message });
      await pause(FLOOR_LOAD_POLL_MS);
    }
    return { message: 'Đã dừng.' };
  }

  // Waits for the game's own Tự Đánh to confirm it stopped. Unconfirmed, the message keeps why the floor ended.
  async function waitForNativeStop(adapter, s, result, why = result.message) {
    if (!result.nativeStopPending) return result;
    update({ message: 'Đang chờ Tự Đánh của game dừng…' });
    for (let tries = 0; tries < NATIVE_STOP_TRIES && result.nativeStopPending; tries++) {
      await pause(NATIVE_STOP_POLL_MS);
      result = await adapter.command(s.target, s.id, 'status');
    }
    return result.nativeStopPending ? { ...result, message: why ? `${why} ${UNVERIFIED_STOP}` : UNVERIFIED_STOP } : result;
  }

  async function halt(adapter, s, last) {
    try {
      return await waitForNativeStop(adapter, s, await adapter.command(s.target, s.id, 'stop'), '');
    } catch {
      update({ message: 'Không liên lạc được với game. Đang chờ nó dừng…' });
      await pause(adapter === fighter ? COMBAT_LEASE_MS : WALK_LEASE_MS);
      return { ...last, active: false, stopUnverified: true };
    } finally {
      s.page = null;
    }
  }

  // Renews a running page until it ends, `check` gives a reason to end it, or Stop is pressed.
  async function follow(adapter, s, result, check) {
    for (;;) {
      if (!result.active) {
        s.page = null;
        return { result, reason: null };
      }
      const reason = check(result);
      if (reason) return { result: await halt(adapter, s, result), reason };
      await pause(500);
      if (s.stopping) return { result: await halt(adapter, s, result), reason: null, stopped: true };
      result = await adapter.command(s.target, s.id, 'status');
    }
  }

  // One pass. `previous` is the count an earlier pass of the same entry read, which the entry must see go up.
  async function run(s, dungeon, loot, previous) {
    s.count = null;
    const { target, message } = await fighter.prepare();
    if (s.stopping) return quit('Đã hủy.');
    if (!target) return quit(message);
    s.target = target;
    let here;
    if (dungeon.floors || dungeon.maze || dungeon.ordered || dungeon.id === 'van-thu' || (entrant && townDungeonEntry(dungeon.id, 20002))) {
      here = await readFloor(s);
      if (s.stopping) return quit('Đã dừng.');
      const entry = entrant && townDungeonEntry(dungeon.id, here.facts?.sceneId);
      if (entry) {
        const result = await joinFromTown(s, previous ? { ...entry, lastCount: previous } : entry);
        if (!result.facts) return result.skipped ? skip(`Bỏ qua ${dungeon.name}. ${result.message}`, result.message) : quit(result.message);
        here = result;
      }
      if (!here.facts) return quit(here.message);
      if (!dungeon.floors && !dungeon.maze && here.facts.sceneId !== dungeon.sceneId) return quit(`Hãy vào ${dungeon.name} trước.`);
    }
    if (dungeon.maze) return runMaze(s, dungeon);
    if (dungeon.ordered) return runOrdered(s, dungeon, loot);
    if (dungeon.id === 'van-thu') return runVanThu(s, dungeon, loot);
    return dungeon.floors ? runFloors(s, dungeon, loot, here.facts.sceneId) : runMap(s, dungeon, loot);
  }

  async function prepareOrdered(s) {
    const command = name => prober.command(s.target, s.id, name);
    const verify = async (result, waitingFor) => {
      for (let i = 0; i < 10 && result.weapons === waitingFor && !s.stopping; i++) {
        await pause(500);
        if (!s.stopping) result = await command('ordered-check');
      }
      return result;
    };
    let result = await verify(await command('ordered-weapons'), 'unknown');
    if (s.stopping) return 'Đã dừng.';
    if (result.weapons === 'on') result = await verify(await command('ordered-disable'), 'on');
    if (s.stopping) return 'Đã dừng.';
    return result.weapons === 'off' ? null : (!result.weapons && result.message) || ORDER_EQUIPMENT_MESSAGE;
  }

  async function runOrdered(s, dungeon, loot) {
    update({ phase: 'clear', message: 'Đang kiểm tra thú chiến, ám khí và cung…' });
    const blocked = await prepareOrdered(s);
    if (blocked) return quit(blocked);
    if (s.stopping) return quit('Đã dừng.');
    const waitingText = 'Đang chờ gợi ý lượt mới…';
    update({ message: waitingText });
    let step;
    const firstWait = Date.now();
    for (;;) {
      const { facts, message } = await readFloor(s);
      if (s.stopping) return quit('Đã dừng.');
      if (!facts) return quit(message);
      if (facts.sceneId !== dungeon.sceneId) return quit(`Hãy vào ${dungeon.name} trước.`);
      step = orderedWaveStep(facts.hint, null, Date.now() - firstWait);
      if (step.kind === 'start') break;
      if (step.kind === 'stop') return quit(step.message);
      await pause(500);
    }

    for (;;) {
      if (s.stopping) return quit('Đã dừng.');
      const { order } = step;
      const showTarget = index => `Đang đánh: ${order[index]} (${index + 1}/${order.length})`;
      update({ message: 'Đang đánh theo gợi ý…', progress: showTarget(0) });
      const started = await begin(fighter, s, orderedSettings(dungeon, order, loot, s.bossSpacing, s.revive));
      if (!started.active) return quit(s.stopping ? 'Đã dừng.' : started.message);
      let waitingSince = null;
      const decide = status => {
        const now = Date.now();
        if (status.orderDone || !parseOrderHint(status.hint).length) waitingSince ??= now;
        else waitingSince = null;
        return orderedWaveStep(status.hint, order, now - (waitingSince ?? now), status);
      };
      const { result, reason, stopped } = await follow(fighter, s, started, status => {
        const next = decide(status);
        const index = status.orderIndex ?? 0;
        update({ message: status.orderDone && !Number.isFinite(status.progress?.rewardedMs) ? waitingText : status.message,
          progress: index < order.length ? showTarget(index) : `${order.length}/${order.length}` });
        return ['start', 'exit', 'stop'].includes(next.kind) ? next : null;
      });
      if (s.stopping || stopped) return quit('Đã dừng. Chiêu đã xếp hàng có thể vẫn ra.');
      // A reward may arrive between the last status and Stop. It wins over the next hint.
      step = Number.isFinite(result.progress?.rewardedMs) ? { kind: 'exit' } : reason ?? decide(result);
      if (step.kind === 'exit') break;
      if (step.kind !== 'start') return quit(step.message ?? result.message);
    }

    const { facts, message } = await readFloor(s);
    if (s.stopping) return quit('Đã dừng.');
    if (!facts) return quit(message);
    if (facts.sceneId === dungeon.exit.sceneId) return done(`Đã xong ${dungeon.name}. Đã tới ${dungeon.exit.sceneName}.`);
    if (facts.sceneId !== dungeon.sceneId || !facts.exitGate) return quit('Không tìm thấy cổng ra Tương Dương của Phu Tử Trận. Đã dừng.');
    const map = { ...dungeon, gate: facts.exitGate };
    update({ phase: 'exit', message: `Đang đi ra ${dungeon.exit.sceneName}…` });
    const walk = await trip(walker, s, gateSpot(s.target, map));
    if (s.stopping || walk.stopped) return quit('Đã dừng. Nhân vật đứng lại ở ô hiện tại.');
    update({ message: 'Đang xác nhận rời bản đồ ở cổng…' });
    const leave = await trip(leaver, s, leaveSettings(map));
    if (leave.stopped) return quit('Đã dừng. Lần rời đã xác nhận có thể vẫn diễn ra.');
    return leave.result.arrived ? done(`Đã xong ${dungeon.name}. ${leave.result.message}`) : quit(leave.result.message);
  }

  async function runMap(s, dungeon, loot) {
    const { target } = s;
    let totals = emptyTotals();
    update({ progress: progressText(dungeon, totals) });

    for (const phase of ['clear', 'bosses']) {
      // The reward notice during clearing means the bosses are dead too.
      if (totals.rewarded) break;
      // A sweep that found nothing left ends clearing short of the expected count. A dungeon in rounds
      // has no expected count.
      const counted = kills(dungeon, totals).normals;
      const short = phase === 'bosses' && !dungeon.rounds && counted < dungeon.normals
        ? `Đã quét hết bản đồ, đếm được ${counted}/${dungeon.normals}. ` : '';
      update({ phase, message: phase === 'clear' ? 'Đang dọn quái…' : `${short}Đang đánh boss…` });
      const started = await begin(fighter, s, phaseSettings(dungeon, phase, loot, s.oneShot, s.bossSpacing, s.revive));
      if (!started.active) return quit(s.stopping ? 'Đã dừng.' : started.message);
      const { result, reason, stopped } = await follow(fighter, s, started, status => {
        const now = addKills(totals, status.progress);
        update({ message: status.message, progress: progressText(dungeon, now) });
        return runningOutcome(dungeon, phase, now, status.progress);
      });
      totals = addKills(totals, result.progress);
      update({ progress: progressText(dungeon, totals) });
      if (stopped) return quit('Đã dừng. Chiêu đã xếp hàng có thể vẫn ra.');
      // A session can also end by itself, for example when the map closes after the last boss.
      const outcome = phaseOutcome(dungeon, phase, totals, result.progress) ?? reason;
      if (outcome !== 'done') return quit(outcome ?? result.message);
    }

    update({ phase: 'exit', message: `Đang đi ra ${dungeon.exit.sceneName}…` });
    const walk = await trip(walker, s, exitSpot(target, dungeon));
    if (walk.stopped) return quit('Đã dừng. Nhân vật đứng lại ở ô hiện tại.');
    if (walk.result.arrived) return done(`Đã xong ${dungeon.name}. ${walk.result.message}`);
    if (s.stopping) return quit('Đã dừng.');
    // The walk stops at the gate while the server asks whether to leave.
    update({ message: 'Đang xác nhận rời bản đồ ở cổng…' });
    const leave = await trip(leaver, s, leaveSettings(dungeon));
    if (leave.stopped) return quit('Đã dừng. Lần rời đã xác nhận có thể vẫn diễn ra.');
    return leave.result.arrived ? done(`Đã xong ${dungeon.name}. ${leave.result.message}`) : quit(`${walk.result.message} ${leave.result.message}`);
  }

  async function runVanThu(s, dungeon, loot) {
    update({ phase: 'clear', message: 'Đang đi tới (54, 54)…' });
    const rally = await trip(walker, s, gateSpot(s.target, { ...dungeon, gate: dungeon.rally }));
    if (s.stopping || rally.stopped) return quit('Đã dừng.');
    if (!rally.result.arrived) return quit(rally.result.message);
    // Auto-travel can report arrival within two tiles of its destination.
    const { facts, message } = await readFloor(s);
    if (s.stopping) return quit('Đã dừng.');
    if (!facts) return quit(message);
    if (facts.sceneId !== dungeon.sceneId || facts.at?.[0] !== dungeon.rally.tx || facts.at?.[1] !== dungeon.rally.ty) {
      return quit('Chưa tới ô (54, 54) trong Vạn Thú. Đã dừng.');
    }
    const started = await begin(fighter, s, vanThuSettings(dungeon, loot, s.oneShot, s.bossSpacing, s.revive));
    if (!started.active) return quit(s.stopping ? 'Đã dừng.' : started.message);
    const { result, reason, stopped } = await follow(fighter, s, started, status => {
      update({ message: status.message, progress: vanThuProgress(status.progress) });
      return vanThuRunningClear(status.progress);
    });
    if (s.stopping || stopped) return quit('Đã dừng. Chiêu đã xếp hàng có thể vẫn ra.');
    // Recheck the time-based fallback after stopping in case a monster just came into sight.
    const cleared = reason && vanThuClear(result.progress);
    if (!cleared) return quit(reason ? 'Không còn xác nhận được Vạn Thú đã xong. Đã dừng.' : result.message);

    update({ phase: 'exit', message: 'Đang đi tới cổng Vạn Thú…', progress: vanThuProgress(result.progress) });
    const walk = await trip(walker, s, gateSpot(s.target, dungeon));
    if (s.stopping || walk.stopped) return quit('Đã dừng. Nhân vật đứng lại ở ô hiện tại.');
    update({ message: 'Đang xác nhận rời bản đồ ở cổng…' });
    // Start the page just once; it checks the exact gate and owns the single confirmation.
    const settings = { ...leaveSettings(dungeon), searchedEmpty: cleared === 'searched' };
    const left = await leaver.command(s.target, s.id, 'start', settings);
    if (left.active) s.page = leaver;
    const leave = await follow(leaver, s, left, status => { update({ message: status.message }); });
    if (s.stopping || leave.stopped) return quit('Đã dừng. Lần rời đã xác nhận có thể vẫn diễn ra.');
    return leave.result.arrived ? done(`Đã xong ${dungeon.name}. ${leave.result.message}`) : quit(leave.result.message);
  }

  async function joinFromTown(s, entry) {
    const { target } = s;
    const stop = { message: 'Đã dừng.' };
    update({ phase: 'entry', message: 'Đang đi tới Truyền Tống…' });
    const walk = await trip(walker, s, {
      origin: target.origin, characterId: target.characterId, sceneId: entry.townSceneId,
      sceneName: 'Tương Dương', npcId: entry.npcId, npcName: entry.npcName,
    });
    if (s.stopping || walk.stopped) return stop;
    if (!walk.result.arrived) return { message: walk.result.message };
    update({ message: `Đang mở phó bản ${entry.arrivalName}…` });
    if (s.stopping) return stop;
    const started = await entrant.command(target, s.id, 'start', entry);
    if (started.active) s.page = entrant;
    const joined = await follow(entrant, s, started, status => { update({ message: status.message }); });
    if (joined.stopped) return { message: joined.result.message };
    if (s.stopping) return { message: 'Đã dừng. Lần vào đã gửi có thể vẫn diễn ra.' };
    s.count = attemptCount(joined.result.count);
    if (s.count) update({ count: s.count });
    if (!joined.result.arrived) return { message: joined.result.message, skipped: joined.result.skipped === true };
    const arrived = await readFloor(s);
    if (s.stopping) return stop;
    return arrived.facts?.sceneId === entry.dungeonSceneId ? arrived
      : { message: arrived.facts ? `Chưa xác nhận được ${entry.arrivalName}. Đã dừng.` : arrived.message };
  }

  async function runFloors(s, dungeon, loot, sceneId) {
    const { target } = s;
    let index = floorIndex(dungeon, sceneId);
    if (index < 0) return quit(`Hãy vào ${dungeon.name} trước.`);
    const { floors } = dungeon;
    for (;; index++) {
      const floor = floors[index];
      // The floor's latest progress. A moment without the HUD keeps the last reading.
      let shown = null;
      const show = progress => {
        if (progress) shown = { ...progress, hud: progress.hud ?? shown?.hud ?? null };
        update({ progress: floorProgressText(dungeon, index, shown) });
      };
      update({ phase: 'clear', message: `Đang dọn ${floor.mapName}…` });
      show(null);
      const settings = floorSettings(dungeon, index, loot, s.oneShot, s.bossSpacing, s.revive);
      let result, reason, stopped;
      for (let quick = 0; ;) {
        const started = await begin(fighter, s, settings);
        if (!started.active) {
          const ended = await waitForNativeStop(fighter, s, started);
          return quit(s.stopping && !ended.nativeStopPending ? 'Đã dừng.' : ended.message);
        }
        ({ result, reason, stopped } = await follow(fighter, s, started, status => {
          update({ message: status.message });
          show(status.progress);
          return floorRunningOutcome(dungeon, index, shown);
        }));
        show(result.progress);
        if (!settings.nativeMoneyFloor) break;
        const ended = stopped || reason ? result : await waitForNativeStop(fighter, s, result);
        if (ended.nativeStopPending || ended.nativeRestoreFailed) return quit(ended.message);
        if (ended.stopUnverified) return quit(UNVERIFIED_STOP);
        // The game's Tự Đánh went off or its settings changed. Still on this floor, start it again.
        quick = result.stats?.ms >= NATIVE_STEADY_MS ? 0 : quick + 1;
        if (stopped || reason || !ended.nativeEnded || quick > NATIVE_RESTARTS || s.stopping) break;
        update({ message: `${ended.message} Đang bật lại Tự Đánh của game…` });
        await pause(NATIVE_RESTART_PAUSE_MS);
        if (s.stopping) return quit('Đã dừng.');
        const here = await readFloor(s);
        if (s.stopping) return quit('Đã dừng.');
        if (here.facts?.sceneId !== floor.sceneId) break;
      }
      if (stopped) return quit('Đã dừng. Chiêu đã xếp hàng có thể vẫn ra.');
      const outcome = settings.nativeMoneyFloor ? reason : (floorOutcome(dungeon, index, shown) ?? reason);
      const next = floors[index + 1];
      // Fighting next to the gate once it opens, the client can go through on its own, which ends the
      // session. The next floor is then already reached.
      const after = await readFloor(s);
      if (s.stopping) return quit('Đã dừng.');
      if (!after.facts) return quit(after.message);
      const at = after.facts.sceneId;
      if (next && at === next.sceneId) continue;
      if (outcome !== 'done') return quit(outcome ?? result.message);
      if (at !== floor.sceneId) return quit(`Đã rời ${floor.mapName} trước khi tới cổng. Đã dừng.`);

      update({ phase: next ? 'gate' : 'exit', message: `Đang đi tới cổng của ${floor.mapName}…` });
      const toGate = () => trip(walker, s, gateSpot(target, floor));
      let walk = await toGate();
      if (walk.stopped) return quit('Đã dừng. Nhân vật đứng lại ở ô hiện tại.');
      if (s.stopping) return quit('Đã dừng.');
      // At the gate, the client goes through on its own. The walk can end once the next map has loaded,
      // or short of the gate, and the next page says which.
      if (!next) {
        update({ message: 'Đang xác nhận rời bản đồ ở cổng…' });
        const leave = await trip(leaver, s, leaveSettings(floor, dungeon.exit, true));
        if (leave.stopped) return quit('Đã dừng. Lần rời đã xác nhận có thể vẫn diễn ra.');
        return leave.result.arrived
          ? done(`Đã xong ${dungeon.name}. ${leave.result.message}`)
          : quit(`${walk.result.arrived ? '' : `${walk.result.message} `}${leave.result.message}`);
      }
      let cross;
      for (let walks = 1; ; walks++) {
        cross = await trip(crosser, s, crossSettings(floor, next, dungeon.paidGates));
        if (cross.stopped) return quit('Đã dừng. Game có thể vẫn đưa bạn qua cổng.');
        if (s.stopping) return quit('Đã dừng.');
        // Only a walk that ran to its end is repeated. One the player or a dialog ended keeps its reason.
        if (!cross.result.stuck || walks >= GATE_WALKS || !(walk.result.arrived || walk.result.short)) break;
        update({ message: `${cross.result.message} Đang đi lại tới cổng…` });
        walk = await toGate();
        if (walk.stopped) return quit('Đã dừng. Nhân vật đứng lại ở ô hiện tại.');
        if (s.stopping) return quit('Đã dừng.');
      }
      if (!cross.result.arrived) {
        return quit(`${walk.result.arrived ? '' : `${walk.result.message} `}${cross.result.message}`);
      }
    }
  }

  // Each map in turn, read once it has settled: the gate to take, the walk onto it, and the wait for the next map.
  // A walk that ends off the gate, or a gate that does nothing, is walked once more. Nothing is fought, and a death
  // stops the run.
  async function runMaze(s, dungeon) {
    const { target } = s;
    let memory = mazeMemory();
    let previousFloor = null;
    for (let first = true; ; first = false) {
      await pause(MAZE_SETTLE_MS);
      if (s.stopping) return quit('Đã dừng.');
      const read = await readFloor(s);
      if (s.stopping) return quit('Đã dừng.');
      const facts = read.facts;
      if (!facts) return quit(read.message);
      const room = mazeRoom(facts.sceneName);
      if (!room) return quit(first ? `Hãy vào ${dungeon.name} trước.` : `Đã tới ${facts.sceneName || 'một bản đồ khác'}, không phải ${dungeon.name}. Đã dừng.`);
      if (facts.dead) return quit(`Nhân vật đã chết ở ${facts.sceneName}. Đã dừng.`);
      update({ progress: mazeProgressText(dungeon, room) });
      // The gate taken is judged on the next normal floor, so a trip through the secret room counts too.
      let learned = '';
      if (memory.pending && room.floor) {
        const { pending } = memory;
        memory = learnMazeGate(memory, room.floor);
        learned = room.floor > pending.floor ? `Cổng ${pending.gate} của Mê Cung ${pending.floor} dẫn lên. `
          : `Cổng ${pending.gate} của Mê Cung ${pending.floor} dẫn lùi. `;
      }
      let step = mazeStep(memory, room, facts.gates);
      if (step.stop) return quit(`${learned}${step.stop}`);
      if (step.exit) {
        if (!mazeReward) return quit('Hãy nhận phần thưởng tầng 16 trong game trước khi rời bản đồ.');
        update({ phase: 'gate', message: `${learned}Đang đi nhận phần thưởng tầng 16…` });
        const approach = await trip(walker, s, mazeGateSpot(target, facts, MAZE_REWARD_SPOT));
        if (approach.stopped || s.stopping) return quit('Đã dừng.');
        if (!approach.result.arrived) return quit(approach.result.message);
        // Count XP that arrives during the transition or walk to the NPC, not just after the menu action.
        const before = previousFloor?.sceneId === 20190 && Number.isSafeInteger(previousFloor.loadSeq)
          && facts.loadSeq === previousFloor.loadSeq + 1 ? previousFloor.experience : null;
        const reward = await trip(mazeReward, s, { loadSeq: facts.loadSeq, experience: before ?? facts.experience ?? null });
        if (reward.stopped || s.stopping) return quit(reward.result.message);
        if (!reward.result.claimed) return quit(reward.result.message);
        update({ phase: 'exit', message: `${reward.result.message} Đang đi ra ${dungeon.exit.sceneName}…` });
        const walk = await trip(walker, s, mazeGateSpot(target, facts, step.gate));
        if (walk.stopped) return quit('Đã dừng. Nhân vật đứng lại ở ô hiện tại.');
        if (s.stopping) return quit('Đã dừng.');
        update({ message: 'Đang xác nhận rời bản đồ ở cổng…' });
        const leave = await trip(leaver, s, mazeLeaveSettings(dungeon, facts, step.gate));
        if (leave.stopped) return quit('Đã dừng. Lần rời đã xác nhận có thể vẫn diễn ra.');
        return leave.result.arrived
          ? done(`Đã xong ${dungeon.name}. ${leave.result.message}`)
          : quit(`${walk.result.arrived ? '' : `${walk.result.message} `}${leave.result.message}`);
      }
      const tried = [];
      for (let attempt = 1; ; attempt++) {
        if (step.number) memory = { ...memory, pending: { floor: room.floor, gate: step.number } };
        const label = step.secret ? `cổng về ${step.gate.targetName}` : `cổng ${step.number}`;
        update({ phase: 'gate', message: `${learned}Đang đi ${label} của ${facts.sceneName}…` });
        const walk = await trip(walker, s, mazeGateSpot(target, facts, step.gate));
        if (walk.stopped) return quit('Đã dừng. Nhân vật đứng lại ở ô hiện tại.');
        if (s.stopping) return quit('Đã dừng.');
        const cross = await trip(crosser, s, mazeCrossSettings(facts, step.gate));
        if (cross.stopped) return quit('Đã dừng. Game có thể vẫn đưa bạn qua cổng.');
        if (s.stopping) return quit('Đã dừng.');
        if (cross.result.arrived) {
          previousFloor = facts;
          break;
        }
        const reason = `${walk.result.arrived ? '' : `${walk.result.message} `}${cross.result.message}`;
        if (!cross.result.stuck) return quit(reason);
        if (step.secret) {
          if (attempt >= 2) return quit(reason);
          learned = `${reason} Đi lại một lần. `;
        } else {
          // No map loaded: this is not evidence the gate leads backward. Try the other available gate this visit.
          tried.push(step.number);
          step = mazeStep(memory, room, facts.gates, tried);
          if (step.stop) return quit(`${reason} ${step.stop}`);
          learned = `${reason} Thử cổng còn lại. `;
        }
      }
    }
  }

  // Runs a page to its end, showing its messages. A walk the game or server halts is walked again.
  async function trip(adapter, s, settings) {
    for (let restarts = 0; ; restarts++) {
      const started = await begin(adapter, s, settings);
      if (!started.active) return { result: started };
      const ended = await follow(adapter, s, started, status => {
        update({ message: status.message });
        return null;
      });
      if (ended.stopped || !ended.result.halted || restarts >= WALK_RESTARTS) return ended;
      update({ message: walkingAgain(ended.result.message) });
      await pause(WALK_RESTART_MS);
      if (s.stopping) return { result: ended.result, stopped: true };
    }
  }

  // Each queue entry in turn, each from where the one before left the character. An entry the character can't enter
  // now is skipped, one that stops ends the queue, and Stop starts nothing after the pass running. A Hết lượt entry
  // runs pass after pass, as routines/dungeon-queue.mjs decides from the counts its entries read.
  async function runList(s, queue, loot) {
    const results = [];
    for (const [index, { dungeon, oneShot, untilUsedUp }] of queue.entries()) {
      s.oneShot = oneShot;
      const passes = [];
      let ended;
      do {
        if (index > 0 || passes.length) {
          update({ phase: 'starting', index, pass: passes.length + 1, count: null, progress: '', message: `Đang bắt đầu ${dungeon.name}…` });
        }
        const pass = await run(s, dungeon, loot, lastCount(passes));
        passes.push({ ...pass, count: s.count });
        ended = afterPass(dungeon, untilUsedUp, passes);
        // Stop starts no other pass; the entry ends as its last pass did.
        if (ended.again && s.stopping) ended = { again: false, outcome: pass.outcome, message: pass.message };
      } while (ended.again);
      const { outcome, message } = ended;
      results.push({ id: dungeon.id, outcome, message, passes: passes.filter(pass => pass.outcome === 'done').length });
      update({ results: [...results], ...(outcome === 'skipped' && { message }) });
      if (outcome === 'stopped') return finish(s, message);
      if (s.stopping) return finish(s, 'Đã dừng.');
    }
    if (queue.length === 1) return finish(s, results[0].message);
    finish(s, queueSummary(results));
  }

  // A queue of phó bản, in order: each entry is `{ dungeon, oneShot, untilUsedUp }`. `oneShot` defaults to the phó
  // bản's own, and `untilUsedUp` (Hết lượt) to off. The same phó bản can be in it more than once.
  async function startList(entries, loot = null, bossSpacing = false, revive = false) {
    if (session || !entries.length) return;
    const queue = entries.map(({ dungeon, oneShot = true, untilUsedUp = false }) => ({ dungeon, oneShot, untilUsedUp }));
    const s = { id: crypto.randomUUID(), stopping: false, target: null, page: null, oneShot: null, count: null, bossSpacing, revive };
    session = s;
    update({
      phase: 'starting', message: 'Đang kiểm tra game…', progress: '',
      queue: queue.map(({ dungeon, oneShot, untilUsedUp }) => ({ id: dungeon.id, oneShot, untilUsedUp })), index: 0, pass: 1, count: null, results: [],
    });
    try {
      await runList(s, queue, loot);
    } catch {
      if (s.page) await s.page.command(s.target, s.id, 'stop').catch(() => {});
      finish(s, 'Tab game đã thay đổi. Đã dừng.');
    }
  }

  return {
    getState: () => state,
    // One phó bản.
    start: (dungeon, loot = null, oneShot = true, bossSpacing = false, revive = false) =>
      startList([{ dungeon, oneShot }], loot, bossSpacing, revive),
    startList,
    stop() {
      const s = session;
      if (!s || s.stopping) return;
      s.stopping = true;
      update({ phase: 'stopping', message: 'Đang dừng…' });
    },
  };
}
