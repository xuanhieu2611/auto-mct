import { arenaEnd, assassinEnd, chainSummary, continues, dungeonEnd, escortEnd, giftEnd, missionEnd, normalizeDailySettings, trainEnd } from '../routines/daily.mjs';
import { missionById } from '../routines/mission.mjs';

// Where the player's Hàng ngày choices are saved, in the account's own `storage.local`.
const SETTINGS_KEY = 'dailySettings';
// While a step runs, its session is asked this often whether it still does.
const POLL_MS = 500;

// Hàng ngày's steps on one account's sessions, in the order they run. Each is { id, label, start, busy, stop, end, resume? }:
// `start(run)` starts the session's own run with the chain's choices `run` ({ loot, raise, skip, bossSpacing, revive }),
// `busy()` says it still runs, `stop()` stops it, `resume()`, if any, goes on with the last run
// after a lost connection where `start` would begin again, and `end()` reads how it ended, as routines/daily.mjs words it, from
// the session's last snapshot. A new step is one more entry, before Nhận quà, which comes after every step that can
// raise the day's Năng động, so its chests are claimed, and before the walk back to training.
export function dailySteps({ mission, dungeon, escort, assassin, arena, gift, training }) {
  // Only a daily's reward level goes up, and only a daily skips rounds.
  const missionStep = chosen => ({
    id: chosen.id, label: chosen.label,
    start: run => mission.start(chosen, run.loot, chosen.raises ? run.raise : 'off', !!chosen.milestones && run.skip === true),
    busy: () => mission.busy(),
    stop: () => mission.stop(),
    resume: () => mission.resume(),
    end: () => missionEnd(mission.snapshot()),
  });
  // How many entries the phó bản queue started with, and what the walk back to training said.
  let dungeonCount = 0;
  let trained = null;
  return [
    missionStep(missionById('daily')),
    missionStep(missionById('weekly')),
    {
      id: 'dungeons', label: 'Phó bản',
      // The Phó bản session's saved queue, as its own Bắt đầu runs it, with the saved switches unless the chain was
      // given others. With an empty queue, the step is skipped.
      start(run) {
        dungeonCount = dungeon.snapshot().list.length;
        if (dungeonCount) return dungeon.startQueue(run.loot, run.bossSpacing, run.revive);
      },
      busy: () => dungeon.busy(),
      stop: () => dungeon.stop(),
      resume: () => dungeon.resume(),
      end: () => dungeonEnd(dungeon.snapshot(), dungeonCount),
    },
    {
      id: 'escort', label: 'Vận tiêu',
      // With the Vận tiêu choices saved in the Khác tab.
      start: () => escort.start(),
      busy: () => escort.busy(),
      stop: () => escort.stop(),
      resume: () => escort.resume(),
      end: () => escortEnd(escort.snapshot()),
    },
    {
      id: 'assassin', label: 'Thích Khách',
      // With the Thích Khách choices saved in the Khác tab.
      start: () => assassin.start(),
      busy: () => assassin.busy(),
      stop: () => assassin.stop(),
      resume: () => assassin.resume(),
      end: () => assassinEnd(assassin.snapshot()),
    },
    // Liên Đấu 3vs3 needs teammates, which only the desktop app has.
    ...(arena?.available ? [{
      id: 'arena', label: 'Liên Đấu 3vs3',
      // With the Liên Đấu 3vs3 choices saved in the Khác tab.
      start: () => arena.start(),
      busy: () => arena.busy(),
      stop: () => arena.stop(),
      resume: () => arena.resume(),
      end: () => arenaEnd(arena.snapshot()),
    }] : []),
    {
      id: 'gifts', label: 'Nhận quà',
      start: () => gift.start(),
      busy: () => gift.busy(),
      stop: () => gift.stop(),
      end: () => giftEnd(gift.snapshot()),
    },
    {
      id: 'train', label: 'Về chỗ luyện rồi Tự Đánh',
      // Ends once Tự Đánh runs at the saved spot, which then goes on by itself.
      async start() {
        trained = null;
        trained = await training.trainAtSpot();
      },
      busy: () => training.tripBusy(),
      stop() {
        training.stopTrip();
        void training.stop();
      },
      end: () => trainEnd(trained),
    },
  ];
}

// One account's Hàng ngày, apart from any panel. It owns the player's saved choices and the chain run: which steps it
// runs, the one running, and how each before it ended. A panel renders `snapshot()` and hears of changes through
// `subscribe`; with none attached, the chain goes on all the same.
// `steps` are dailySteps' entries; `missionSettings` gives the Nhiệm vụ session's saved { raise, skip }, which the
// missions run with; `otherBusy` says another routine controls the character; `storage` keeps the choices.
export function createDailySession({ steps, storage, missionSettings, otherBusy = () => false }) {
  const ids = steps.map(step => step.id);
  const listeners = new Set();
  let snap;
  const notify = patch => {
    snap = { ...snap, ...patch };
    for (const listener of listeners) listener(snap);
  };
  // `queue` is the IDs of the steps this run takes, `index` the one running, and `results` how each one before it
  // ended: { id, outcome, message }.
  snap = {
    phase: 'off', message: '', steps: steps.map(({ id, label }) => ({ id, label })), settings: normalizeDailySettings(null, ids),
    queue: [], index: 0, stepId: null, results: [],
  };
  let session = null;
  // The last chain, for resume().
  let last = null;
  const busy = () => session !== null;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  // The saved choices arrive once read. Choices saved before then win.
  let saved = false;
  void Promise.resolve().then(() => storage.get(SETTINGS_KEY)).then(({ [SETTINGS_KEY]: settings }) => {
    if (!saved) notify({ settings: normalizeDailySettings(settings, ids) });
  }, () => {});

  function finish(s, message) {
    if (session !== s) return;
    session = null;
    notify({ phase: 'off', stepId: null, message });
  }

  // One step from its start until its session no longer runs, and how it ended.
  async function runStep(step, run, again) {
    try {
      await (again && step.resume ? step.resume() : step.start(run));
      while (step.busy()) await pause(POLL_MS);
      return step.end();
    } catch {
      return { outcome: 'stopped', message: 'Tab game đã thay đổi. Đã dừng.' };
    }
  }

  // Each step in turn, each from where the one before left the character. One that stops ends the chain, and Stop
  // starts nothing after the one running.
  async function runChain(s, queue, run, from) {
    const results = [...from.results];
    for (const [index, step] of queue.entries()) {
      if (index < from.index) continue;
      s.at = { index, results: [...results] };
      if (s.stopping) return finish(s, 'Đã dừng Hàng ngày.');
      s.step = step;
      notify({ index, stepId: step.id, message: `Đang chạy ${step.label}…` });
      const ended = await runStep(step, run, from.again && index === from.index);
      s.step = null;
      results.push({ id: step.id, ...ended });
      notify({ results: [...results] });
      if (s.stopping || !continues(ended)) return finish(s, `${step.label}: ${ended.message}`);
    }
    finish(s, chainSummary(results));
  }

  function begin(queue, run, from = { index: 0, results: [] }) {
    const s = { stopping: false, step: null, at: from };
    session = s;
    last = { s, queue, run };
    notify({ phase: 'on', message: 'Đang bắt đầu…', queue: queue.map(step => step.id), index: from.index, stepId: null, results: from.results });
    return runChain(s, queue, run, from);
  }

  return {
    snapshot: () => snap,
    // Returns a function that detaches the listener. Detaching never stops anything.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    // A chain counts as running, and controls the character, from Start until its last step ends.
    busy,
    // Keeps the player's choices, normalized, for the next panel to attach and saves them.
    saveSettings(settings) {
      saved = true;
      notify({ settings: normalizeDailySettings(settings, ids) });
      return storage.set({ [SETTINGS_KEY]: snap.settings });
    },
    // `loot` is the Tự Đánh pickup filter, null with Nhặt đồ off, or undefined while it can't start. `bossSpacing` and
    // `revive` are the Phó bản switches; left out, the Phó bản session's saved ones apply.
    start(loot, bossSpacing, revive) {
      if (busy()) return;
      if (otherBusy()) {
        notify({ message: 'Một chức năng khác đang chạy. Hãy dừng nó trước.' });
        return;
      }
      const queue = steps.filter(step => snap.settings.on[step.id]);
      if (!queue.length) {
        notify({ message: 'Hãy bật ít nhất một bước.' });
        return;
      }
      if (loot === undefined) {
        notify({ message: 'Kiểm tra cài đặt Nhặt đồ trong Tự Đánh trước.' });
        return;
      }
      const { raise, skip } = missionSettings();
      return begin(queue, { loot, raise, skip, bossSpacing, revive });
    },
    // Goes on with a chain the connection cut off, from the step it was on.
    resume() {
      if (!last || busy() || otherBusy()) return;
      return begin(last.queue, last.run, { ...last.s.at, again: true });
    },
    // Stops the running step and starts no other. An action that step already sent can still take effect.
    stop() {
      const s = session;
      if (!s || s.stopping) return;
      s.stopping = true;
      notify({ phase: 'stopping', message: 'Đang dừng…' });
      s.step?.stop();
    },
  };
}
