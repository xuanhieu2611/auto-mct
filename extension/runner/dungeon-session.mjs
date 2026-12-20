import { createDungeonRun } from './dungeon-run.mjs';

// One account's Phó bản, apart from any panel. It owns the run with its phase, progress, and message, which
// phó bản and settings it started with, and the developer map check with its facts. A panel
// renders `snapshot()` and hears of changes through `subscribe`; with none attached, the run goes on all the same.
// `prober` is the read-only map check; the other adapters are dungeon-run.mjs's.
export function createDungeonSession({ fighter, walker, leaver, prober, crosser, entrant }) {
  const listeners = new Set();
  let snap;
  const notify = patch => {
    snap = { ...snap, ...patch };
    for (const listener of listeners) listener(snap);
  };
  const runner = createDungeonRun({
    fighter, walker, leaver, prober, crosser, entrant,
    onState: ({ phase, message, progress }) => notify({ phase, message, progress }),
  });
  snap = { ...runner.getState(), dungeonId: null, loot: null, oneShot: null, bossSpacing: null, revive: null, checking: false, facts: null };
  const busy = () => snap.checking || runner.getState().phase !== 'off';

  return {
    snapshot: () => snap,
    // Returns a function that detaches the listener. Detaching never stops anything.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    // A run or a map check controls the character.
    busy,
    // `loot` is the Tự Đánh pickup filter, null with Nhặt đồ off, or undefined while it can't start.
    start(dungeon, loot, oneShot = dungeon.oneShot, bossSpacing = false, revive = false) {
      if (busy()) return;
      if (loot === undefined) {
        notify({ message: 'Kiểm tra cài đặt Nhặt đồ trong Tự Đánh trước.' });
        return;
      }
      notify({ dungeonId: dungeon.id, loot, oneShot, bossSpacing, revive, facts: null });
      return runner.start(dungeon, loot, oneShot, bossSpacing, revive);
    },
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
