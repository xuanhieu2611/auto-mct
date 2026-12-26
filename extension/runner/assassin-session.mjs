import { COMBAT_LEASE_MS } from '../game/combat-page.mjs';
import {
  CHASE_LIMIT, DEATH_LIMIT, FIGHT_MS, GIVER, LOST_MS, OFFLINE_READ_MS, ORDER_TRIES, PREY_NEAR, TOWN_CHANNEL_TRIES, assassinSummary,
  extrasLeft, giverTrip, mapProblem, nextAssassinStep, normalizeAssassinSettings, preySettings, preyTrip, rerollProblem, serverDay,
} from '../routines/assassin.mjs';
import { createWalkRetry } from './walk-retry.mjs';
import { loadPkSettings } from '../side-panel/pk-settings.mjs';
import { loadTrainingSettings } from '../side-panel/training-settings.mjs';

// Where the player's Thích Khách choices and today's extras are saved, in the account's own `storage.local`.
const SETTINGS_KEY = 'assassinSettings';
const EXTRAS_KEY = 'assassinExtras';
const POLL_MS = 300;
const PAGE_LEASE_MS = 2000;
// The previous step's last walk or cast can still be finishing when the next one starts.
const START_TRIES = 20;
const START_RETRY_MS = 300;
// The mission data comes with the server's answers; this many reads, READ_MS apart, is enough to wait for them.
const READ_TRIES = 40;
const READ_MS = 500;
// During a fight the mission is read this often.
const FIGHT_READ_MS = 1000;
// A death Tự Đánh hasn't revived from or walked back after in this long, such as with no Hoa Hồng left, ends the run.
const DEAD_MS = 30_000;
// A step other than the hunt that leaves the mission exactly as it was this many times in a row isn't working.
const SAME_STEP_LIMIT = 2;

// One account's Thích Khách, apart from any panel. It owns the player's saved choices, today's count of extra Mật
// Lệnh, and the run: claim a reward waiting, take a turn at Lục Tiểu Phụng (or, with extras on, from a Mật Lệnh in the
// bag), read the target from the Mật Lệnh, move to their channel, walk to their map, defeat them with Tự Đánh, and hand
// the mission in, turn after turn. A new target is bought for 5 TPoint only with the matching choice on. Each step is
// confirmed by the assassin page before the next; none is retried, except opening the Mật Lệnh's window, and a channel
// change the game refuses, which is tried again from Tương Dương. An offline target is waited for. A panel renders `snapshot()` and hears of changes
// through `subscribe`. The snapshot's `outcome` says how the last run ended, for Hàng ngày: `done` once it handed a
// mission in, `skipped` with nothing to do now (no turns, the target out of reach), else `stopped`. It is
// null while running. Deaths revive or walk back as the player's Tự Đánh settings say, and fights jump as Tự PK's say.
// A run controls the character through the travel, combat, assassin, and channel pages.
export function createAssassinSession({ walker, fighter, assassin, channeler, storage }) {
  const listeners = new Set();
  let snap = { phase: 'off', message: '', outcome: null, kills: 0, settings: normalizeAssassinSettings(null) };
  const notify = patch => {
    snap = { ...snap, ...patch };
    for (const listener of listeners) listener(snap);
  };
  let saved = false;
  void Promise.resolve().then(() => storage.get(SETTINGS_KEY)).then(({ [SETTINGS_KEY]: settings }) => {
    if (!saved) notify({ settings: normalizeAssassinSettings(settings) });
  }, () => {});
  let session = null;
  const busy = () => session !== null;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  function finish(s, message, outcome = 'stopped') {
    if (session !== s) return;
    session = null;
    notify({ phase: 'off', message, outcome });
  }

  async function begin(adapter, s, settings) {
    for (let tries = 1; ; tries++) {
      if (s.stopping) return { active: false, message: 'Đã dừng.' };
      const result = await adapter.command(s.target, s.id, 'start', settings);
      if (result.active) s.page = adapter;
      if (!result.retry || result.active || tries >= START_TRIES) return result;
      await pause(START_RETRY_MS);
    }
  }

  // Stops a running page and returns its final status. A page the game can't reach stops on its own once its lease
  // runs out, so that is waited for.
  async function halt(adapter, s, last) {
    try {
      return await adapter.command(s.target, s.id, 'stop');
    } catch {
      notify({ message: 'Không liên lạc được với game. Đang chờ nó dừng…' });
      await pause(adapter === fighter ? COMBAT_LEASE_MS : PAGE_LEASE_MS);
      return { ...last, active: false };
    } finally {
      s.page = null;
    }
  }

  // Renews a running page until it ends, `check(result)` gives a reason to end it, or Stop is pressed.
  async function follow(adapter, s, result, check = async () => null) {
    for (;;) {
      if (!result.active) {
        s.page = null;
        return { result, reason: null };
      }
      notify({ message: result.message });
      const reason = await check(result);
      if (reason) return { result: await halt(adapter, s, result), reason };
      await pause(POLL_MS);
      if (s.stopping) return { result: await halt(adapter, s, result), reason: null, stopped: true };
      result = await adapter.command(s.target, s.id, 'status');
    }
  }

  // One page step to its end.
  async function pageStep(s, settings, adapter = assassin) {
    const started = await begin(adapter, s, settings);
    if (!started.active) return started;
    const { result, stopped } = await follow(adapter, s, started);
    return stopped ? { ...result, stopped: true } : result;
  }

  // A walk to its end. A walk the game or server halts is walked again.
  async function trip(s, spot) {
    const retry = createWalkRetry();
    for (;;) {
      const started = await begin(walker, s, spot);
      if (!started.active) return started;
      const { result, stopped } = await follow(walker, s, started);
      if (stopped) return { ...result, stopped: true };
      if (!await retry.wait(result, message => notify({ message }), () => s.stopping)) return result;
      if (s.stopping) return { ...result, stopped: true };
    }
  }

  const look = async s => (await assassin.command(s.target, '', 'read', {}).catch(() => ({}))).facts ?? null;

  async function read(s) {
    for (let tries = 1; !s.stopping; tries++) {
      const result = await assassin.command(s.target, '', 'read', {});
      const extras = extrasLeft(s.settings, await usage(), Date.now());
      const step = result.facts && nextAssassinStep(s.settings, result.facts, { kills: s.kills, extras });
      if (step && step.kind !== 'wait') return { facts: result.facts, step };
      if (!result.facts && !result.retry) return { message: result.message };
      if (tries >= READ_TRIES) return { message: 'Chưa đọc được dữ liệu Thích Khách của game.' };
      notify({ message: step?.message ?? result.message });
      await pause(READ_MS);
    }
    return { message: 'Đã dừng.' };
  }

  // Today's extras, saved as { day, used }.
  async function usage() {
    try {
      return (await storage.get(EXTRAS_KEY))[EXTRAS_KEY] ?? null;
    } catch {
      return null;
    }
  }
  // An extra counts as used as soon as it is sent, so an uncertain one still counts against today's limit.
  async function useExtra() {
    const day = serverDay(Date.now());
    const now = await usage();
    const used = now?.day === day && Number.isSafeInteger(now.used) ? now.used : 0;
    await storage.set({ [EXTRAS_KEY]: { day, used: used + 1 } });
  }

  // A new target for `why` ('map' or 'deaths'), when the player's choice allows it; else the run ends with `message`.
  async function reroll(s, why, message) {
    const problem = rerollProblem(s.settings, why, s.rerolls);
    if (problem) return { end: [message, 'skipped'] };
    s.rerolls++;
    notify({ phase: 'reroll', message: `${message} Đang đổi mục tiêu bằng 5 TPoint…` });
    const result = await pageStep(s, { op: 'reroll' });
    if (result.stopped) return { end: [result.message] };
    if (!result.done) return { end: [result.message] };
    return { next: true };
  }

  // One try at changing channel, in which the channel page waits out a fight once. Refused still, as when hit meanwhile,
  // it goes to Tương Dương if not there yet. Returns { done }, { again } to try again, or { message, outcome }.
  async function changeChannel(s, facts, channel) {
    const moved = await pageStep(s, { op: 'change', channel }, channeler);
    if (moved.done) {
      s.townRefusals = 0;
      return { done: true };
    }
    if (moved.stopped || !moved.refused) return { message: moved.message };
    if (facts.sceneId === GIVER.sceneId) {
      s.townRefusals++;
      if (s.townRefusals >= TOWN_CHANNEL_TRIES) {
        return { message: `${moved.message} Đã thử ${TOWN_CHANNEL_TRIES} lần trong ${GIVER.sceneName}.`, outcome: 'skipped' };
      }
    } else {
      notify({ phase: 'walk', message: `${moved.message} Đang về ${GIVER.sceneName} để đổi kênh…` });
      const walk = await trip(s, giverTrip(s.target, GIVER));
      if (walk.stopped) return { message: 'Đã dừng. Nhân vật đứng lại ở ô hiện tại.' };
      if (!walk.arrived) return { message: walk.message };
    }
    return s.stopping ? { message: 'Đã dừng.' } : { again: true };
  }

  // One hunt for the target: read the Mật Lệnh, move to the target's channel, walk to where it says, and fight there.
  // With the target offline it only waits, to read the Mật Lệnh again.
  // Returns { next } to read the game again, or { end: [message, outcome] }.
  async function hunt(s, facts) {
    const target = facts.state.target;
    const deaths = s.deaths.get(target) ?? 0;
    if (deaths > DEATH_LIMIT) return reroll(s, 'deaths', `Đã chết ${deaths} lần trước mục tiêu này.`);
    if ((s.chases.get(target) ?? 0) >= CHASE_LIMIT) return { end: [`Không đuổi kịp mục tiêu sau ${CHASE_LIMIT} lần tìm.`, 'skipped'] };
    if (snap.phase !== 'offline') notify({ phase: 'read', message: 'Đang xem Thích Khách Mật Lệnh…' });
    const read = await pageStep(s, { op: 'order' });
    if (read.unopened && !read.stopped && ++s.unopened < ORDER_TRIES) return { next: true };
    if (read.stopped || !read.done) return { end: [read.message] };
    s.unopened = 0;
    const order = { ...read.order, target };
    if (!order.online) {
      notify({ phase: 'offline', message: `${order.name} đang không trên mạng. Đang chờ họ vào lại hoặc game đổi mục tiêu…` });
      const readAt = Date.now() + OFFLINE_READ_MS;
      while (!s.stopping && Date.now() < readAt) await pause(POLL_MS);
      return { next: true };
    }
    const problem = mapProblem(order, facts.level);
    if (problem) return reroll(s, 'map', problem);
    if (facts.channel !== order.channel) {
      if (facts.channel === null) return { end: ['Chưa đọc được kênh hiện tại.'] };
      s.home ??= facts.channel;
      notify({ phase: 'channel', message: `${order.name} ở kênh ${order.channel}. Đang đổi kênh…` });
      const moved = await changeChannel(s, facts, order.channel);
      // Moved or back in town, the Mật Lệnh is read again: the target may have changed channel too.
      return moved.done || moved.again ? { next: true } : { end: [moved.message, moved.outcome] };
    }
    const close = facts.sceneId === order.sceneId && Math.max(Math.abs(facts.tx - order.x), Math.abs(facts.ty - order.y)) <= PREY_NEAR;
    if (!close) {
      notify({ phase: 'walk', message: `Đang tới chỗ ${order.name}: ${order.map} (${order.x}, ${order.y})…` });
      const walk = await trip(s, preyTrip(s.target, order));
      if (walk.stopped) return { end: ['Đã dừng. Nhân vật đứng lại ở ô hiện tại.'] };
      if (s.stopping) return { end: ['Đã dừng.'] };
      if (walk.blocked) return reroll(s, 'map', walk.message);
      if (!walk.arrived) return { end: [walk.message] };
      // The target moves, so the Mật Lệnh is read again from there.
      chased(s, target);
      return { next: true };
    }
    return fight(s, order);
  }

  const chased = (s, target) => s.chases.set(target, (s.chases.get(target) ?? 0) + 1);

  async function fight(s, order) {
    notify({ phase: 'fight', message: `Đang tìm ${order.name}…` });
    const started = await begin(fighter, s, preySettings(order, s.training));
    if (!started.active) return { end: [s.stopping ? 'Đã dừng.' : started.message] };
    const began = Date.now();
    let seenAt = began;
    let readAt = 0;
    let deadAt = null;
    const before = s.deaths.get(order.target) ?? 0;
    const { result, reason, stopped } = await follow(fighter, s, started, async (status) => {
      if (before + (status.deaths ?? 0) > DEATH_LIMIT) return 'deaths';
      if (Date.now() - readAt < FIGHT_READ_MS) return null;
      readAt = Date.now();
      const now = await look(s);
      if (!now?.state) return null;
      if (now.state.status !== 1 || now.state.target !== order.target) return 'over';
      deadAt = now.dead ? deadAt ?? Date.now() : null;
      if (now.dead && ((!s.training.revive && !s.training.townOnDeath) || Date.now() - deadAt >= DEAD_MS)) return 'dead';
      if (now.targetSeen) seenAt = Date.now();
      else if (Date.now() - seenAt >= LOST_MS) return 'lost';
      return Date.now() - began >= FIGHT_MS ? 'slow' : null;
    });
    s.deaths.set(order.target, before + (result.deaths ?? 0));
    if (stopped) return { end: ['Đã dừng. Chiêu đã xếp hàng có thể vẫn ra.'] };
    if (reason === 'over') return { next: true };
    if (reason === 'deaths') return { next: true };
    if (reason === 'dead') return { end: ['Nhân vật đã chết. Hãy hồi sinh rồi bắt đầu lại.'] };
    if (reason === 'lost') {
      chased(s, order.target);
      return { next: true };
    }
    if (reason === 'slow') return { end: [`Không hạ được ${order.name} trong ${FIGHT_MS / 60_000} phút.`, 'skipped'] };
    // Tự Đánh ended on its own: back in town after a death, the hunt goes on from there; anything else ends the run.
    if (result.sentToTown) return { next: true };
    return { end: [result.message] };
  }

  async function run(s) {
    let last = '';
    let repeats = 0;
    for (;;) {
      if (s.stopping) return ['Đã dừng.'];
      const { facts, step, message: unread } = await read(s);
      if (s.stopping) return ['Đã dừng.'];
      if (!step) return [unread];
      if (step.kind === 'done') return [`${assassinSummary(s.kills)} ${step.message}`, 'done'];
      if (step.kind === 'stop') {
        const before = s.kills ? `${assassinSummary(s.kills)} ` : '';
        return [`${before}${step.message}`, s.kills && step.outcome === 'skipped' ? 'done' : step.outcome];
      }
      const { state } = facts;
      const signature = JSON.stringify([step.kind, state.status, state.taken, state.reward, state.target, facts.sceneId, facts.channel, facts.letters]);
      repeats = step.kind !== 'hunt' && signature === last ? repeats + 1 : 0;
      last = signature;
      if (repeats >= SAME_STEP_LIMIT) return ['Bước vừa rồi không làm thay đổi Thích Khách. Đã dừng.'];

      if (step.kind === 'hunt') {
        const hunted = await hunt(s, facts);
        if (hunted.end) return hunted.end;
        continue;
      }
      if (step.kind === 'go' || step.kind === 'goEnd') {
        const npc = step.kind === 'go' ? facts.npc.accept : facts.npc.end;
        notify({ phase: 'walk', message: `Đang tới ${npc.name}…` });
        const walk = await trip(s, giverTrip(s.target, npc));
        if (walk.stopped) return ['Đã dừng. Nhân vật đứng lại ở ô hiện tại.'];
        if (s.stopping) return ['Đã dừng.'];
        if (!walk.arrived) return [walk.message];
        continue;
      }
      if (step.kind === 'extra') await useExtra();
      notify({ phase: { claim: 'claim', accept: 'talk', handin: 'talk', extra: 'extra' }[step.kind] });
      const result = await pageStep(s, { op: step.kind });
      if (result.stopped) return [result.message];
      if (s.stopping) return ['Đã dừng.'];
      if (result.skip) return [result.message, s.kills ? 'done' : 'skipped'];
      if (!result.done) return [result.message];
      if (step.kind === 'handin') {
        s.kills++;
        notify({ kills: s.kills });
      }
    }
  }

  // After a run that ended by itself, back to the channel it started on, if a hunt moved it.
  async function goHome(s, [message, outcome = 'stopped']) {
    if (s.stopping || s.home === null || outcome === 'stopped') return [message, outcome];
    s.townRefusals = 0;
    for (;;) {
      const facts = await look(s);
      if (!facts || facts.channel === s.home) return [message, outcome];
      notify({ phase: 'channel', message: `Đang về kênh ${s.home}…` });
      const moved = await changeChannel(s, facts, s.home);
      if (moved.done) return [message, outcome];
      if (!moved.again) return [`${message} ${moved.message}`, outcome];
    }
  }

  // The last run, for resume().
  let last = null;
  async function begun(earlier = null) {
    if (busy()) return;
    const s = {
      id: crypto.randomUUID(), stopping: false, target: null, page: null, settings: earlier?.settings ?? snap.settings, kills: earlier?.kills ?? 0, rerolls: earlier?.rerolls ?? 0,
      // Deaths, and walks to the target or sights of it lost, per target ID; the channel the run started on once a
      // hunt changes it; channel changes refused in Tương Dương, and failed openings of the Mật Lệnh, in a row; and how the player's Tự Đánh revives and Tự PK jumps.
      deaths: earlier?.deaths ?? new Map(), chases: earlier?.chases ?? new Map(), home: earlier?.home ?? null, townRefusals: 0, unopened: 0, training: null,
    };
    session = last = s;
    notify({ phase: 'starting', message: 'Đang kiểm tra game…', outcome: null, kills: s.kills });
    try {
      const { target, message } = await assassin.prepare();
      if (s.stopping) return finish(s, 'Đã hủy.');
      if (!target) return finish(s, message);
      s.target = target;
      // Deaths go as Tự Đánh's settings say, and the fight jumps as Tự PK's do.
      const [{ revive, walkBack }, { jumpToPlayers, pkJumpStyle }] = await Promise.all([loadTrainingSettings(storage), loadPkSettings(storage)]);
      s.training = { revive, townOnDeath: walkBack, jumpToPlayers, pkJumpStyle };
      const ended = await goHome(s, await run(s));
      finish(s, ...ended);
    } catch {
      if (s.page && s.target) await s.page.command(s.target, s.id, 'stop').catch(() => {});
      finish(s, 'Tab game đã thay đổi. Đã dừng.');
    }
  }

  return {
    snapshot: () => snap,
    // Returns a function that detaches the listener. Detaching never stops anything.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    busy,
    // Keeps the player's choices, normalized, and saves them.
    saveSettings(settings) {
      saved = true;
      notify({ settings: normalizeAssassinSettings(settings) });
      return storage.set({ [SETTINGS_KEY]: snap.settings });
    },
    // Runs with the saved choices.
    start: () => begun(),
    // Goes on with a run the connection cut off, from the game's own mission state. Its rerolls and deaths still count.
    resume: () => last && begun(last),
    // Stops the step running. A choice already sent can still go through.
    stop() {
      const s = session;
      if (!s || s.stopping) return;
      s.stopping = true;
      notify({ phase: 'stopping', message: 'Đang dừng…' });
    },
  };
}
