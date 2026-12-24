import { COMBAT_LEASE_MS } from '../game/combat-page.mjs';
import {
  HUNT_STALL_MS, RAISES, REWARD_ITEM_ID, abandonSettings, buySettings, catchSettings, huntSettings, huntTrip, nextStep, npcTrip, progressOf, progressText,
  rewardSettings, roundClock, roundOverdue, talkSettings,
} from '../routines/mission.mjs';
import { createWalkRetry } from './walk-retry.mjs';

// The previous step's last walk or cast can still be finishing when the next one starts.
const START_TRIES = 20;
const START_RETRY_MS = 300;
const PAGE_LEASE_MS = 2000;
const POLL_MS = 500;
const READ_TRIES = 61;
const READ_POLL_MS = 500;
// While hunting, the mission's counts are read this often.
const HUNT_READ_MS = 2000;
// A step that leaves the mission exactly as it was this many times in a row isn't working.
const SAME_STEP_LIMIT = 3;
// With every objective met, the server marks the round ready within moments. This many reads is enough.
const WAIT_READS = 10;
const WAIT_MS = 1000;
// A hunt starts where the objective is, unless the character is already this close on that map.
const HUNT_NEAR = 10;

// Runs Nhiệm Vụ Ngày or Nhiệm Vụ Tuần round after round from one read of the game's task store at a time:
// accept at the NPC, raise a daily's reward level when asked, hunt the objective with Tự Đánh, report to an NPC, buy
// the item to collect, or catch the mount, then hand in, until the period's rounds are done or a step needs the
// player. With `skip`, a daily round other than the 10th and 20th is abandoned right after it is accepted. Each step is confirmed from the store before the next; one that isn't is never retried. A round that runs
// over ROUND_LIMIT_MS ends the run.
// The state's `outcome` says how the last run ended, for Hàng ngày: `done` with the period's rounds done, `skipped`
// when the character can't do the mission now or a round ran out of time, else `stopped`. It is null while running.
// `fighter` runs the leased combat page, `walker` the leased travel page, and `missioner` the mission page.
export function createMissionRun({ fighter, walker, missioner, onState }) {
  let session = null;
  // The last run, for resume().
  let last = null;
  let state = { phase: 'off', message: '', progress: '', rounds: 0, outcome: null };
  const update = patch => { state = { ...state, ...patch }; onState(state); };
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  // A round over its budget ends the run with that reason, whatever the step it halted reported.
  function finish(s, message, outcome = 'stopped') {
    if (session !== s) return;
    session = null;
    const counts = [s.rounds && `trả ${s.rounds} lần`, s.abandoned && `hủy ${s.abandoned} lần`].filter(Boolean).join(', ');
    const rounds = counts ? `Đã ${counts}. ` : '';
    update({ phase: 'off', message: `${rounds}${s.late ?? message}`, outcome: s.late ? 'skipped' : outcome });
  }

  // The round ran out of time: close what a mission step may have left open, confirming nothing, and end with `late`.
  async function overtime(s, late) {
    s.late = late;
    update({ phase: 'stopping', message: 'Lần này đã quá giờ. Đang đóng bảng nhiệm vụ…' });
    await missioner.command(s.target, '', 'close', { taskId: s.mission.taskId }).catch(() => {});
  }

  async function begin(adapter, s, settings) {
    for (let tries = 1; ; tries++) {
      if (s.stopping) return { active: false, message: 'Đã dừng.' };
      const result = await adapter.command(s.target, s.id, 'start', settings);
      if (result.active) s.page = adapter;
      if (!result.retry || result.active || s.stopping || tries >= START_TRIES) return result;
      await pause(START_RETRY_MS);
    }
  }

  // Stops the running page and returns its final status. If the game can't be reached, the page
  // stops on its own once the lease runs out, so wait for that before saying so.
  async function halt(adapter, s, last) {
    try {
      return await adapter.command(s.target, s.id, 'stop');
    } catch {
      update({ message: 'Không liên lạc được với game. Đang chờ nó dừng…' });
      await pause(adapter === fighter ? COMBAT_LEASE_MS : PAGE_LEASE_MS);
      return { ...last, active: false };
    } finally {
      s.page = null;
    }
  }

  // Renews a running page until it ends, `check` gives a reason to end it, Stop is pressed, or the round runs out of
  // time. A mission page step takes seconds and may be waiting on a choice it sent, so it runs to its end, and the
  // run checks the round after it; only a `timed` one, such as Bắt, is halted when the round runs out.
  async function follow(adapter, s, result, check = async () => null, timed = adapter !== missioner) {
    for (;;) {
      if (!result.active) {
        s.page = null;
        return { result, reason: null };
      }
      const late = timed ? roundOverdue(s.mission, s.clock, Date.now()) : null;
      if (late) {
        const halted = await halt(adapter, s, result);
        await overtime(s, late);
        return { result: halted, reason: null, stopped: true };
      }
      update({ message: result.message });
      const reason = await check();
      if (reason) return { result: await halt(adapter, s, result), reason };
      await pause(POLL_MS);
      if (s.stopping) return { result: await halt(adapter, s, result), reason: null, stopped: true };
      result = await adapter.command(s.target, s.id, 'status');
    }
  }

  // Runs a walk to its end. A walk the game or server halts is walked again.
  async function trip(s, settings) {
    const retry = createWalkRetry();
    for (;;) {
      const started = await begin(walker, s, settings);
      if (!started.active) return { result: started };
      const ended = await follow(walker, s, started);
      if (ended.stopped || !await retry.wait(ended.result, message => update({ message }), () => s.stopping)) return ended;
      if (s.stopping) return { result: ended.result, stopped: true };
    }
  }

  // One read of the mission and the character, waiting out a map that is loading.
  async function read(s) {
    for (let tries = 1; !s.stopping; tries++) {
      const result = await missioner.command(s.target, '', 'read', { taskId: s.mission.taskId, itemId: REWARD_ITEM_ID });
      if (!result.retry) {
        s.clock = roundClock(s.clock, result.facts?.mission, Date.now());
        return result;
      }
      if (tries >= READ_TRIES) return { message: 'Bản đồ vẫn chưa tải xong sau 30 giây.' };
      update({ message: result.message });
      await pause(READ_POLL_MS);
    }
    return { message: 'Đã dừng.' };
  }

  // One mission page step to its end: { done } once confirmed, else its message.
  async function pageStep(s, settings, timed = false) {
    const started = await begin(missioner, s, settings);
    if (!started.active) return started;
    const { result, stopped } = await follow(missioner, s, started, undefined, timed);
    return stopped ? { ...result, stopped: true } : result;
  }

  // Walks to an objective's tile unless the character is already close to it on that map: null on arrival, else why
  // the run ends.
  async function reach(s, objective, facts, message) {
    const close = facts.sceneId === objective.sceneId
      && Math.max(Math.abs(facts.tx - objective.x), Math.abs(facts.ty - objective.y)) <= HUNT_NEAR;
    if (close) return null;
    update({ phase: 'walk', message });
    const walk = await trip(s, huntTrip(s.target, objective));
    if (walk.stopped) return 'Đã dừng. Nhân vật đứng lại ở ô hiện tại.';
    if (s.stopping) return 'Đã dừng.';
    return walk.result.arrived ? null : walk.result.message;
  }

  async function hunt(s, step, facts) {
    const { objective, index } = step;
    const here = facts.mission;
    const away = await reach(s, objective, facts, `Đang tới ${objective.sceneName}…`);
    if (away) return { message: away };
    update({ phase: 'hunt', message: `Đang tìm ${objective.name}…` });
    const started = await begin(fighter, s, huntSettings(objective, s.loot));
    if (!started.active) return { message: s.stopping ? 'Đã dừng.' : started.message };
    let gained = progressOf(here);
    let gainedAt = Date.now();
    let readAt = Date.now();
    let met = false;
    let failed = null;
    const { result, reason, stopped } = await follow(fighter, s, started, async () => {
      if (Date.now() - readAt < HUNT_READ_MS) return null;
      readAt = Date.now();
      const now = await read(s);
      const task = now.facts?.mission;
      if (!task) {
        failed = now.message || 'Không đọc được nhiệm vụ.';
        return 'failed';
      }
      update({ progress: progressText(s.mission, task) });
      if (task.state !== 1 || (task.counts[index] ?? 0) >= objective.need) {
        met = true;
        return 'met';
      }
      if (progressOf(task) > gained) {
        gained = progressOf(task);
        gainedAt = Date.now();
      }
      return Date.now() - gainedAt >= HUNT_STALL_MS ? 'stalled' : null;
    });
    if (stopped) return { message: 'Đã dừng. Chiêu đã xếp hàng có thể vẫn ra.' };
    if (met) return { done: true };
    if (reason === 'failed') return { message: failed };
    if (reason === 'stalled') {
      return { message: `Không hạ thêm được ${objective.name} trong ${HUNT_STALL_MS / 60000} phút. Có thể người khác đang đánh hết, hoặc quái ở ngoài tầm.` };
    }
    // Tự Đánh ended on its own, for example after a death or a map change. The next read decides.
    return { done: true, note: result.message };
  }

  async function run(s) {
    const { mission } = s;
    const { target, message } = await missioner.prepare();
    if (s.stopping) return finish(s, 'Đã hủy.');
    if (!target) return finish(s, message);
    s.target = target;
    let last = '';
    let repeats = 0;
    // Why the last hunt's Tự Đánh ended on its own, if it did.
    let note = '';
    for (;;) {
      if (s.stopping) return finish(s, 'Đã dừng.');
      const { facts, message: unread } = await read(s);
      if (s.stopping) return finish(s, 'Đã dừng.');
      if (!facts) return finish(s, unread);
      const task = facts.mission;
      update({ progress: progressText(mission, task) });
      const step = nextStep(mission, facts, { raise: s.raise, skip: s.skip });
      if (step.kind === 'done') return finish(s, step.message, 'done');
      if (step.kind === 'stop') return finish(s, step.message, step.skip ? 'skipped' : 'stopped');
      const late = roundOverdue(mission, s.clock, Date.now());
      if (late) {
        await overtime(s, late);
        return finish(s, late);
      }
      const signature = JSON.stringify([step.kind, task.state, task.round, task.counts, task.bonus, facts.sceneId, facts.panel]);
      repeats = signature === last ? repeats + 1 : 0;
      last = signature;
      const limit = step.kind === 'wait' ? WAIT_READS : step.kind === 'hunt' ? SAME_STEP_LIMIT : 1;
      if (repeats >= limit) {
        return finish(s, step.kind === 'wait' ? 'Đã đủ mục tiêu nhưng game chưa cho trả nhiệm vụ.'
          : `${note ? `${note} ` : ''}Bước vừa rồi không làm thay đổi nhiệm vụ. Đã dừng.`);
      }

      if (step.kind === 'wait') {
        update({ message: step.message });
        await pause(WAIT_MS);
        continue;
      }
      if (step.kind === 'reward') {
        update({ phase: 'reward', message: 'Đang xem bảng nhiệm vụ…' });
        const result = await pageStep(s, rewardSettings(mission, step));
        if (!result.done) return finish(s, result.message);
        continue;
      }
      if (step.kind === 'abandon') {
        update({ phase: 'abandon', message: `Đang hủy ${mission.name} lần ${task.round + 1}/${task.max}…` });
        const result = await pageStep(s, abandonSettings(mission));
        if (!result.done) return finish(s, result.message);
        s.abandoned++;
        continue;
      }
      if (step.kind === 'buy') {
        const { objective } = step;
        update({ phase: 'walk', message: `Đang tới chỗ bán ${objective.name}…` });
        const walk = await trip(s, huntTrip(target, objective));
        if (walk.stopped) return finish(s, 'Đã dừng. Nhân vật đứng lại ở ô hiện tại.');
        if (s.stopping) return finish(s, 'Đã dừng.');
        if (!walk.result.arrived) return finish(s, walk.result.message);
        update({ phase: 'buy', message: `Đang tìm người bán ${objective.name}…` });
        const result = await pageStep(s, buySettings(mission, step));
        if (!result.done) return finish(s, result.message);
        continue;
      }
      if (step.kind === 'catch') {
        // Follows the objective's link, its tile, then catches there. The mounts caught are remembered for this
        // round's hand-in.
        const away = await reach(s, step.objective, facts, `Đang tới chỗ bắt ${step.objective.name}…`);
        if (away) return finish(s, away);
        update({ phase: 'catch', message: `Đang tìm ${step.objective.name}…` });
        const result = await pageStep(s, catchSettings(mission, step), true);
        const kept = s.caught?.round === task.round ? s.caught.ids : [];
        s.caught = { round: task.round, ids: [...kept, ...(result.caught ?? [])] };
        if (!result.done) return finish(s, result.message);
        continue;
      }
      if (step.kind === 'hunt') {
        const result = await hunt(s, step, facts);
        if (!result.done) return finish(s, result.message);
        note = result.note ?? '';
        continue;
      }
      // Accept, hand in, or report: walk up to the NPC, then pick the mission in its dialog.
      const { npc } = step;
      update({ phase: 'walk', message: `Đang tới ${npc.name}…` });
      const walk = await trip(s, npcTrip(target, npc));
      if (walk.stopped) return finish(s, 'Đã dừng. Nhân vật đứng lại ở ô hiện tại.');
      if (s.stopping) return finish(s, 'Đã dừng.');
      if (!walk.result.arrived) return finish(s, walk.result.message);
      update({ phase: 'talk', message: `Đang nói chuyện với ${npc.name}…` });
      const result = await pageStep(s, talkSettings(mission, step, s.caught?.round === task.round ? s.caught.ids : []));
      if (!result.done) return finish(s, result.message);
      if (step.kind === 'handin') {
        s.rounds++;
        update({ rounds: s.rounds });
      }
    }
  }

  return {
    getState: () => state,
    // Goes on with a run the connection cut off: the game's own task store says where it is, and the rounds counted
    // and mounts caught so far are kept.
    resume() {
      if (last) return this.start(last.mission, { loot: last.loot, raise: last.raise, skip: last.skip }, last);
    },
    // `loot` is the Tự Đánh pickup filter, or null. `raise`, one of RAISES, says when a daily's reward level goes
    // up with Thưởng Phạt Lệnh. `skip` (Chỉ làm lần 10, 20) abandons a daily's other rounds.
    async start(mission, { loot = null, raise = 'off', skip = false } = {}, earlier = null) {
      if (session) return;
      const s = {
        id: crypto.randomUUID(), stopping: false, target: null, page: null, mission, loot, raise: RAISES.includes(raise) ? raise : 'off', rounds: earlier?.rounds ?? 0,
        skip: skip === true && !!mission.milestones, abandoned: earlier?.abandoned ?? 0,
        // The running round's budget, and the message that ends a run whose round ran out of time.
        clock: null, late: null,
        // The instance IDs of the mounts Bắt caught in `round`.
        caught: earlier?.caught ?? null,
      };
      session = last = s;
      update({ phase: 'starting', message: 'Đang kiểm tra game…', progress: '', rounds: s.rounds, outcome: null });
      try {
        await run(s);
      } catch {
        if (s.page) await s.page.command(s.target, s.id, 'stop').catch(() => {});
        finish(s, 'Tab game đã thay đổi. Đã dừng.');
      }
    },
    stop() {
      const s = session;
      if (!s || s.stopping) return;
      s.stopping = true;
      update({ phase: 'stopping', message: 'Đang dừng…' });
    },
  };
}
