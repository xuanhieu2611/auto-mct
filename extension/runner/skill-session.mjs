import { createNotificationUpgrades } from './notification-upgrades.mjs';

// One account's Võ công, apart from any panel. It owns the developer compatibility check and automatic upgrades with
// their skill-notice watcher. Automatic upgrades go through `upgrades`, the native upgrade controller, which sends
// one upgrade at a time; a result left uncertain locks it, for this account only.
// A panel renders `snapshot()` and hears of changes through `subscribe`; with none attached, automatic
// upgrades go on all the same.
// `inspect(includeSkills)` checks the active game tab, `readPinned(target)` reads skills again from the tab
// automatic upgrades started on, and `watch(target, handlers)` attaches the skill-notice watcher.
export function createSkillSession({ inspect, readPinned, watch, upgrades }) {
  const listeners = new Set();
  let snap;
  const notify = patch => {
    snap = { ...snap, ...patch, locked: upgrades.locked };
    for (const listener of listeners) listener(snap);
  };
  const auto = createNotificationUpgrades({
    readGame: pinned => pinned ? readPinned(pinned) : inspect(true),
    watch,
    upgrades,
    onState: state => notify({ auto: state }),
  });
  snap = {
    checking: false, compatMessage: '', capabilities: null, locked: upgrades.locked,
    // Before any change, automatic upgrades have nothing to say.
    auto: { ...auto.getState(), message: '' },
  };

  return {
    snapshot: () => snap,
    // Returns a function that detaches the listener. Detaching never stops anything.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    // The compatibility check controls the character. Automatic upgrades run alongside training.
    busy: () => snap.checking,
    // Runs the compatibility check on the active game tab. It reads no skills and sends nothing.
    async check() {
      notify({ checking: true, capabilities: null, compatMessage: 'Checking…' });
      let patch;
      try {
        const { message, result } = await inspect(false);
        patch = { compatMessage: message };
        if (result) patch.capabilities = result;
      } catch {
        patch = { compatMessage: 'Không kiểm tra được tab này.' };
      }
      notify({ ...patch, checking: false });
    },
    setAuto(on) {
      if (on) void auto.start();
      else auto.stop();
    },
    stopAuto: () => auto.stop(),
  };
}
