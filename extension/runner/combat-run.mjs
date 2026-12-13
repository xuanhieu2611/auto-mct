import { COMBAT_LEASE_MS } from '../game/combat-page.mjs';

export function createCombatRun(adapter, onState, onStarted = () => {}) {
  let session = null;
  let state = { phase: 'off', message: '', casts: 0 };
  const update = patch => { state = { ...state, ...patch }; onState(state); };
  function finish(s, message, casts = state.casts) {
    if (session !== s) return;
    clearTimeout(s.timer);
    session = null;
    update({ phase: 'off', message, casts });
  }
  async function stop(reason) {
    const s = session;
    if (!s || s.stopping) return;
    clearTimeout(s.timer);
    s.stopping = true;
    update({ phase: 'stopping', message: 'Stopping…' });
    if (!s.started) return; // start() will clean up when the pending reply arrives.
    await stopPage(s, reason);
  }
  async function stopPage(s, reason) {
    try {
      const result = await adapter.command(s.target, s.id, 'stop');
      finish(s, reason ?? result.message, result.casts);
    } catch {
      // No more renewals will be sent. Don't report Stop as complete until the lease expires.
      update({ message: 'Could not reach the game. Waiting for training to stop…' });
      s.timer = setTimeout(() => finish(s, 'Game disconnected. Training stopped.'), COMBAT_LEASE_MS);
    }
  }
  function monitor(s) {
    s.timer = setTimeout(async () => {
      try {
        const result = await adapter.command(s.target, s.id, 'status');
        if (session !== s || s.stopping) return;
        if (!result.active) finish(s, result.message, result.casts);
        else { update({ message: result.message, casts: result.casts }); monitor(s); }
      } catch {
        if (session === s && !s.stopping) await stop('The game tab changed. Training stopped.');
      }
    }, 500);
  }
  return {
    getState: () => state,
    stop,
    async start(settings = {}) {
      if (session) return;
      const s = { id: crypto.randomUUID(), started: false, stopping: false };
      session = s;
      update({ phase: 'starting', message: 'Checking game…', casts: 0 });
      try {
        const { target, needsH5Access, message } = await adapter.prepare();
        if (s.stopping) return finish(s, 'Cancelled.');
        if (!target) return finish(s, needsH5Access ? 'Use Read skills to allow H5 access first.' : message);
        s.target = target;
        const result = await adapter.command(target, s.id, 'start', settings);
        if (!result.active) return finish(s, result.message);
        s.started = true;
        if (s.stopping) return stopPage(s);
        update({ phase: 'on', message: result.message, casts: result.casts });
        onStarted(result, target);
        monitor(s);
      } catch {
        if (s.target) {
          s.stopping = true;
          update({ phase: 'stopping', message: 'Stopping…' });
          await stopPage(s, 'Could not start training in this game tab.');
        } else finish(s, s.stopping ? 'Cancelled.' : 'Could not open the game tab.');
      }
    },
  };
}
