import { dungeonById } from '../routines/dungeon.mjs';
import { normalizeDungeonQueue, savedQueue } from '../routines/dungeon-queue.mjs';
import { createDungeonRun } from './dungeon-run.mjs';

// Where the player's Phó bản queue is saved, in the account's own `storage.local`, and where an earlier version saved
// its list, which becomes the queue once.
const QUEUE_KEY = 'dungeonQueue';
const OLD_LIST_KEY = 'dungeonList';

// One account's Phó bản, apart from any panel. It owns the player's saved queue (`list` in the snapshot), the run with
// its phase, progress, message, and the progress of the queue it runs (`queue`, `index`, `pass`, `count`, `results`),
// which phó bản is running and the settings it started with, and the developer map check with its facts. A panel
// renders `snapshot()` and hears of changes through `subscribe`; with none attached, the run goes on all the same.
// `prober` reads the map and handles ordered preflight; the other adapters are dungeon-run.mjs's. `storage` keeps the queue.
export function createDungeonSession({ fighter, walker, leaver, prober, crosser, entrant, mazeReward, storage }) {
  const listeners = new Set();
  let snap;
  const notify = patch => {
    snap = { ...snap, ...patch };
    for (const listener of listeners) listener(snap);
  };
  // The phó bản running, or the last one that ran, comes from the run's list.
  const runner = createDungeonRun({
    fighter, walker, leaver, prober, crosser, entrant, mazeReward,
    onState: ({ phase, message, progress, queue, index, pass, count, results }) => notify({
      phase, message, progress, queue, index, pass, count, results, dungeonId: queue[index]?.id ?? null, oneShot: queue[index]?.oneShot ?? null,
    }),
  });
  snap = {
    ...runner.getState(), dungeonId: null, loot: null, oneShot: null, bossSpacing: null, revive: null, checking: false, facts: null,
    list: [],
  };
  const busy = () => snap.checking || runner.getState().phase !== 'off';
  // The saved queue arrives once read. A queue saved before then wins. An earlier version's list becomes the queue and
  // is saved as one, so it is migrated only once.
  let saved = false;
  void Promise.resolve().then(() => storage.get([QUEUE_KEY, OLD_LIST_KEY])).then(stored => {
    if (saved) return;
    const { queue, migrated } = savedQueue({ dungeonQueue: stored?.[QUEUE_KEY], dungeonList: stored?.[OLD_LIST_KEY] });
    notify({ list: queue });
    if (migrated) return storage.set({ [QUEUE_KEY]: queue });
  }).catch(() => {});

  // Several phó bản in order, each entry `{ dungeon, oneShot, untilUsedUp }`, with one loot filter, spacing, and revive
  // choice.
  function startList(entries, loot, bossSpacing = false, revive = false) {
    if (busy()) return;
    if (!entries.length) {
      notify({ message: 'Hàng chờ đang trống. Hãy thêm ít nhất một phó bản.' });
      return;
    }
    if (loot === undefined) {
      notify({ message: 'Kiểm tra cài đặt Nhặt đồ trong Tự Đánh trước.' });
      return;
    }
    notify({ loot, bossSpacing, revive, facts: null });
    return runner.startList(entries, loot, bossSpacing, revive);
  }

  return {
    snapshot: () => snap,
    // Returns a function that detaches the listener. Detaching never stops anything.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    // A run or a map check controls the character.
    busy,
    // Keeps the player's queue, normalized, for the next panel to attach and saves it. Not while it runs.
    saveList(list) {
      if (busy()) return;
      saved = true;
      notify({ list: normalizeDungeonQueue(list) });
      return storage.set({ [QUEUE_KEY]: snap.list });
    },
    // One phó bản. `loot` is the Tự Đánh pickup filter, null with Nhặt đồ off, or undefined while it can't start.
    start: (dungeon, loot, oneShot = dungeon.oneShot, bossSpacing = false, revive = false) =>
      startList([{ dungeon, oneShot }], loot, bossSpacing, revive),
    startList,
    // The saved queue, as the panel's Bắt đầu and Hàng ngày's Phó bản step run it.
    startQueue: (loot, bossSpacing = false, revive = false) => startList(
      snap.list.map(({ id, oneShot, untilUsedUp }) => ({ dungeon: dungeonById(id), oneShot, untilUsedUp })), loot, bossSpacing, revive,
    ),
    stop: () => runner.stop(),
    // Reads the map without acting on it. The status line, in English, is for the developer view.
    async check() {
      if (busy()) return;
      notify({ checking: true, facts: null, message: 'Reading the map…' });
      let message;
      let facts = null;
      try {
        const prepared = await prober.prepare();
        if (!prepared.target) message = prepared.message;
        else {
          const result = await prober.command(prepared.target, '', 'read');
          message = result.message;
          facts = result.facts ?? null;
        }
      } catch {
        message = 'Could not read the map in this game tab.';
      }
      notify({ checking: false, message, facts });
    },
  };
}
