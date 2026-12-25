import { DUNGEONS } from '../routines/dungeon.mjs';
import {
  bossRound, BOSS_REFRESH_MS, BOSS_WINDOW_MS, nextOuting, nextSpot, outingHeldMessage, outingStartMessage, outingSupply,
  potionBuyList, rotationSpots, socSlot, SUPPLY_POLL_MS,
} from '../routines/outings.mjs';
import { runBossOuting } from './boss-outing.mjs';
import { createReturnTrip } from './return-trip.mjs';
import { runSocOuting } from './soc-outing.mjs';
import { entryFor, spotLabel } from '../routines/travel.mjs';
import { createWalkRetry } from './walk-retry.mjs';

// Known phó bản maps also block outings before the HUD appears (see docs/findings/pho-ban.md).
const dungeonScenes = new Set(DUNGEONS.flatMap(dungeon => dungeon.floors?.map(floor => floor.sceneId) ?? [dungeon.sceneId]));
for (const sceneId of [20033, 20194, 20195]) dungeonScenes.add(sceneId);
for (const [first, last] of [[20177, 20193], [20231, 20240]]) {
  for (let id = first; id <= last; id++) dungeonScenes.add(id);
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const stopped = 'Đã dừng chuyến phụ.';

// Watch the combat run's pinned document. Only an actual outing takes over character control.
// `socDone(key)` says whether a Sóc Báu slot is done for the account, and `markSocDone(key)` records it.
export function createTrainingOutings({ supplier, walker, teleport, runner, boss, channeler, combat, blocked, resume, onState, onBossList, afterDeath,
  socDone = () => false, markSocDone = () => {} }) {
  let watch = null;
  let outing = null;

  function cancel(job) {
    if (!job) return;
    job.cancelled = true;
    job.wake?.();
    job.trip?.stop();
  }
  function unwatch() {
    clearTimeout(watch?.timer);
    cancel(watch);
    watch = null;
  }
  function wait(s, ms) {
    if (s.cancelled) return;
    return new Promise(resolve => {
      s.wake = () => { clearTimeout(timer); s.wake = null; resolve(); };
      const timer = setTimeout(s.wake, ms);
    });
  }

  // One leased page operation. A walk the game halts or that is blocked goes on again, except a boss trip, whose time
  // is short.
  async function leg(s, adapter, settings, travel = false, sample) {
    const retry = createWalkRetry();
    for (;;) {
      const result = await onePage(s, adapter, settings, travel, sample);
      if (!travel || settings.bossTravel || s.cancelled || !result
        || !await retry.wait(result, message => s.show?.(message), () => s.cancelled)) return result;
      if (s.cancelled) return result;
    }
  }

  // Only travel can ask to retry a start that didn't act.
  async function onePage(s, adapter, settings, travel, sample) {
    const command = (name, args) => adapter.command(s.target, s.id, name, args);
    let pending = false;
    let result;
    try {
      for (let tries = 0; !s.cancelled; tries++) {
        pending = true;
        result = await command('start', settings);
        pending = result.active === true;
        if (!(travel && result.retry && !pending && tries < 19)) break;
        await pause(300);
      }
      while (pending && !s.cancelled) {
        if (sample && await sample(result)) break;
        await wait(s, 500);
        if (s.cancelled) break;
        result = await command('status');
        pending = result.active === true;
      }
      return result;
    } finally {
      const stopResult = pending ? await command('stop').catch(() => null) : result;
      if (pending && sample && (!stopResult || stopResult.active)) throw new Error('Could not stop the boss fight');
      if (!travel && (stopResult?.uncertain || (pending && !stopResult))) {
        s.stopMessage = `${stopped} Chưa xác nhận được kết quả. Hãy kiểm tra trong game.`;
      } else if (travel && (stopResult?.vipPending || result?.vipPending)) {
        s.stopMessage = `${stopped} Yêu cầu dịch chuyển đã gửi vẫn có thể hoàn tất.`;
      }
    }
  }

  // The way home after an errand. A floor with no way in on foot takes the return trip through its teleport NPC,
  // pinned to the outing's own page.
  async function goHome(s, home) {
    if (!entryFor(home.sceneId)) return leg(s, walker, { ...home, vipFlight: true, handOver: true }, true);
    s.trip = createReturnTrip({
      walker: { prepare: async () => ({ target: s.target }), command: (...args) => walker.command(...args) },
      teleport,
      onState: ({ phase, message }) => { if (phase !== 'off' && !s.cancelled) s.show(message); },
    });
    const result = await s.trip.start(home, { patient: true });
    // Says whether a teleport already sent went through.
    if (s.cancelled) s.stopMessage = result.message;
    return result;
  }

  async function readList(s) {
    const result = await leg(s, boss, { op: 'list' });
    if (!s.cancelled && result?.done) onBossList(result.rows);
    return result;
  }

  async function run(kind, { target, home, settings, schedule, slot, rules }) {
    const s = outing = { target, id: crypto.randomUUID(), cancelled: false };
    const show = s.show = message => onState({ kind, active: true, message });
    const lead = outingStartMessage(kind);
    let message = lead;
    let death;
    try {
      show(lead);
      await runner.stop();
      if (s.cancelled) return;
      if (runner.getState().phase !== 'off') {
        message = 'Chưa dừng được Tự Đánh. Không bắt đầu chuyến phụ.';
        return;
      }
      if (blocked()) {
        message = 'Một chức năng khác đang chạy. Không bắt đầu chuyến phụ.';
        return;
      }
      const rotating = kind === 'spot';
      const destination = rotating ? nextSpot(rules.spots, home) : home;
      if (rotating) {
        show(`${lead} ${spotLabel(destination)}`);
      } else if (kind === 'boss') {
        const roundAt = schedule.roundAt;
        schedule.huntedAt = roundAt;
        const result = await runBossOuting({ s, settings, roundAt, boss, channeler, walker, combat, leg, wait, readList, show });
        if (s.cancelled) return;
        message = result.message;
        if (result.death) { death = result.death; return; }
        if (!result.done) return;
        const reply = await readList(s);
        if (s.cancelled) return;
        if (!reply?.done && !reply?.unavailable) {
          message = reply?.message || 'Không đọc được danh sách boss.';
          return;
        }
        schedule.roundAt = bossRound(reply);
        schedule.refreshAt = Date.now() + BOSS_REFRESH_MS;
        show(`${message} Đang về chỗ luyện…`);
      } else if (kind === 'socBau') {
        const result = await runSocOuting({ s, settings, slot, boss, channeler, walker, combat, leg, wait, show });
        if (s.cancelled) return;
        message = result.message;
        // A death also ends the slot, so walk-back doesn't start the sweep over.
        if (result.done || result.death) markSocDone(slot.key);
        if (result.death) { death = result.death; return; }
        if (!result.done) return;
        show(`${message} Đang về chỗ luyện…`);
      } else {
        const { npcId, action } = outingSupply(kind, settings);
        const { origin, characterId } = target;
        const atNpc = await leg(s, walker, { origin, characterId, sceneId: 20002, sceneName: 'Tương Dương', npcId, vipFlight: true }, true);
        if (s.cancelled) return;
        message = atNpc.message;
        if (atNpc.arrived !== true) return;

        const supplied = await leg(s, supplier, action);
        if (s.cancelled) return;
        message = supplied.message;
        if (supplied.done !== true || supplied.uncertain === true || supplied.unstocked === true) return;
        show(`${message} Đang về chỗ luyện…`);
      }
      const arrived = rotating ? await leg(s, walker, { ...destination, vipFlight: true, handOver: true }, true) : await goHome(s, home);
      if (s.cancelled) return;
      if (arrived.arrived !== true) {
        message = rotating ? `Chưa đến được chỗ luyện mới. ${arrived.message}` : `${message} Chưa về được chỗ luyện. ${arrived.message}`;
        return;
      }
      const problem = await resume(settings, target, destination);
      if (rotating) message = problem || `Đã đổi chỗ luyện: ${spotLabel(destination)}.`;
      else if (problem) message = `${message} ${problem}`;
    } catch {
      message = 'Mất liên lạc trong chuyến phụ. Hãy kiểm tra trong game trước khi thử lại.';
    } finally {
      outing = null;
      onState({ kind, active: false, message: s.cancelled ? s.stopMessage ?? stopped : message ?? death?.message });
      if (death && !s.cancelled) await afterDeath(death);
    }
  }

  const canCheck = () => !outing && !watch?.intercepting && !blocked() && runner.getState().phase === 'on';
  function check(own, facts, suppliesOnly = false) {
    const { roundAt, huntedAt } = own.schedule;
    const bossDueMs = own.hunts && roundAt !== null && (huntedAt === null || roundAt > huntedAt + BOSS_WINDOW_MS) ? roundAt : null;
    const now = Date.now();
    const slot = own.socs ? socSlot(now) : null;
    const known = { ...facts, bossDueMs, socSlot: slot, socDone: !!slot && socDone(slot.key),
      liveInRange: own.liveInRange, emptySinceMs: own.emptySinceMs };
    let kind = nextOuting(known, own.rules, now);
    // Coming back to this floor waits for an approval nobody may be there to give, so training goes on instead.
    // Rotation never needs to come back.
    if (kind && kind !== 'spot' && entryFor(own.home.sceneId)?.approval) {
      if (own.heldKind !== kind) onState({ kind, active: false, message: outingHeldMessage(kind, own.home) });
      own.heldKind = kind;
      const { spotRotation, spots } = own.rules;
      kind = nextOuting(known, { spotRotation, spots }, now);
    }
    if (!kind || (suppliesOnly && kind !== 'repair' && kind !== 'potions')) return false;
    own.slot = slot;
    unwatch();
    void run(kind, own);
    return true;
  }

  function observe({ liveInRange, intercepting }) {
    const own = watch;
    if (!own) return;
    own.intercepting = intercepting === true;
    if (!own.rotates) return;
    own.liveInRange = canCheck() ? liveInRange : null;
    if (Number.isInteger(own.liveInRange) && own.liveInRange < 2) {
      own.emptySinceMs ??= Date.now();
      // Supply and timed outings have priority. If enabled, decide from the next poll instead.
      if (!own.readSupplies && !own.hunts && !own.socs) check(own, {});
    } else {
      own.emptySinceMs = null;
    }
  }

  return {
    watch(target, home, settings, initial, schedule) {
      unwatch();
      if (!home || settings.map) return;
      const names = settings.potions?.enabled === true ? potionBuyList(settings.potions).map(({ name }) => name) : [];
      const readSupplies = !!supplier && (settings.repair === true || names.length > 0);
      // Rotation never pays: a floor entered only through a teleport NPC counts only while training is already on it.
      const spots = rotationSpots(settings, target).filter(({ sceneId }) => sceneId === home.sceneId || !entryFor(sceneId));
      const rotates = spots.length >= 2 && !dungeonScenes.has(home.sceneId);
      const hunts = !!(boss && channeler && combat && settings.bossHunt?.enabled && !dungeonScenes.has(home.sceneId));
      const socs = !!(boss && channeler && combat && settings.socBau === true && !dungeonScenes.has(home.sceneId));
      if (!readSupplies && !rotates && !hunts && !socs) return;
      const id = crypto.randomUUID();
      const own = watch = { id, target, home, settings, schedule, hunts, socs,
        rules: { ...settings, spots, spotRotation: rotates, socBau: socs }, rotates, readSupplies };
      observe(initial);
      if (!readSupplies && !hunts && !socs) return;
      async function poll() {
        try {
          if (!canCheck()) return;
          const facts = readSupplies ? await supplier.command(target, id, 'read', { names }).catch(() => null) : { done: true };
          if (own.cancelled || !canCheck() || !facts?.done || facts.inDungeon || facts.dead
            || (facts.sceneId ?? home.sceneId) !== home.sceneId || dungeonScenes.has(home.sceneId)) return;
          if (hunts || socs) {
            if (readSupplies && check(own, facts, true)) return;
            const here = await boss.command(target, id, 'inspect').catch(() => null);
            if (own.cancelled || !canCheck() || !here?.done || here.dead || here.inDungeon || here.sceneId !== home.sceneId) return;
            const now = Date.now();
            if (hunts && (schedule.roundAt === null ? now >= schedule.refreshAt : now > schedule.roundAt + BOSS_WINDOW_MS)) {
              const reply = await readList(own).catch(() => null);
              if (own.cancelled) return;
              schedule.roundAt = bossRound(reply);
              schedule.refreshAt = Date.now() + BOSS_REFRESH_MS;
            }
          }
          if (!own.cancelled && canCheck()) check(own, facts);
        } finally {
          if (watch === own) own.timer = setTimeout(poll, SUPPLY_POLL_MS);
        }
      }
      if (hunts && schedule.refreshAt === 0 && canCheck()) void poll();
      else own.timer = setTimeout(poll, SUPPLY_POLL_MS);
    },
    observe,
    unwatch,
    readList,
    cancel,
    stop() {
      unwatch();
      cancel(outing);
    },
  };
}
