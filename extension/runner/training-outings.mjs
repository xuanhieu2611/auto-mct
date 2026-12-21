import { DUNGEONS } from '../routines/dungeon.mjs';
import {
  bossRound, BOSS_REFRESH_MS, BOSS_WINDOW_MS, nextOuting, nextSpot, outingStartMessage, outingSupply,
  potionBuyList, rotationSpots, SUPPLY_POLL_MS,
} from '../routines/outings.mjs';
import { runBossOuting } from './boss-outing.mjs';
import { spotLabel } from '../routines/travel.mjs';

// Known phó bản maps also block outings before the HUD appears (see docs/findings/pho-ban.md).
const dungeonScenes = new Set(DUNGEONS.flatMap(dungeon => dungeon.floors?.map(floor => floor.sceneId) ?? [dungeon.sceneId]));
for (const sceneId of [20033, 20194, 20195]) dungeonScenes.add(sceneId);
for (const [first, last] of [[20177, 20193], [20231, 20240]]) {
  for (let id = first; id <= last; id++) dungeonScenes.add(id);
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const stopped = 'Đã dừng chuyến phụ.';

// Watch the combat run's pinned document. Only an actual outing takes over character control.
export function createTrainingOutings({ supplier, walker, runner, boss, channeler, combat, blocked, resume, onState, onBossList, afterDeath }) {
  let watch = null;
  let outing = null;

  function cancel(job) {
    if (!job) return;
    job.cancelled = true;
    job.wake?.();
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

  // One leased page operation. Only travel can ask to retry a start that didn't act.
  async function leg(s, adapter, settings, travel = false, sample) {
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

  async function readList(s) {
    const result = await leg(s, boss, { op: 'list' });
    if (!s.cancelled && result?.done) onBossList(result.rows);
    return result;
  }

  async function run(kind, { target, home, settings, schedule }) {
    const s = outing = { target, id: crypto.randomUUID(), cancelled: false };
    const show = message => onState({ kind, active: true, message });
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
      const destination = rotating ? nextSpot(rotationSpots(settings, target), home) : home;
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
      const arrived = await leg(s, walker, { ...destination, vipFlight: true }, true);
      if (s.cancelled) return;
      if (arrived.arrived !== true) {
        message = rotating ? `Chưa đến được chỗ luyện mới. ${arrived.message}` : `${message} Chưa về được chỗ luyện. ${arrived.message}`;
        return;
      }
      const problem = await resume(settings, target, rotating ? destination : null);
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

  const canCheck = () => !outing && !blocked() && runner.getState().phase === 'on';
  function check(own, facts, suppliesOnly = false) {
    const { roundAt, huntedAt } = own.schedule;
    const bossDueMs = own.hunts && roundAt !== null && (huntedAt === null || roundAt > huntedAt + BOSS_WINDOW_MS) ? roundAt : null;
    const kind = nextOuting({ ...facts, bossDueMs, liveInRange: own.liveInRange, emptySinceMs: own.emptySinceMs }, own.rules, Date.now());
    if (!kind || (suppliesOnly && kind !== 'repair' && kind !== 'potions')) return false;
    unwatch();
    void run(kind, own);
    return true;
  }

  function observe({ liveInRange }) {
    const own = watch;
    if (!own?.rotates) return;
    own.liveInRange = canCheck() ? liveInRange : null;
    if (Number.isInteger(own.liveInRange) && own.liveInRange < 2) {
      own.emptySinceMs ??= Date.now();
      // Supply outings have priority. If enabled, decide from the next supply poll instead.
      if (!own.readSupplies && !own.hunts) check(own, {});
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
      const spots = rotationSpots(settings, target);
      const rotates = spots.length >= 2 && !dungeonScenes.has(home.sceneId);
      const hunts = !!(boss && channeler && combat && settings.bossHunt?.enabled && !dungeonScenes.has(home.sceneId));
      if (!readSupplies && !rotates && !hunts) return;
      const id = crypto.randomUUID();
      const own = watch = { id, target, home, settings, schedule, hunts,
        rules: { ...settings, spots, spotRotation: rotates }, rotates, readSupplies };
      observe(initial);
      if (!readSupplies && !hunts) return;
      async function poll() {
        try {
          if (!canCheck()) return;
          const facts = readSupplies ? await supplier.command(target, id, 'read', { names }).catch(() => null) : { done: true };
          if (own.cancelled || !canCheck() || !facts?.done || facts.inDungeon || facts.dead
            || (facts.sceneId ?? home.sceneId) !== home.sceneId || dungeonScenes.has(home.sceneId)) return;
          if (hunts) {
            if (readSupplies && check(own, facts, true)) return;
            const here = await boss.command(target, id, 'inspect').catch(() => null);
            if (own.cancelled || !canCheck() || !here?.done || here.dead || here.inDungeon || here.sceneId !== home.sceneId) return;
            const now = Date.now();
            if (schedule.roundAt === null ? now >= schedule.refreshAt : now > schedule.roundAt + BOSS_WINDOW_MS) {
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
