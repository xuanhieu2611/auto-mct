import {
  bossChannels, bossChoice, bossLeave, bossName, BOSS_WINDOW_MS, BOSS_LOOT_IDLE_MS, BOSS_LOOT_MAX_MS,
} from '../routines/outings.mjs';

const LIST_POLL_MS = 5000;
const leaveText = {
  crowd: 'Bỏ qua: có ít nhất 5 người chơi ở gần.',
  other: 'Bỏ qua: boss đã bị người khác hạ.',
  missing: 'Bỏ qua: boss chưa xuất hiện.',
};

// Owns the channel sweep only. The training outing owns cancellation, the return walk, and resuming.
export async function runBossOuting({ s, settings, roundAt, boss, channeler, walker, combat, leg, wait, readList, show }) {
  const { target } = s;
  const inspect = row => boss.command(target, s.id, 'inspect', row && { sceneId: row.sceneId, name: row.name, x: row.x, y: row.y });
  const initial = await inspect();
  if (s.cancelled) return {};
  if (!initial.done || initial.dead || initial.inDungeon) return { message: initial.message || 'Không thể săn Boss thế giới ở đây.' };
  const homeChannel = initial.current;
  if (!bossChannels(homeChannel, []).length) return { message: 'Chưa đọc được kênh hiện tại.' };
  const listed = await leg(s, channeler, { op: 'list' });
  if (s.cancelled) return {};
  if (!listed.done && !listed.unavailable) return { message: listed.message };
  const switchTo = channel => leg(s, channeler, { op: 'change', channel });
  const names = settings.bossHunt.names.map(bossName);
  let kills = 0;
  let crowds = 0;
  let death;

  async function visit(row, reply, channel) {
    const label = `Boss thế giới: ${row.name} ở ${row.map || row.sceneId} (kênh ${channel})`;
    show(label);
    const reportSkip = reason => {
      if (reason === 'crowd') crowds++;
      show(`${label}. ${leaveText[reason]}`);
    };
    const walked = await leg(s, walker, {
      origin: target.origin, characterId: target.characterId, sceneId: row.sceneId, sceneName: row.map,
      tx: row.x, ty: row.y, vipFlight: true, bossTravel: true,
    }, true);
    if (s.cancelled) return {};
    if (!walked.arrived) {
      if (!walked.blocked && !walked.timedOut) return { message: walked.message };
      show(`${label}. Bỏ qua: ${walked.message}`);
      return { next: reply };
    }
    const killerBeforeSpawn = Date.now() < roundAt ? row.killer : '';
    let appeared = row.percent > 0;
    let listAt = reply.readAt;
    let fresh = reply;
    let ap;
    const refresh = async () => {
      listAt = Date.now();
      const result = await readList(s);
      if (result?.done) fresh = result;
      else if (!s.cancelled && !result?.unavailable) return result?.message || 'Không đọc được danh sách boss.';
    };
    const currentRow = () => fresh.rows.find(item => item.id === row.id);
    function killedByOther(here, seenAlive) {
      const reported = currentRow();
      return reported?.percent === 0 && !!bossName(reported.killer) && fresh.readAt >= roundAt
        && (seenAlive || reported.killer !== killerBeforeSpawn)
        && (reported.killerId > 0 ? reported.killerId !== target.characterId
          : !!bossName(here.characterName) && bossName(reported.killer) !== bossName(here.characterName));
    }
    while (!s.cancelled) {
      ap = await inspect(row);
      if (s.cancelled) return {};
      if (!ap.done || ap.dead || ap.inDungeon || ap.sceneId !== row.sceneId || ap.current !== channel) {
        return { message: ap.message || 'Nhân vật hoặc bản đồ đã thay đổi khi săn Boss thế giới.' };
      }
      let reason = bossLeave({ players: ap.players, appeared: !!ap.quarry, now: Date.now(), roundAt });
      if (!reason && (Date.now() - listAt >= LIST_POLL_MS || (ap.quarry && currentRow()?.percent === 0))) {
        const problem = await refresh();
        if (s.cancelled) return {};
        if (problem) return { message: problem };
      }
      reason ??= bossLeave({ killedByOther: !ap.quarry && killedByOther(ap, appeared), appeared: !!ap.quarry, now: Date.now(), roundAt });
      if (reason) {
        reportSkip(reason);
        return { next: fresh };
      }
      if (ap.quarry) break;
      appeared ||= currentRow()?.percent > 0;
      await wait(s, 500);
    }
    if (s.cancelled) return {};

    let downAt = null;
    let missingAt = null;
    let outcome;
    let fault;
    const fought = await leg(s, combat, {
      targetMode: 'monsters', range: 20, quarry: ap.quarry, revive: settings.revive, townOnDeath: settings.townOnDeath,
      loot: settings.bossLoot ?? settings.loot ?? { categories: ['money', 'equip', 'task', 'drug', 'material', 'other'] },
    }, false, async status => {
      if (status.dead) {
        if (status.deathWaiting || (!settings.revive && !settings.townOnDeath)) {
          fault = 'Nhân vật đã chết. Đã dừng săn Boss thế giới.';
          return true;
        }
        return false; // Let Tự Đánh handle its normal revive / Về thành prompt.
      }
      const now = Date.now();
      downAt ??= status.quarryDead ? now : null;
      const here = await inspect(row);
      if (s.cancelled) return true;
      if (here.dead || here.retry) return false;
      if (!here.done || here.inDungeon || here.sceneId !== row.sceneId || here.current !== channel) {
        fault = here.message || 'Không còn ở đúng bản đồ hoặc kênh săn Boss thế giới.';
        return true;
      }
      let reason = bossLeave({ players: here.players, appeared: true });
      if (!reason && (downAt === null ? now - listAt >= LIST_POLL_MS : downAt === now)) {
        fault = await refresh();
        if (fault || s.cancelled) return true;
        reason = bossLeave({ killedByOther: killedByOther(ap, true), appeared: true });
      }
      if (reason) {
        reportSkip(reason);
        outcome = 'skip';
        return true;
      }
      if (downAt !== null && (now - downAt >= BOSS_LOOT_MAX_MS
        || (!status.looting && Math.min(now - downAt, status.lootIdleMs ?? Infinity) >= BOSS_LOOT_IDLE_MS))) {
        kills++;
        outcome = 'kill';
        return true;
      }
      missingAt = status.quarryPresent === false && downAt === null ? missingAt ?? now : null;
      if (missingAt !== null && now - missingAt >= 2 * LIST_POLL_MS) {
        // An actor that has left view is not necessarily dead. Don't chase a different monster.
        fault = 'Chưa xác nhận được kết quả đánh Boss thế giới.';
        return true;
      }
      return false;
    });
    if (s.cancelled) return {};
    if (fought.sentToTown) return { death: fought };
    return outcome ? { next: fresh } : { message: fault || fought.message };
  }

  // Resolves with why the sweep failed, if it did.
  async function sweep() {
    for (const channel of bossChannels(homeChannel, listed.channels)) {
      if (s.cancelled) return {};
      if (channel !== homeChannel) {
        const changed = await switchTo(channel);
        if (s.cancelled) return {};
        if (!changed.done) {
          if (changed.refused) { show(changed.message); continue; }
          return { message: changed.message };
        }
      }
      let reply = await readList(s);
      if (s.cancelled) return {};
      if (!reply?.done) return { message: reply?.message || 'Không đọc được danh sách boss.' };
      const done = new Set();
      let row;
      while (!s.cancelled && (row = bossChoice(reply.rows, names, done, Date.now() <= roundAt + BOSS_WINDOW_MS))) {
        const result = await visit(row, reply, channel);
        if (s.cancelled) return {};
        if (result.death) { death = result.death; break; }
        if (!result.next) return { message: result.message };
        done.add(row.id);
        // Refresh before choosing again; the next boss's HP may have changed during the fight.
        if (!bossChoice(result.next.rows, names, done)) break;
        reply = await readList(s);
        if (s.cancelled) return {};
        if (!reply?.done) return { message: reply?.message || 'Không đọc được danh sách boss.' };
      }
      if (death) break;
    }
    return {};
  }

  const { message: failure } = await sweep();
  if (s.cancelled) return {};
  // After a failure too, since training goes on from there.
  const home = await switchTo(homeChannel);
  if (s.cancelled) return {};
  if (failure || !home.done) {
    return { message: [failure, !home.done && `Chưa về được kênh luyện. ${home.message}`].filter(Boolean).join(' ') };
  }
  const summary = `Đã săn Boss thế giới: hạ ${kills} boss.${crowds ? ` Bỏ qua ${crowds} boss vì đông người chơi.` : ''}`;
  return death ? { death } : { done: true, message: summary };
}
