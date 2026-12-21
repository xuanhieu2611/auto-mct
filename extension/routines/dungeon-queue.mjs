import { dungeonById } from './dungeon.mjs';

// The Phó bản queue: the entries one Start runs, in order. The same phó bản can be in it any number of times, so a
// player can run one several times or alternate two. Each entry is { id, oneShot, untilUsedUp }: the phó bản, its own
// Một chiêu một quái choice, and Hết lượt, which runs it again and again until Truyền Tống's list says no attempt is
// left.

// The most entries a queue holds, so a stray run of clicks can't make it endless.
export const QUEUE_MAX = 20;

// A new entry for a phó bản: Một chiêu một quái as the phó bản's own default, and Hết lượt off.
export const queueEntry = dungeon => ({ id: dungeon.id, oneShot: dungeon.oneShot, untilUsedUp: false });

// The player's saved queue: known phó bản only, in order, at most QUEUE_MAX. A missing or malformed choice falls back
// to the entry's default.
export function normalizeDungeonQueue(raw) {
  const queue = [];
  for (const item of Array.isArray(raw) ? raw : []) {
    const dungeon = dungeonById(item?.id);
    if (!dungeon) continue;
    queue.push({
      id: dungeon.id,
      oneShot: typeof item.oneShot === 'boolean' ? item.oneShot : dungeon.oneShot,
      untilUsedUp: item.untilUsedUp === true,
    });
    if (queue.length === QUEUE_MAX) break;
  }
  return queue;
}

// The queue to show from what the account has saved: `dungeonQueue` once saved, else the Phó bản list an earlier
// version saved as `dungeonList` (each phó bản once, ticked or not), whose ticked phó bản become one entry each, in
// its order and with its one-shot choice. `migrated` says the queue came from that list, so it is saved once.
export function savedQueue({ dungeonQueue, dungeonList } = {}) {
  if (Array.isArray(dungeonQueue)) return { queue: normalizeDungeonQueue(dungeonQueue), migrated: false };
  if (!Array.isArray(dungeonList)) return { queue: [], migrated: false };
  const seen = new Set();
  const ticked = dungeonList.filter(item => {
    if (item?.on !== true || seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  return { queue: normalizeDungeonQueue(ticked.map(({ id, oneShot }) => ({ id, oneShot }))), migrated: true };
}

// The attempts Truyền Tống's list showed for a phó bản before a pass entered, as `used/max lần`, or null when the pass
// read none: it began inside the phó bản, or the count was malformed.
export function attemptCount(raw) {
  const { used, max } = raw ?? {};
  return Number.isSafeInteger(used) && Number.isSafeInteger(max) && used >= 0 && max > 0 && used <= max ? { used, max } : null;
}

// The count a Hết lượt entry's next pass must see go up before it enters again: the last one its passes read.
export const lastCount = passes => passes.findLast(pass => pass.count)?.count ?? null;

// What a queue entry does after a pass. `passes` are its passes so far, each { outcome, message, reason, count }: how
// the run ended (`done`, `skipped`, or `stopped`), its message, for a skip the entry's own reason, and the count read
// before entering. Returns { again: true } for another pass, or { again: false, outcome, message } for how the entry
// ended.
// Without Hết lượt, the one pass is the entry. With it, a pass that finished runs again, and the next pass's entry
// reads the count again: the entry ends `done` once the list says no attempt is left. Every pass after the first
// enters only if the count went up since the last one read, so a pass counts toward the limit only if the game
// counted it, and the entry never repeats without a count. A stop ends the entry and the queue; a skip before any
// pass finished leaves the entry skipped.
export function afterPass(dungeon, untilUsedUp, passes) {
  const last = passes.at(-1);
  const end = (outcome, message) => ({ again: false, outcome, message });
  if (!untilUsedUp || last.outcome === 'stopped') return end(last.outcome, last.message);
  const ran = passes.filter(pass => pass.outcome === 'done').length;
  const times = `Đã chạy ${dungeon.name} ${ran} lần.`;
  if (last.outcome === 'skipped') return ran ? end('done', `${times} ${last.reason ?? last.message}`) : end('skipped', last.message);
  // Only a pass begun inside the phó bản reads no count, and only the first pass can begin there.
  if (!last.count) return passes.length === 1 ? { again: true } : end('done', `${times} Không đọc được số lượt nên không chạy lại.`);
  const before = passes.slice(0, -1).findLast(pass => pass.count)?.count;
  if (before && (last.count.max !== before.max || last.count.used <= before.used)) {
    return end('done', `${times} Số lượt không tăng sau lần trước nên không chạy lại.`);
  }
  return { again: true };
}

// The queue line while it runs: the entry's place and phó bản, and for a Hết lượt entry its pass and, once read, the
// attempts the list showed before this pass entered.
export function queueProgress(queue, index, pass = 1, count = null) {
  const entry = queue[index];
  if (!entry) return '';
  const name = dungeonById(entry.id)?.name ?? entry.id;
  const head = `Phó bản ${index + 1}/${queue.length}: ${name}`;
  if (!entry.untilUsedUp) return head;
  return `${head} lần ${pass}${count ? ` (còn ${count.max - count.used} lượt)` : ''}`;
}

// The queue in a few words, for Hàng ngày: each entry's name, with Hết lượt marked.
export const queueLabel = queue => queue.map(({ id, untilUsedUp }) =>
  `${dungeonById(id)?.name ?? id}${untilUsedUp ? ' (hết lượt)' : ''}`).join(', ');

// The queue's last line once every entry ran.
export function queueSummary(results) {
  const count = outcome => results.filter(result => result.outcome === outcome).length;
  return `Đã chạy hết hàng chờ: ${count('done')} xong, ${count('skipped')} bỏ qua.`;
}
