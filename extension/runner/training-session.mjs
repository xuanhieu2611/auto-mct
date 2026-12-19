import { makeSpot } from '../routines/travel.mjs';
import { loadTrainingSettings, normalizeTrainingSettings, saveTrainingSettings } from '../side-panel/training-settings.mjs';
import { createCombatRun } from './combat-run.mjs';
import { createReturnTrip } from './return-trip.mjs';
import { createWalkBack } from './walk-back.mjs';

// One account's Tự Đánh and its walk back after a death, apart from any panel. It owns the saved settings,
// the combat run with its progress, metrics, and log, the spot training started at, and the return trip
// with any quote waiting for approval. A panel renders `snapshot()` and hears of changes through
// `subscribe`; with none attached, training and the walk back go on all the same.
// `combat`, `walker`, and `teleport` are the game adapters; `otherBusy` says another routine controls the character.
export function createTrainingSession({ combat, walker, teleport, storage, otherBusy = () => false }) {
  const listeners = new Set();
  let snap;
  const notify = patch => {
    snap = { ...snap, ...patch };
    for (const listener of listeners) listener(snap);
  };
  // The session the player started: its settings, whether to walk back after a death, and where it started.
  // Sessions started again after walking back keep that first spot, so it doesn't drift.
  let chain = null;
  let resuming = false;
  const runner = createCombatRun(combat, training => notify({ training }), (result, target) => {
    if (resuming || !result.spot || !chain?.walkBack) return;
    chain.home = { target, spot: result.spot };
  }, ended);
  const trip = createReturnTrip({ walker, teleport, onState: state => notify({ trip: state }) });
  const walkBacks = createWalkBack({ goBack, resume });
  snap = { settings: null, training: runner.getState(), trip: trip.getState() };
  const trainingBusy = () => runner.getState().phase !== 'off';
  const tripBusy = () => trip.getState().phase !== 'off';

  // A session that a death ended in town walks back and trains again, if the player chose that when starting.
  // While it does, the training status says so.
  async function ended(result) {
    const { walkBack: wanted, home, settings } = chain ?? {};
    if (!result.sentToTown || !wanted || !home) return;
    const died = snap.training.message;
    notify({ training: { ...snap.training, message: `${died} Đang đi về chỗ luyện…` } });
    const note = await walkBacks.afterDeath(home, settings);
    if (note) notify({ training: { ...snap.training, message: `${died} ${note}` } });
  }
  async function goBack({ target, spot: here }) {
    const home = makeSpot(target, here);
    if (!home) return { arrived: false, message: 'Không đọc được chỗ luyện.' };
    if (tripBusy() || trainingBusy() || otherBusy()) return { arrived: false, message: 'Một chức năng khác đang chạy.' };
    return trip.start(home, { patient: true });
  }
  async function resume(settings) {
    if (trainingBusy() || tripBusy() || otherBusy()) return 'Một chức năng khác đang chạy, nên Tự Đánh không chạy lại.';
    resuming = true;
    try {
      await runner.start(settings, { patient: true });
    } finally {
      resuming = false;
    }
  }

  void loadTrainingSettings(storage).then(settings => notify({ settings }));

  return {
    snapshot: () => snap,
    // Returns a function that detaches the listener. Detaching never stops anything.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    trainingBusy,
    tripBusy,
    // Training or its return trip controls the character.
    busy: () => trainingBusy() || tripBusy(),
    // Keeps the settings for the next panel to attach and saves them. Attached panels already show them.
    saveSettings(settings) {
      snap = { ...snap, settings: normalizeTrainingSettings(settings) };
      return saveTrainingSettings(storage, settings);
    },
    // `settings` are the combat page's; `townOnDeath` also asks to walk back and train again after each death.
    start(settings) {
      chain = { settings, walkBack: settings.townOnDeath === true, home: null };
      return runner.start(settings);
    },
    stop: () => runner.stop(),
    approveTrip: () => trip.approve(),
    stopTrip: () => trip.stop(),
  };
}
