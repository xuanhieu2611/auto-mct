import { RAISES } from './mission.mjs';

// Hàng ngày runs the steps the player turned on, one after another. Each step ends as one of:
// - done: it finished, such as every round of a mission or every entry of the phó bản queue.
// - skipped: there was nothing it could do now, such as an empty phó bản queue or a mission the character can't take, or it
//   ended normally without finishing, such as a mission round over 15 minutes.
// - stopped: it needs the player, such as an unexpected dialog, a death, or Dừng. This ends the chain.
export const continues = ({ outcome }) => outcome !== 'stopped';

// The player's choices, saved per account: which steps are on, by step ID, and Nhiệm vụ ngày's Tăng phần thưởng and
// Chỉ làm lần 10, 20. Anything missing or malformed is off.
export function normalizeDailySettings(raw, ids) {
  const settings = raw && typeof raw === 'object' ? raw : {};
  const on = settings.on && typeof settings.on === 'object' ? settings.on : {};
  return {
    on: Object.fromEntries(ids.map(id => [id, on[id] === true])),
    raise: RAISES.includes(settings.raise) ? settings.raise : 'off',
    skip: settings.skip === true,
  };
}

// How a mission run ended, from the session's last snapshot. A run that never reported an outcome stopped.
export function missionEnd({ outcome, message = '' } = {}) {
  return { outcome: ['done', 'skipped'].includes(outcome) ? outcome : 'stopped', message };
}

// How Nhận quà ended, from the session's last snapshot: done once it claimed a gift, skipped with none to claim.
export function giftEnd({ outcome, message = '' } = {}) {
  return { outcome: ['done', 'skipped'].includes(outcome) ? outcome : 'stopped', message };
}

// How Vận tiêu ended, from the session's last snapshot: done once it handed in an escort, skipped with nothing to do
// now, such as no turns left or no invitation from the bang chủ.
export function escortEnd({ outcome, message = '' } = {}) {
  return { outcome: ['done', 'skipped'].includes(outcome) ? outcome : 'stopped', message };
}

// How Thích Khách ended, from the session's last snapshot: done once it handed a mission in, skipped with nothing to do
// now, such as no turns left or the target offline.
export function assassinEnd({ outcome, message = '' } = {}) {
  return { outcome: ['done', 'skipped'].includes(outcome) ? outcome : 'stopped', message };
}

// How Liên Đấu 3vs3 ended, from the session's last snapshot: done after a match, skipped with nothing to do now, such
// as the arena closed or today's chân khí limit already reached.
export function arenaEnd({ outcome, message = '' } = {}) {
  return { outcome: ['done', 'skipped'].includes(outcome) ? outcome : 'stopped', message };
}

// How a phó bản queue of `count` entries ended: stopped if any of them stopped or the queue didn't reach its end, done
// if any ran, else skipped.
export function dungeonEnd({ results = [], message = '' } = {}, count) {
  if (!count) return { outcome: 'skipped', message: 'Hàng chờ phó bản đang trống.' };
  if (results.length < count || results.some(result => result.outcome === 'stopped')) return { outcome: 'stopped', message };
  return { outcome: results.some(result => result.outcome === 'done') ? 'done' : 'skipped', message };
}

// How the walk back to the training spot ended: done once Tự Đánh runs there.
export function trainEnd(result) {
  return result?.trained ? { outcome: 'done', message: result.message } : { outcome: 'stopped', message: result?.message ?? 'Tự Đánh chưa chạy.' };
}

// The chain's last line once every step ran: how many finished and were skipped, then what the last step said, such
// as where Tự Đánh now runs.
export function chainSummary(results) {
  const count = outcome => results.filter(result => result.outcome === outcome).length;
  return `Đã chạy hết Hàng ngày: ${count('done')} xong, ${count('skipped')} bỏ qua. ${results.at(-1)?.message ?? ''}`.trim();
}
