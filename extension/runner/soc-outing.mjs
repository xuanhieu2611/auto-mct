import {
  bossChannels, BOSS_LOOT_IDLE_MS, BOSS_LOOT_MAX_MS, SOC_FIGHT_MS, SOC_LOOK_MS, SOC_NAME, SOC_SCENE, SOC_SETTLE_MS,
} from '../routines/outings.mjs';

const LOOK_POLL_MS = 500;
// The Flash bot takes Sóc Báu leaving sight for 0.7 s as its end, then loots.
const GONE_MS = 700;

// Owns the channel sweep only. The training outing owns cancellation, the return walk, resuming, and the done key.
export async function runSocOuting({ s, settings, slot, boss, channeler, walker, combat, leg, wait, show }) {
  const { target } = s;
  const inspect = () => boss.command(target, s.id, 'inspect', { sceneId: SOC_SCENE, name: SOC_NAME, radius: 99 });
  const initial = await inspect();
  if (s.cancelled) return {};
  if (!initial.done || initial.dead || initial.inDungeon) return { message: initial.message || 'Không thể săn Sóc Báu ở đây.' };
  const homeChannel = initial.current;
  if (!bossChannels(homeChannel, []).length) return { message: 'Chưa đọc được kênh hiện tại.' };
  const listed = await leg(s, channeler, { op: 'list' });
  if (s.cancelled) return {};
  if (!listed.done && !listed.unavailable) return { message: listed.message };
  const channels = bossChannels(homeChannel, listed.channels);
  const switchTo = channel => leg(s, channeler, { op: 'change', channel });
  const loot = settings.bossLoot ?? settings.loot ?? { categories: ['money', 'equip', 'task', 'drug', 'material', 'other'] };
  let kills = 0;
  let visited = 0;
  let death;

  // One channel, already switched to: reach Tương Dương, look for Sóc Báu, fight it, and loot.
  async function visit(channel, label) {
    const moved = here => !here.done || here.dead || here.inDungeon || here.current !== channel;
    const changed = here => here.message || 'Nhân vật hoặc bản đồ đã thay đổi khi săn Sóc Báu.';
    let here = await inspect();
    if (s.cancelled) return {};
    if (moved(here)) return { message: changed(here) };
    if (here.sceneId !== SOC_SCENE) {
      // The repair NPC is a known spot in town, so free VIP flight can land there.
      const walked = await leg(s, walker, {
        origin: target.origin, characterId: target.characterId, sceneId: SOC_SCENE, sceneName: 'Tương Dương', npcId: 1638, vipFlight: true,
      }, true);
      if (s.cancelled) return {};
      if (!walked.arrived) return { message: `Chưa đến được Tương Dương. ${walked.message}` };
    }
    if (Date.now() < slot.startAt) {
      show(`${label}. Chờ tới ${slot.hour}:00.`);
      await wait(s, slot.startAt - Date.now());
      if (s.cancelled) return {};
    }
    await wait(s, SOC_SETTLE_MS);
    if (s.cancelled) return {};
    here = await inspect();
    const lookUntil = Date.now() + SOC_LOOK_MS;
    for (;;) {
      if (s.cancelled) return {};
      if (moved(here) || here.sceneId !== SOC_SCENE) return { message: changed(here) };
      if (here.quarry || Date.now() >= lookUntil) break;
      await wait(s, LOOK_POLL_MS);
      if (s.cancelled) return {};
      here = await inspect();
    }
    if (!here.quarry) {
      show(`${label}. Không thấy Sóc Báu.`);
      return { next: true };
    }

    show(`${label}. Đang đánh Sóc Báu…`);
    const fightAt = Date.now();
    let downAt = null;
    let goneAt = null;
    let outcome;
    let fault;
    const fought = await leg(s, combat, {
      targetMode: 'monsters', wholeMap: false, range: 99, quarry: here.quarry,
      revive: settings.revive, townOnDeath: settings.townOnDeath, loot,
    }, false, async status => {
      if (status.dead) {
        if (status.deathWaiting || (!settings.revive && !settings.townOnDeath)) {
          fault = 'Nhân vật đã chết. Đã dừng săn Sóc Báu.';
          return true;
        }
        return false; // Let Tự Đánh handle its normal revive / Về thành prompt.
      }
      const now = Date.now();
      if (downAt === null) {
        if (status.quarryDead) {
          downAt = now;
          kills++;
        } else if (status.quarryPresent === false) {
          goneAt ??= now;
          if (now - goneAt >= GONE_MS) downAt = now;
        } else {
          goneAt = null;
        }
      }
      if (downAt === null) {
        if (now - fightAt < SOC_FIGHT_MS) return false;
        show(`${label}. Bỏ qua: chưa hạ được sau 150 giây.`);
        outcome = 'slow';
        return true;
      }
      if (now - downAt >= BOSS_LOOT_MAX_MS
        || (!status.looting && Math.min(now - downAt, status.lootIdleMs ?? Infinity) >= BOSS_LOOT_IDLE_MS)) {
        outcome = 'done';
        return true;
      }
      return false;
    });
    if (s.cancelled) return {};
    if (fought.sentToTown) return { death: fought };
    return outcome ? { next: true } : { message: fault || fought.message };
  }

  // Resolves with why the sweep failed, if it did.
  async function sweep() {
    for (const [index, channel] of channels.entries()) {
      if (s.cancelled) return {};
      if (Date.now() >= slot.endAt) break;
      const label = `Sóc Báu: kênh ${index + 1}/${channels.length}`;
      show(label);
      if (channel !== homeChannel) {
        const changed = await switchTo(channel);
        if (s.cancelled) return {};
        if (!changed.done) {
          if (changed.refused) { show(`${label}. ${changed.message}`); continue; }
          return { message: changed.message };
        }
      }
      const result = await visit(channel, label);
      if (s.cancelled) return {};
      if (result.death) { death = result.death; break; }
      if (!result.next) return { message: result.message };
      visited++;
    }
    return {};
  }

  const { message: failure } = await sweep();
  if (s.cancelled) return {};
  if (death) return { death };
  // After a failure too, since training goes on from there.
  const home = await switchTo(homeChannel);
  if (s.cancelled) return {};
  if (failure || !home.done) {
    return { message: [failure, !home.done && `Chưa về được kênh luyện. ${home.message}`].filter(Boolean).join(' ') };
  }
  return { done: true, message: `Đã săn Sóc Báu: hạ ${kills} con, qua ${visited}/${channels.length} kênh.` };
}
