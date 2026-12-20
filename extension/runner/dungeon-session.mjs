import { normalizeDungeonList } from '../routines/dungeon.mjs';
import { createDungeonRun } from './dungeon-run.mjs';

// Where the player's Phó bản list is saved, in the account's own `storage.local`.
const LIST_KEY = 'dungeonList';

// One account's Phó bản, apart from any panel. It owns the player's saved list, the run with its phase, progress,
// message, and its list's progress, which phó bản is running and the settings it started with, and the developer map
// check with its facts. A panel renders `snapshot()` and hears of changes through `subscribe`; with none attached,
// the run goes on all the same.
// `prober` is the read-only map check; the other adapters are dungeon-run.mjs's. `storage` keeps the list.
export function createDungeonSession({ fighter, walker, leaver, prober, crosser, entrant, storage }) {
  const listeners = new Set();
  let snap;
  const notify = patch => {
    snap = { ...snap, ...patch };
    for (const listener of listeners) listener(snap);
  };
  // The phó bản running, or the last one that ran, comes from the run's list.
  const runner = createDungeonRun({
    fighter, walker, leaver, prober, crosser, entrant,
    onState: ({ phase, message, progress, queue, index, results }) => notify({
      phase, message, progress, queue, index, results, dungeonId: queue[index]?.id ?? null, oneShot: queue[index]?.oneShot ?? null,
    }),
  });
  snap = {
    ...runner.getState(), dungeonId: null, loot: null, oneShot: null, bossSpacing: null, revive: null, checking: false, facts: null,
    list: normalizeDungeonList(),
  };
  const busy = () => snap.checking || runner.getState().phase !== 'off';
  // The saved list arrives once read. A list saved before then wins.
  let saved = false;
  void Promise.resolve().then(() => storage.get(LIST_KEY)).then(({ [LIST_KEY]: list }) => {
    if (!saved) notify({ list: normalizeDungeonList(list) });
  }, () => {});

  // Several phó bản in order, each entry `{ dungeon, oneShot }`, with one loot filter, spacing, and revive choice.
  function startList(entries, loot, bossSpacing = false, revive = false) {
    if (busy()) return;
    if (!entries.length) {
      notify({ message: 'Hãy chọn ít nhất một phó bản.' });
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
    // Keeps the player's list, normalized, for the next panel to attach and saves it.
    saveList(list) {
      saved = true;
      notify({ list: normalizeDungeonList(list) });
      return storage.set({ [LIST_KEY]: snap.list });
    },
    // One phó bản. `loot` is the Tự Đánh pickup filter, null with Nhặt đồ off, or undefined while it can't start.
    start: (dungeon, loot, oneShot = dungeon.oneShot, bossSpacing = false, revive = false) =>
      startList([{ dungeon, oneShot }], loot, bossSpacing, revive),
    startList,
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
