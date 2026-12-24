import { dungeonById } from '../routines/dungeon.mjs';
import { normalizeDungeonQueue, savedQueue } from '../routines/dungeon-queue.mjs';
import { createDungeonRun } from './dungeon-run.mjs';

// Where the player's Phó bản queue and switches are saved, in the account's own `storage.local`, and where an earlier
// version saved its list, which becomes the queue once.
const QUEUE_KEY = 'dungeonQueue';
const SETTINGS_KEY = 'dungeonSettings';
const OLD_LIST_KEY = 'dungeonList';

// The queue-wide switches: Giữ khoảng cách với boss, off unless on, and Hồi sinh tại chỗ, on unless off.
export function normalizeDungeonSettings(raw) {
  const settings = raw && typeof raw === 'object' ? raw : {};
  return { bossSpacing: settings.bossSpacing === true, revive: settings.revive !== false };
}

// One account's Phó bản, apart from any panel. It owns the player's saved queue (`list` in the snapshot) and switches
// (`settings`: { bossSpacing, revive }), the run with
// its phase, progress, message, and the progress of the queue it runs (`queue`, `index`, `pass`, `count`, `results`),
// which phó bản is running and the settings it started with, and the developer map check with its facts. A panel
// renders `snapshot()` and hears of changes through `subscribe`; with none attached, the run goes on all the same.
// `prober` reads the map and handles ordered preflight; the other adapters are dungeon-run.mjs's. `storage` keeps the
// queue and switches.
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
    list: [], settings: normalizeDungeonSettings(null),
  };
  const busy = () => snap.checking || runner.getState().phase !== 'off';
  // The saved queue and switches arrive once read. Ones saved before then win. An earlier version's list becomes the
  // queue and is saved as one, so it is migrated only once.
  let savedList = false;
  let savedSettings = false;
  void Promise.resolve().then(() => storage.get([QUEUE_KEY, OLD_LIST_KEY, SETTINGS_KEY])).then(stored => {
    if (!savedSettings) notify({ settings: normalizeDungeonSettings(stored?.[SETTINGS_KEY]) });
    if (savedList) return;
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
      savedList = true;
      notify({ list: normalizeDungeonQueue(list) });
      return storage.set({ [QUEUE_KEY]: snap.list });
    },
    // Keeps the player's switches, normalized, for the next panel to attach and the next queue, and saves them.
    saveSettings(settings) {
      savedSettings = true;
      notify({ settings: normalizeDungeonSettings(settings) });
      return storage.set({ [SETTINGS_KEY]: snap.settings });
    },
    // One phó bản. `loot` is the Tự Đánh pickup filter, null with Nhặt đồ off, or undefined while it can't start.
    start: (dungeon, loot, oneShot = true, bossSpacing = false, revive = false) =>
      startList([{ dungeon, oneShot }], loot, bossSpacing, revive),
    startList,
    // The saved queue, as the panel's Bắt đầu and Hàng ngày's Phó bản step run it, with the saved switches unless
    // given others.
    startQueue: (loot, bossSpacing = snap.settings.bossSpacing, revive = snap.settings.revive) => startList(
      snap.list.map(({ id, oneShot, untilUsedUp }) => ({ dungeon: dungeonById(id), oneShot, untilUsedUp })), loot, bossSpacing, revive,
    ),
    // A run, but not a map check.
    running: () => runner.getState().phase !== 'off',
    // Goes on with a queue the connection cut off.
    resume: () => runner.resume(),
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
