import { RAISES } from '../routines/mission.mjs';
import { createMissionRun } from './mission-run.mjs';

// One account's Nhiệm vụ, apart from any panel. It owns the run with its phase, progress, and message, and which
// mission it started with. A panel renders `snapshot()` and hears of changes through `subscribe`; with none
// attached, the run goes on all the same. The adapters are mission-run.mjs's.
export function createMissionSession({ fighter, walker, missioner }) {
  const listeners = new Set();
  let snap;
  const notify = patch => {
    snap = { ...snap, ...patch };
    for (const listener of listeners) listener(snap);
  };
  const runner = createMissionRun({
    fighter, walker, missioner,
    onState: ({ phase, message, progress, rounds, outcome }) => notify({ phase, message, progress, rounds, outcome }),
  });
  snap = { ...runner.getState(), missionId: null, raise: null };
  const busy = () => runner.getState().phase !== 'off';

  return {
    snapshot: () => snap,
    // Returns a function that detaches the listener. Detaching never stops anything.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    // A run controls the character.
    busy,
    // `loot` is the Tự Đánh pickup filter, null with Nhặt đồ off, or undefined while it can't start. `raise` is one
    // of RAISES, and only a daily's reward level goes up.
    start(mission, loot, raise = 'off') {
      if (busy()) return;
      if (loot === undefined) {
        notify({ message: 'Kiểm tra cài đặt Nhặt đồ trong Tự Đánh trước.' });
        return;
      }
      const raising = mission.raises && RAISES.includes(raise) ? raise : 'off';
      notify({ missionId: mission.id, raise: raising });
      return runner.start(mission, { loot, raise: raising });
    },
    stop: () => runner.stop(),
  };
}
