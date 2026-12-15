import { COMBAT_LEASE_MS } from '../game/combat-page.mjs';
import { addKills, emptyTotals, exitSpot, phaseOutcome, phaseSettings, progressText } from '../routines/dungeon.mjs';

// The previous phase's last walk or cast can still be finishing when the next one starts.
const START_TRIES = 20;
const START_RETRY_MS = 300;
const WALK_LEASE_MS = 2000;

// Clears a phó bản the character is already inside: every normal monster, then the bosses, then the
// walk out through the dungeon's gate. Each phase is its own Tự Đánh session, and its kills add up.
// `fighter` runs the leased combat page, `walker` the leased travel page.
export function createDungeonRun({ fighter, walker, onState }) {
  let session = null;
  let state = { phase: 'off', message: '', progress: '' };
  const update = patch => { state = { ...state, ...patch }; onState(state); };
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  function finish(s, message) {
    if (session !== s) return;
    session = null;
    update({ phase: 'off', message });
  }

  async function begin(adapter, s, settings) {
    for (let tries = 1; ; tries++) {
      const result = await adapter.command(s.target, s.id, 'start', settings);
      if (result.active) s.page = adapter;
      if (result.active || !result.retry || tries >= START_TRIES || s.stopping) return result;
      await pause(START_RETRY_MS);
    }
  }

  // Stops the running page and returns its final status. If the game can't be reached, the page
  // stops on its own once the lease runs out, so wait for that before saying so.
  async function halt(adapter, s, last) {
    try {
      return await adapter.command(s.target, s.id, 'stop');
    } catch {
      update({ message: 'Could not reach the game. Waiting for it to stop…' });
      await pause(adapter === fighter ? COMBAT_LEASE_MS : WALK_LEASE_MS);
      return { ...last, active: false };
    } finally {
      s.page = null;
    }
  }

  // Renews a running page until it ends, `check` gives a reason to end it, or Stop is pressed.
  async function follow(adapter, s, result, check) {
    for (;;) {
      if (!result.active) {
        s.page = null;
        return { result, reason: null };
      }
      const reason = check(result);
      if (reason) return { result: await halt(adapter, s, result), reason };
      await pause(500);
      if (s.stopping) return { result: await halt(adapter, s, result), reason: null, stopped: true };
      result = await adapter.command(s.target, s.id, 'status');
    }
  }

  async function run(s, dungeon) {
    const { target, needsH5Access, message } = await fighter.prepare();
    if (s.stopping) return finish(s, 'Cancelled.');
    if (!target) return finish(s, needsH5Access ? 'Use Read skills to allow H5 access first.' : message);
    s.target = target;
    let totals = emptyTotals();
    update({ progress: progressText(dungeon, totals) });

    for (const phase of ['clear', 'bosses']) {
      // A sweep that found nothing left ends clearing short of the expected count.
      const short = phase === 'bosses' && totals.normals < dungeon.normals
        ? `Searched the whole map with ${totals.normals}/${dungeon.normals} counted. ` : '';
      update({ phase, message: phase === 'clear' ? 'Clearing the monsters…' : `${short}Fighting the bosses…` });
      const started = await begin(fighter, s, phaseSettings(dungeon, phase));
      if (!started.active) return finish(s, s.stopping ? 'Stopped.' : started.message);
      const { result, reason, stopped } = await follow(fighter, s, started, status => {
        const now = addKills(totals, status.progress);
        update({ message: status.message, progress: progressText(dungeon, now) });
        return phaseOutcome(dungeon, phase, now, status.progress);
      });
      totals = addKills(totals, result.progress);
      update({ progress: progressText(dungeon, totals) });
      if (stopped) return finish(s, 'Stopped. A queued cast may still finish.');
      // A session can also end by itself, for example when the map closes after the last boss.
      const outcome = phaseOutcome(dungeon, phase, totals, result.progress) ?? reason;
      if (outcome !== 'done') return finish(s, outcome ?? result.message);
    }

    update({ phase: 'exit', message: `Walking out to ${dungeon.exit.sceneName}…` });
    const walked = await begin(walker, s, exitSpot(target, dungeon));
    if (!walked.active) return finish(s, walked.arrived ? `Cleared ${dungeon.name}. ${walked.message}` : walked.message);
    const { result, stopped } = await follow(walker, s, walked, status => {
      update({ message: status.message });
      return null;
    });
    if (stopped) return finish(s, 'Stopped. The character halts on its current tile.');
    finish(s, result.arrived ? `Cleared ${dungeon.name}. ${result.message}` : result.message);
  }

  return {
    getState: () => state,
    async start(dungeon) {
      if (session) return;
      const s = { id: crypto.randomUUID(), stopping: false, target: null, page: null };
      session = s;
      update({ phase: 'starting', message: 'Checking game…', progress: '' });
      try {
        await run(s, dungeon);
      } catch {
        if (s.page) await s.page.command(s.target, s.id, 'stop').catch(() => {});
        finish(s, 'The game tab changed. Stopped.');
      }
    },
    stop() {
      const s = session;
      if (!s || s.stopping) return;
      s.stopping = true;
      update({ phase: 'stopping', message: 'Stopping…' });
    },
  };
}
