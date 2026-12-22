import { loadPkSettings, normalizePkSettings, pkStartSettings, savePkSettings } from '../side-panel/pk-settings.mjs';
import { createCombatRun } from './combat-run.mjs';

// One account's Tự PK, apart from any panel: the saved settings and one run of the shared Tự Đánh engine that fights
// only players. It doesn't revive or walk back on its own. A panel renders `snapshot()` (phase, message, casts, events,
// stats, and settings) and hears of changes through `subscribe`; with none attached, the fight goes on all the same.
// `combat` is the combat adapter, and `otherBusy` says another routine controls the character.
export function createPkSession({ combat, storage, otherBusy = () => false }) {
  const listeners = new Set();
  let snap;
  const notify = patch => {
    snap = { ...snap, ...patch };
    for (const listener of listeners) listener(snap);
  };
  const runner = createCombatRun(combat, state => notify(state));
  snap = { ...runner.getState(), settings: null };
  const busy = () => runner.getState().phase !== 'off';
  // Settings saved before the saved ones are read win.
  let saved = false;
  void loadPkSettings(storage).then(settings => {
    if (!saved) notify({ settings });
  });

  return {
    snapshot: () => snap,
    // Returns a function that detaches the listener. Detaching never stops anything.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    busy,
    // Keeps the settings, normalized, for the next panel to attach and saves them.
    saveSettings(settings) {
      saved = true;
      notify({ settings: normalizePkSettings(settings) });
      return savePkSettings(storage, snap.settings);
    },
    // Fights with the saved settings, once they are read and while no other routine controls the character.
    start() {
      if (busy() || !snap.settings) return;
      if (otherBusy()) {
        notify({ message: 'Một chức năng khác đang chạy. Hãy dừng nó trước.' });
        return;
      }
      return runner.start(pkStartSettings(snap.settings));
    },
    // An attack already sent can still land.
    stop: () => runner.stop(),
  };
}
