import { RAISES } from '../routines/mission.mjs';
import { createMissionRun } from './mission-run.mjs';

// Where the player's Nhiệm vụ choices are saved, in the account's own `storage.local`, and where Hàng ngày saved them
// before, which seeds them once.
const SETTINGS_KEY = 'missionSettings';
const OLD_KEY = 'dailySettings';

// The player's choices for Nhiệm vụ ngày: `raise` (Tăng phần thưởng), one of RAISES, and `skip` (Chỉ làm lần 10, 20).
// Anything missing or malformed is off.
export function normalizeMissionSettings(raw) {
  const settings = raw && typeof raw === 'object' ? raw : {};
  return { raise: RAISES.includes(settings.raise) ? settings.raise : 'off', skip: settings.skip === true };
}

// One account's Nhiệm vụ, apart from any panel. It owns the player's saved choices (`settings` in the snapshot), used
// by the panel's Bắt đầu and by Hàng ngày, and the run with its phase, progress, and message, and which mission and
// choices it started with. A panel renders `snapshot()` and hears of changes through `subscribe`; with none attached,
// the run goes on all the same. The adapters are mission-run.mjs's; `storage` keeps the choices.
export function createMissionSession({ fighter, walker, missioner, storage }) {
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
  snap = { ...runner.getState(), missionId: null, raise: null, skip: false, settings: normalizeMissionSettings(null) };
  const busy = () => runner.getState().phase !== 'off';
  // The saved choices arrive once read. Choices saved before then win. An account without them takes Hàng ngày's
  // earlier ones, saved as its own, so they are seeded only once.
  let saved = false;
  void Promise.resolve().then(() => storage.get([SETTINGS_KEY, OLD_KEY])).then(stored => {
    if (saved) return;
    const own = stored?.[SETTINGS_KEY];
    const old = stored?.[OLD_KEY];
    const seeded = own === undefined && old && typeof old === 'object' && ('raise' in old || 'skip' in old);
    notify({ settings: normalizeMissionSettings(seeded ? old : own) });
    if (seeded) return storage.set({ [SETTINGS_KEY]: snap.settings });
  }).catch(() => {});

  return {
    snapshot: () => snap,
    // Returns a function that detaches the listener. Detaching never stops anything.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    // A run controls the character.
    busy,
    // Keeps the player's choices, normalized, for the next panel to attach and saves them.
    saveSettings(settings) {
      saved = true;
      notify({ settings: normalizeMissionSettings(settings) });
      return storage.set({ [SETTINGS_KEY]: snap.settings });
    },
    // `loot` is the Tự Đánh pickup filter, null with Nhặt đồ off, or undefined while it can't start. `raise` is one
    // of RAISES, and only a daily's reward level goes up. `skip` (Chỉ làm lần 10, 20) applies only to a daily.
    start(mission, loot, raise = 'off', skip = false) {
      if (busy()) return;
      if (loot === undefined) {
        notify({ message: 'Kiểm tra cài đặt Nhặt đồ trong Tự Đánh trước.' });
        return;
      }
      const raising = mission.raises && RAISES.includes(raise) ? raise : 'off';
      const skipping = skip === true && !!mission.milestones;
      notify({ missionId: mission.id, raise: raising, skip: skipping });
      return runner.start(mission, { loot, raise: raising, skip: skipping });
    },
    // Goes on with a run the connection cut off.
    resume: () => runner.resume(),
    stop: () => runner.stop(),
  };
}
