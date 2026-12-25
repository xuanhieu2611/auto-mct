import { createRepairStoneCheck } from '../routines/bag-use.mjs';
import { createExpPillCheck } from '../routines/exp-pill.mjs';
import { bossCatalog } from '../routines/outings.mjs';
import { makeSpot, spotLabel, validSpot } from '../routines/travel.mjs';
import {
  loadTrainingSettings, normalizeTrainingSettings, saveTrainingSettings, trainingStartSettings,
} from '../side-panel/training-settings.mjs';
import { createCombatRun } from './combat-run.mjs';
import { createReturnTrip } from './return-trip.mjs';
import { createTrainingOutings } from './training-outings.mjs';
import { createWalkBack } from './walk-back.mjs';

// Where the last training spot is saved, in the account's own `storage.local`.
const SPOT_KEY = 'trainingSpot';
const BOSS_KEY = 'trainingBossCatalog';
// The Sóc Báu slots already swept, so a restart doesn't repeat one. Only the latest few are kept.
const SOC_KEY = 'trainingSocDone';
const SOC_KEEP = 4;

// One account's Tự Đánh and its walk back after a death, apart from any panel. It owns the saved settings,
// the combat run with its progress, metrics, and log, the spot training started at, and the return trip
// with any quote waiting for approval. `spot` is the latest training home, saved, so Hàng ngày can walk
// back there and train again. A panel renders `snapshot()` and hears of changes through
// `subscribe`; with none attached, training, supply outings, and walk-back go on all the same.
// `otherBusy` says another routine controls the character. `onTrouble(message, { stopped })` hears of an outing or a bag
// item turned off because it failed, or, with `stopped`, of a failure that ended training. `settleSpend` forgets an
// item use that can't be confirmed, once it is turned off and the player told.
export function createTrainingSession({ combat, walker, teleport, supplier, boss, channeler, storage,
  otherBusy = () => false, refreshBlocked = otherBusy, onTrouble = () => {}, settleSpend = () => {} }) {
  const listeners = new Set();
  let snap;
  const notify = patch => {
    snap = { ...snap, ...patch };
    for (const listener of listeners) listener(snap);
  };
  // A rotation replaces the home; a walk-back or supply trip keeps it so it doesn't drift.
  let chain = null;
  let resumedHome = null; // The spot a resumed run goes on at; null on a start, which takes its own tile
  // A spot saved before the saved one is read wins.
  let spotSaved = false;
  let catalogRead = false;
  let refreshing = null;
  let socKeys = [];
  function markSocDone(key) {
    if (socKeys.includes(key)) return;
    socKeys = [...socKeys, key].slice(-SOC_KEEP);
    void Promise.resolve().then(() => storage.set({ [SOC_KEY]: socKeys })).catch(() => {});
  }
  function rememberBosses(rows) {
    catalogRead = true;
    const bosses = bossCatalog(rows);
    if (JSON.stringify(snap.bosses) === JSON.stringify(bosses)) return;
    notify({ bosses });
    void Promise.resolve().then(() => storage.set({ [BOSS_KEY]: bosses })).catch(() => {});
  }
  let bagChecks = [];
  let turnOff = async () => {}; // Tells the running combat page an item is off.
  const runner = createCombatRun(combat, training => notify({ training }), (result, target, runId) => {
    if (!chain) return;
    const spot = resumedHome ?? makeSpot(target, result.spot);
    if (spot) {
      chain.home = spot;
      spotSaved = true;
      notify({ spot });
      void Promise.resolve().then(() => storage.set({ [SPOT_KEY]: spot })).catch(() => {});
    }
    bagChecks = [];
    if (supplier && !chain.settings.map) {
      const command = (name, args) => supplier.command(target, runId, name, args);
      turnOff = key => command(`${key}-off`);
      const canSend = () => runner.getState().phase === 'on' && !snap.outing?.active;
      if (chain.settings.repairStone === true && !chain.schedule.off.has('stone')) bagChecks.push(createRepairStoneCheck(command, canSend));
      if (chain.settings.expPill === true && !chain.schedule.off.has('exp')) bagChecks.push(createExpPillCheck(command, canSend));
    }
    outings.watch(target, chain.home, chain.settings, result, chain.schedule);
  }, ended, result => outings.observe(result), async result => {
    const checks = bagChecks;
    if (snap.outing?.active || result.promptStopped) return;
    // Finish one use before sending another so we know which use caused any prompt.
    const pending = checks.find(check => check.busy());
    for (const check of pending ? [pending] : checks) {
      const problem = await check.poll(result.active);
      if (checks !== bagChecks || snap.outing?.active || runner.getState().phase !== 'on') return;
      if (problem?.off) {
        bagChecks = checks.filter(other => other !== check);
        chain.schedule.off.add(check.key);
        if (result.active) {
          // The game could be read, so the connection holds and nothing waits on this use any more.
          settleSpend();
          await turnOff(check.key).catch(() => {});
        }
        onTrouble(problem.message);
        return;
      }
      if (problem) {
        outings.unwatch();
        onTrouble(problem.message, { stopped: true });
        return problem.message;
      }
      if (check.busy()) return;
    }
  });
  const trip = createReturnTrip({ walker, teleport, onState: state => notify({ trip: state }) });
  // A walk back ends near the spot, so training finds the game page again rather than pinning one.
  const walkBacks = createWalkBack({ goBack, resume: (settings, home) => resume(settings, undefined, home) });
  snap = { settings: null, spot: null, training: runner.getState(), trip: trip.getState(), outing: null,
    bosses: [], refreshingBosses: false, bossMessage: '' };
  const fighting = () => runner.getState().phase !== 'off';
  const trainingBusy = () => fighting() || snap.outing?.active === true || !!refreshing;
  const tripBusy = () => trip.getState().phase !== 'off';
  const outings = createTrainingOutings({
    supplier, walker, teleport, runner, resume, boss, channeler, combat, onBossList: rememberBosses, afterDeath: ended,
    socDone: key => socKeys.includes(key), markSocDone, onTrouble,
    blocked: () => tripBusy() || otherBusy() || bagChecks.some(check => check.busy()),
    onState(outing) {
      const failedOrStopped = !outing.active && runner.getState().phase !== 'on';
      notify({ outing, ...(failedOrStopped && { training: { ...snap.training, message: outing.message } }) });
    },
  });

  // A session that a death ended in town walks back and trains again, if the player chose that when starting.
  // While it does, the training status says so.
  async function ended(result) {
    outings.unwatch();
    notify({ outing: null });
    if (result.promptStopped) onTrouble(result.message, { stopped: true });
    const { walkBack: wanted, home, settings } = chain ?? {};
    if (!result.sentToTown || !wanted || !home) return;
    const died = snap.training.message;
    notify({ training: { ...snap.training, message: `${died} Đang đi về chỗ luyện…` } });
    const note = await walkBacks.afterDeath(home, settings);
    if (note) notify({ training: { ...snap.training, message: `${died} ${note}` } });
  }
  async function goBack(home) {
    if (tripBusy() || trainingBusy() || otherBusy()) return { arrived: false, message: 'Một chức năng khác đang chạy.' };
    return trip.start(home, { patient: true });
  }
  async function resume(settings, target, home) {
    if (fighting() || tripBusy() || otherBusy()) return 'Một chức năng khác đang chạy, nên Tự Đánh không chạy lại.';
    resumedHome = home;
    try {
      await runner.start(atHome(settings, home), { patient: true, target });
      const { phase, message } = runner.getState();
      if (phase !== 'on') return message;
    } finally {
      resumedHome = null;
    }
  }

  // Training after a walk back: Tự Đánh walks the last tiles to the spot itself, firing on the way.
  // A pill turned off stays off, so its prompts don't stop this run either.
  const atHome = (settings, { sceneId, tx, ty }) => ({
    ...settings, ...(chain?.schedule.off.has('exp') && { expPill: false }), home: { sceneId, tx, ty },
  });

  // Hàng ngày's walk back to the saved spot, while it runs. Stopping the trip cancels the training after it too.
  let toSpot = null;
  function start(settings, spot = null) {
    if (trainingBusy() || tripBusy() || otherBusy()) return;
    notify({ outing: null });
    chain = { settings, walkBack: settings.townOnDeath === true, home: null,
      // `off` holds the outings, and the bag items by their check's key, that failed since this start.
      schedule: { roundAt: null, huntedAt: null, refreshAt: 0, off: new Set(), badSpots: [] } };
    return spot ? runner.start(atHome(settings, spot), { patient: true }) : runner.start(settings);
  }

  void loadTrainingSettings(storage).then(settings => notify({ settings }));
  void Promise.resolve().then(() => storage.get(SPOT_KEY)).then(({ [SPOT_KEY]: spot }) => {
    if (!spotSaved && validSpot(spot)) notify({ spot });
  }, () => {});

  void Promise.resolve().then(() => storage.get(BOSS_KEY)).then(({ [BOSS_KEY]: rows }) => {
    if (!catalogRead && Array.isArray(rows)) notify({ bosses: bossCatalog(rows) });
  }, () => {});

  void Promise.resolve().then(() => storage.get(SOC_KEY)).then(({ [SOC_KEY]: keys }) => {
    // A slot marked before the read is kept too.
    if (Array.isArray(keys)) socKeys = [...new Set([...keys.filter(key => typeof key === 'string'), ...socKeys])].slice(-SOC_KEEP);
  }, () => {});

  // Hàng ngày's step and a resumed run: walks to `spot`, trains there as `begin` starts it, and says whether it runs.
  async function trainAt(spot, begin) {
    const own = toSpot = { cancelled: false };
    try {
      const walked = await trip.start(spot, { patient: true });
      if (!walked.arrived) return { trained: false, message: `Chưa về được chỗ luyện. ${walked.message}`.trim() };
      if (own.cancelled) return { trained: false, message: 'Đã dừng. Tự Đánh chưa chạy.' };
      await begin();
      const { phase, message } = runner.getState();
      return phase === 'on' ? { trained: true, message: `Đang Tự Đánh ở ${spotLabel(spot)}.` } : { trained: false, message };
    } finally {
      if (toSpot === own) toSpot = null;
    }
  }

  return {
    snapshot: () => snap,
    // Returns a function that detaches the listener. Detaching never stops anything.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    trainingBusy,
    tripBusy,
    // Training, an outing, or a walk to the spot, but not a read of the boss list.
    running: () => fighting() || snap.outing?.active === true || tripBusy(),
    // Goes on with training the connection cut off: back at its spot, with the settings and outings it had.
    async resume() {
      if (!chain || trainingBusy() || tripBusy() || otherBusy()) return;
      const { settings, home } = chain;
      if (!home) return start(settings);
      const { trained, message } = await trainAt(home, () => resume(settings, undefined, home));
      if (!trained) notify({ training: { ...snap.training, message } });
    },
    // Combat, an outing, or a return trip controls the character.
    busy: () => trainingBusy() || tripBusy(),
    // Keeps the settings for the next panel to attach and saves them. Attached panels already show them.
    saveSettings(settings) {
      notify({ settings: normalizeTrainingSettings(settings) });
      return saveTrainingSettings(storage, settings);
    },
    // Start settings include the combat options, outing switches, and whether to walk back after death.
    start,
    async readCurrentSpot() {
      try {
        const { target, message } = await walker.prepare();
        if (!target) return { message };
        const result = await walker.command(target, crypto.randomUUID(), 'here');
        return { spot: makeSpot(target, result.spot), message: result.message };
      } catch {
        return { message: 'Không đọc được chỗ luyện hiện tại.' };
      }
    },
    async refreshBosses() {
      if (!boss || trainingBusy() || tripBusy() || refreshBlocked()) return;
      const job = refreshing = { id: crypto.randomUUID(), cancelled: false };
      let bossMessage;
      notify({ refreshingBosses: true, bossMessage: 'Đang đọc danh sách boss…' });
      try {
        const { target, message } = await boss.prepare();
        job.target = target;
        bossMessage = job.cancelled || !target ? message : (await outings.readList(job))?.message;
      } catch {
        bossMessage = 'Không đọc được danh sách boss.';
      } finally {
        refreshing = null;
        notify({ refreshingBosses: false, bossMessage: job.cancelled ? 'Đã dừng.' : bossMessage ?? '' });
      }
    },
    stop() {
      outings.cancel(refreshing);
      outings.stop();
      if (!snap.outing?.active) notify({ outing: null });
      return runner.stop();
    },
    // Walks back to the saved spot and trains there with the saved settings, as Hàng ngày's last step. Resolves with
    // { trained, message }: whether Tự Đánh is running there, and why not.
    async trainAtSpot() {
      if (trainingBusy() || tripBusy() || otherBusy()) return { trained: false, message: 'Một chức năng khác đang chạy.' };
      const { spot, settings: saved } = snap;
      const settings = saved && trainingStartSettings(saved);
      if (!settings) return { trained: false, message: 'Kiểm tra cài đặt Tự Đánh trước.' };
      if (!spot) return { trained: false, message: 'Chưa có chỗ luyện. Hãy bắt đầu Tự Đánh ở chỗ luyện một lần.' };
      return trainAt(spot, () => start(settings, spot));
    },
    approveTrip: () => trip.approve(),
    stopTrip() {
      if (toSpot) toSpot.cancelled = true;
      trip.stop();
    },
  };
}
