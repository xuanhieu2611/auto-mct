import { ESCORT_NPC, INVITE_WAIT_MS, escortSummary, escortTrip, nextEscortStep, normalizeEscortSettings } from '../routines/escort.mjs';
import { createWalkRetry } from './walk-retry.mjs';

// Where the player's Vận tiêu choices are saved, in the account's own `storage.local`.
const SETTINGS_KEY = 'escortSettings';
const POLL_MS = 300;
const PAGE_LEASE_MS = 2000;
// The previous step's last walk can still be finishing when the next one starts.
const START_TRIES = 20;
const START_RETRY_MS = 300;
// The escort data comes with the server's answers; this many reads, READ_MS apart, is enough to wait for them.
const READ_TRIES = 40;
const READ_MS = 500;
// A step that leaves the escort exactly as it was this many times in a row isn't working.
const SAME_STEP_LIMIT = 2;

// One account's Vận tiêu, apart from any panel. It owns the player's saved choices and the run: personal escorts
// taken at Hàn Nã Sơn, led, and handed in, trip after trip while the game still gives turns today; or the bang chủ's
// guild escort joined from its invitation, followed, and handed in. Each step is confirmed by the escort page before
// the next; none is retried. A panel renders `snapshot()` and hears of changes through `subscribe`.
// The snapshot's `outcome` says how the last run ended, for Hàng ngày: `done` once it handed in an escort, `skipped`
// with nothing to do now (no guild, no turns, no invitation, not peaceful), else `stopped`. It is null while running.
// `walker` runs the travel page and `escorter` the escort page. A run controls the character.
export function createEscortSession({ walker, escorter, storage }) {
  const listeners = new Set();
  let snap = { phase: 'off', message: '', outcome: null, trips: 0, settings: normalizeEscortSettings(null) };
  const notify = patch => {
    snap = { ...snap, ...patch };
    for (const listener of listeners) listener(snap);
  };
  let saved = false;
  void Promise.resolve().then(() => storage.get(SETTINGS_KEY)).then(({ [SETTINGS_KEY]: settings }) => {
    if (!saved) notify({ settings: normalizeEscortSettings(settings) });
  }, () => {});
  let session = null;
  const busy = () => session !== null;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  function finish(s, message, outcome = 'stopped') {
    if (session !== s) return;
    session = null;
    notify({ phase: 'off', message, outcome });
  }

  async function begin(adapter, s, settings) {
    for (let tries = 1; ; tries++) {
      if (s.stopping) return { active: false, message: 'Đã dừng.' };
      const result = await adapter.command(s.target, s.id, 'start', settings);
      if (!result.retry || result.active || tries >= START_TRIES) return result;
      await pause(START_RETRY_MS);
    }
  }

  // One page step to its end. Stop halts it; a page the game can't reach stops on its own once its lease runs out.
  async function pageStep(adapter, s, settings) {
    let result = await begin(adapter, s, settings);
    while (result.active) {
      notify({ message: result.message });
      await pause(POLL_MS);
      if (s.stopping) {
        try {
          return { ...(await adapter.command(s.target, s.id, 'stop')), stopped: true };
        } catch {
          await pause(PAGE_LEASE_MS);
          return { active: false, message: 'Đã dừng.', stopped: true };
        }
      }
      result = await adapter.command(s.target, s.id, 'status');
    }
    return result;
  }

  // A walk to its end. A walk the game or server halts is walked again.
  async function trip(s, npc) {
    const retry = createWalkRetry();
    for (;;) {
      const result = await pageStep(walker, s, escortTrip(s.target, npc));
      if (result.stopped || !await retry.wait(result, message => notify({ message }), () => s.stopping)) return result;
      if (s.stopping) return { ...result, stopped: true };
    }
  }

  async function read(s) {
    for (let tries = 1; !s.stopping; tries++) {
      const result = await escorter.command(s.target, '', 'read', { ask: true });
      const step = result.facts && nextEscortStep(s.settings, result.facts, s.trips);
      if (step && step.kind !== 'wait') return { facts: result.facts, step };
      if (!result.facts && !result.retry) return { message: result.message };
      if (tries >= READ_TRIES) return { message: 'Chưa đọc được dữ liệu vận tiêu của game.' };
      notify({ message: step?.message ?? result.message });
      await pause(READ_MS);
    }
    return { message: 'Đã dừng.' };
  }

  async function run(s) {
    const { target, message } = await escorter.prepare();
    if (s.stopping) return finish(s, 'Đã hủy.');
    if (!target) return finish(s, message);
    s.target = target;
    let last = '';
    let repeats = 0;
    for (;;) {
      if (s.stopping) return finish(s, 'Đã dừng.');
      const { facts, step, message: unread } = await read(s);
      if (s.stopping) return finish(s, 'Đã dừng.');
      if (!step) return finish(s, unread);
      if (step.kind === 'done') return finish(s, `${escortSummary(s.settings.mode, s.trips)} ${step.message}`, 'done');
      if (step.kind === 'stop') {
        const before = s.trips ? `${escortSummary(s.settings.mode, s.trips)} ` : '';
        return finish(s, `${before}${step.message}`, s.trips && step.outcome === 'skipped' ? 'done' : step.outcome);
      }
      const signature = JSON.stringify([step.kind, facts.state.type, facts.state.canReceive, facts.carts?.times, facts.sceneId, facts.nearEnd]);
      repeats = signature === last ? repeats + 1 : 0;
      last = signature;
      if (repeats >= SAME_STEP_LIMIT) return finish(s, 'Bước vừa rồi không làm thay đổi vận tiêu. Đã dừng.');

      if (step.kind === 'go' || step.kind === 'goEnd') {
        const npc = step.kind === 'go' ? ESCORT_NPC : { ...facts.state.endRef, name: facts.state.endRef.name || 'NPC giao tiêu' };
        notify({ phase: 'walk', message: `Đang tới ${npc.name}…` });
        const walk = await trip(s, npc);
        if (walk.stopped) return finish(s, 'Đã dừng. Nhân vật đứng lại ở ô hiện tại.');
        if (s.stopping) return finish(s, 'Đã dừng.');
        if (!walk.arrived) return finish(s, walk.message);
        continue;
      }
      const { mode, cart, destination, reward, peaceOnly } = s.settings;
      const settings = {
        accept: { op: 'accept', cart, destination, peaceOnly },
        lead: { op: 'lead' },
        invite: { op: 'invite', wait: INVITE_WAIT_MS },
        follow: { op: 'follow' },
        handin: { op: 'handin', reward, guild: mode === 'guild' },
      }[step.kind];
      notify({ phase: { accept: 'talk', handin: 'talk', invite: 'wait', lead: 'escort', follow: 'escort' }[step.kind] });
      const result = await pageStep(escorter, s, settings);
      if (result.stopped) return finish(s, result.message);
      if (s.stopping) return finish(s, 'Đã dừng.');
      if (result.skip) return finish(s, result.message, 'skipped');
      if (!result.done) return finish(s, result.message);
      if (step.kind === 'handin') {
        s.trips++;
        notify({ trips: s.trips });
      }
    }
  }

  // The last run, for resume().
  let last = null;
  async function begun(earlier = null) {
    if (busy()) return;
    const s = { id: crypto.randomUUID(), stopping: false, target: null, settings: earlier?.settings ?? snap.settings, trips: earlier?.trips ?? 0 };
    session = last = s;
    notify({ phase: 'starting', message: 'Đang kiểm tra game…', outcome: null, trips: s.trips });
    try {
      await run(s);
    } catch {
      if (s.target) await escorter.command(s.target, s.id, 'stop').catch(() => {});
      finish(s, 'Tab game đã thay đổi. Đã dừng.');
    }
  }

  return {
    snapshot: () => snap,
    // Returns a function that detaches the listener. Detaching never stops anything.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    busy,
    // Keeps the player's choices, normalized, and saves them.
    saveSettings(settings) {
      saved = true;
      notify({ settings: normalizeEscortSettings(settings) });
      return storage.set({ [SETTINGS_KEY]: snap.settings });
    },
    // Runs with the saved choices.
    start: () => begun(),
    // Goes on with a run the connection cut off, from the game's own escort state.
    resume: () => last && begun(last),
    // Stops the step running. A choice already sent can still go through.
    stop() {
      const s = session;
      if (!s || s.stopping) return;
      s.stopping = true;
      notify({ phase: 'stopping', message: 'Đang dừng…' });
    },
  };
}
