import { makeSpot, spotLabel, validSpot } from '../routines/travel.mjs';
import {
  loadTrainingSettings, normalizeTrainingSettings, saveTrainingSettings, trainingStartSettings,
} from '../side-panel/training-settings.mjs';
import { createCombatRun } from './combat-run.mjs';
import { createReturnTrip } from './return-trip.mjs';
import { createWalkBack } from './walk-back.mjs';

// Where the last training spot is saved, in the account's own `storage.local`.
const SPOT_KEY = 'trainingSpot';

// One account's Tự Đánh and its walk back after a death, apart from any panel. It owns the saved settings,
// the combat run with its progress, metrics, and log, the spot training started at, and the return trip
// with any quote waiting for approval. `spot` is where the player last started Tự Đánh, saved, so Hàng ngày can walk
// back there and train again. A panel renders `snapshot()` and hears of changes through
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
  // A spot saved before the saved one is read wins.
  let spotSaved = false;
  const runner = createCombatRun(combat, training => notify({ training }), (result, target) => {
    if (resuming || !result.spot) return;
    const spot = makeSpot(target, result.spot);
    if (spot) {
      spotSaved = true;
      notify({ spot });
      void Promise.resolve().then(() => storage.set({ [SPOT_KEY]: spot })).catch(() => {});
    }
    if (chain?.walkBack) chain.home = { target, spot: result.spot };
  }, ended);
  const trip = createReturnTrip({ walker, teleport, onState: state => notify({ trip: state }) });
  const walkBacks = createWalkBack({ goBack, resume });
  snap = { settings: null, spot: null, training: runner.getState(), trip: trip.getState() };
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

  // Hàng ngày's walk back to the saved spot, while it runs. Stopping the trip cancels the training after it too.
  let toSpot = null;
  function start(settings) {
    chain = { settings, walkBack: settings.townOnDeath === true, home: null };
    return runner.start(settings);
  }

  void loadTrainingSettings(storage).then(settings => notify({ settings }));
  void Promise.resolve().then(() => storage.get(SPOT_KEY)).then(({ [SPOT_KEY]: spot }) => {
    if (!spotSaved && validSpot(spot)) notify({ spot });
  }, () => {});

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
    start,
    stop: () => runner.stop(),
    // Walks back to the saved spot and trains there with the saved settings, as Hàng ngày's last step. Resolves with
    // { trained, message }: whether Tự Đánh is running there, and why not.
    async trainAtSpot() {
      if (trainingBusy() || tripBusy() || otherBusy()) return { trained: false, message: 'Một chức năng khác đang chạy.' };
      const { spot, settings: saved } = snap;
      const settings = saved && trainingStartSettings(saved);
      if (!settings) return { trained: false, message: 'Kiểm tra cài đặt Tự Đánh trước.' };
      if (!spot) return { trained: false, message: 'Chưa có chỗ luyện. Hãy bắt đầu Tự Đánh ở chỗ luyện một lần.' };
      const own = toSpot = { cancelled: false };
      try {
        const walked = await trip.start(spot, { patient: true });
        if (!walked.arrived) return { trained: false, message: `Chưa về được chỗ luyện. ${walked.message}`.trim() };
        if (own.cancelled) return { trained: false, message: 'Đã dừng. Tự Đánh chưa chạy.' };
        await start(settings);
        const { phase, message } = runner.getState();
        return phase === 'on' ? { trained: true, message: `Đang Tự Đánh ở ${spotLabel(spot)}.` } : { trained: false, message };
      } finally {
        if (toSpot === own) toSpot = null;
      }
    },
    approveTrip: () => trip.approve(),
    stopTrip() {
      if (toSpot) toSpot.cancelled = true;
      trip.stop();
    },
  };
}
