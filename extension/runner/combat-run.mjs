import { COMBAT_LEASE_MS } from '../game/combat-page.mjs';

// An automatic start, like training again after walking back, can come just as the last walk ends.
const PATIENT_TRIES = 20;
const PATIENT_RETRY_MS = 300;

// `onEnded` gets the page's final status when a session ends by itself, not by Stop.
// `beforeStatus` may check a training supply while combat keeps ticking, and return a stop reason.
export function createCombatRun(adapter, onState, onStarted = () => {}, onEnded = () => {}, onStatus = () => {}, beforeStatus = () => null) {
  let session = null;
  let state = { phase: 'off', message: '', casts: 0, events: [], stats: null };
  const update = patch => { state = { ...state, ...patch }; onState(state); };
  // The last metrics stay on screen after a session ends, until the next start.
  function finish(s, message, { casts = state.casts, events = state.events, stats = state.stats } = state) {
    if (session !== s) return;
    clearTimeout(s.timer);
    session = null;
    update({ phase: 'off', message, casts, events, stats });
  }
  async function stop(reason) {
    const s = session;
    if (!s || s.stopping) return;
    clearTimeout(s.timer);
    s.stopping = true;
    update({ phase: 'stopping', message: 'Đang dừng…' });
    if (!s.started) return; // start() will clean up when the pending reply arrives.
    await stopPage(s, reason);
  }
  async function stopPage(s, reason) {
    try {
      const result = await adapter.command(s.target, s.id, 'stop');
      finish(s, reason ?? result.message, result);
    } catch {
      // No more renewals will be sent. Don't report Stop as complete until the lease expires.
      update({ message: 'Không liên lạc được với game. Đang chờ Tự Đánh dừng…' });
      s.timer = setTimeout(() => finish(s, 'Mất kết nối với game. Tự Đánh đã dừng.'), COMBAT_LEASE_MS);
    }
  }
  function monitor(s) {
    s.timer = setTimeout(async () => {
      try {
        const result = await adapter.command(s.target, s.id, 'status');
        if (session !== s || s.stopping) return;
        const check = beforeStatus(result);
        if (check) {
          const problem = await check;
          if (session !== s || s.stopping) return;
          if (problem) {
            if (result.active) await stop(problem);
            else finish(s, problem, result);
            return;
          }
        }
        if (!result.active) {
          finish(s, result.message, result);
          onEnded(result);
        } else {
          update({ message: result.message, casts: result.casts, events: result.events, stats: result.stats });
          monitor(s);
          onStatus(result);
        }
      } catch {
        if (session === s && !s.stopping) await stop('Tab game đã thay đổi. Tự Đánh đã dừng.');
      }
    }, 500);
  }
  return {
    getState: () => state,
    stop,
    // A patient start sends the start again while the page asks for another try.
    async start(settings = {}, { patient = false, target: pinned } = {}) {
      if (session) return;
      const s = { id: crypto.randomUUID(), started: false, stopping: false };
      session = s;
      update({ phase: 'starting', message: 'Đang kiểm tra game…', casts: 0, events: [], stats: null });
      try {
        const { target, message } = pinned ? { target: pinned } : await adapter.prepare();
        if (s.stopping) return finish(s, 'Đã hủy.');
        if (!target) return finish(s, message);
        s.target = target;
        let result = await adapter.command(target, s.id, 'start', settings);
        for (let tries = 1; patient && !result.active && result.retry && tries < PATIENT_TRIES && !s.stopping; tries++) {
          await new Promise(resolve => setTimeout(resolve, PATIENT_RETRY_MS));
          if (s.stopping) return finish(s, 'Đã hủy.');
          result = await adapter.command(target, s.id, 'start', settings);
        }
        if (!result.active) return finish(s, result.message, { casts: 0, events: result.events, stats: null });
        s.started = true;
        if (s.stopping) return stopPage(s);
        update({ phase: 'on', message: result.message, casts: result.casts, events: result.events, stats: result.stats });
        onStarted(result, target, s.id);
        monitor(s);
      } catch {
        if (s.target) {
          s.stopping = true;
          update({ phase: 'stopping', message: 'Đang dừng…' });
          await stopPage(s, 'Không bắt đầu được Tự Đánh trong tab game này.');
        } else finish(s, s.stopping ? 'Đã hủy.' : 'Không mở được tab game.');
      }
    },
  };
}
