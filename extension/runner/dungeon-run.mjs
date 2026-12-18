import { COMBAT_LEASE_MS } from '../game/combat-page.mjs';
import {
  addKills, crossSettings, emptyTotals, exitSpot, floorIndex, floorOutcome, floorProgressText, floorRunningOutcome, floorSettings,
  gateSpot, hudCleared, kills, leaveSettings, phaseOutcome, phaseSettings, progressText, runningOutcome,
} from '../routines/dungeon.mjs';
import { WALK_RESTARTS, WALK_RESTART_MS, walkingAgain } from '../routines/travel.mjs';

// The previous phase's last walk or cast can still be finishing when the next one starts.
const START_TRIES = 20;
const START_RETRY_MS = 300;
const WALK_LEASE_MS = 2000;

// Clears a phó bản the character is already inside. On one map: every normal monster, then the bosses,
// then the walk out through the dungeon's gate. Each phase is its own Tự Đánh session, and its kills add
// up. On a chain of floors: from the floor the character is on, each floor until its next gate opens,
// then through that gate, and out through the last floor's gate. Thiên Quan waits for manual gate
// confirmation, and only approaches the final exit if the HUD explicitly shows all kills.
// `loot` is the Tự Đánh pickup filter for every phase, or null.
// `fighter` runs the leased combat page, `walker` the leased travel page, `leaver` the page that
// confirms the leave prompt at the gate, `prober` the read-only map check, and `crosser` the page that
// waits at an open gate for the next floor.
export function createDungeonRun({ fighter, walker, leaver, prober, crosser, onState }) {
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

  async function run(s, dungeon, loot) {
    const { target, needsH5Access, message } = await fighter.prepare();
    if (s.stopping) return finish(s, 'Cancelled.');
    if (!target) return finish(s, needsH5Access ? 'Use Read skills to allow H5 access first.' : message);
    s.target = target;
    return dungeon.floors ? runFloors(s, dungeon, loot) : runMap(s, dungeon, loot);
  }

  async function runMap(s, dungeon, loot) {
    const { target } = s;
    let totals = emptyTotals();
    update({ progress: progressText(dungeon, totals) });

    for (const phase of ['clear', 'bosses']) {
      // A sweep that found nothing left ends clearing short of the expected count. A dungeon in rounds
      // has no expected count.
      const counted = kills(dungeon, totals).normals;
      const short = phase === 'bosses' && !dungeon.rounds && counted < dungeon.normals
        ? `Searched the whole map with ${counted}/${dungeon.normals} counted. ` : '';
      update({ phase, message: phase === 'clear' ? 'Clearing the monsters…' : `${short}Fighting the bosses…` });
      const started = await begin(fighter, s, phaseSettings(dungeon, phase, loot));
      if (!started.active) return finish(s, s.stopping ? 'Stopped.' : started.message);
      const { result, reason, stopped } = await follow(fighter, s, started, status => {
        const now = addKills(totals, status.progress);
        update({ message: status.message, progress: progressText(dungeon, now) });
        return runningOutcome(dungeon, phase, now, status.progress);
      });
      totals = addKills(totals, result.progress);
      update({ progress: progressText(dungeon, totals) });
      if (stopped) return finish(s, 'Stopped. A queued cast may still finish.');
      // A session can also end by itself, for example when the map closes after the last boss.
      const outcome = phaseOutcome(dungeon, phase, totals, result.progress) ?? reason;
      if (outcome !== 'done') return finish(s, outcome ?? result.message);
    }

    update({ phase: 'exit', message: `Walking out to ${dungeon.exit.sceneName}…` });
    const walk = await trip(walker, s, exitSpot(target, dungeon));
    if (walk.stopped) return finish(s, 'Stopped. The character halts on its current tile.');
    if (walk.result.arrived) return finish(s, `Cleared ${dungeon.name}. ${walk.result.message}`);
    if (s.stopping) return finish(s, 'Stopped.');
    // The walk stops at the gate while the server asks whether to leave.
    update({ message: 'Confirming the leave prompt at the gate…' });
    const leave = await trip(leaver, s, leaveSettings(dungeon));
    if (leave.stopped) return finish(s, 'Stopped. A confirmed leave may still go through.');
    finish(s, leave.result.arrived ? `Cleared ${dungeon.name}. ${leave.result.message}` : `${walk.result.message} ${leave.result.message}`);
  }

  async function runFloors(s, dungeon, loot) {
    const { target } = s;
    const here = await prober.command(target, '', 'read');
    if (s.stopping) return finish(s, 'Stopped.');
    let index = floorIndex(dungeon, here.facts?.sceneId);
    if (index < 0) return finish(s, here.facts ? `Enter ${dungeon.name} first.` : here.message);
    const { floors } = dungeon;
    for (;; index++) {
      const floor = floors[index];
      // The floor's latest progress. A moment without the HUD keeps the last reading.
      let shown = null;
      const show = progress => {
        if (progress) shown = { ...progress, hud: progress.hud ?? shown?.hud ?? null };
        update({ progress: floorProgressText(dungeon, index, shown) });
      };
      update({ phase: 'clear', message: `Clearing ${floor.mapName}…` });
      show(null);
      const started = await begin(fighter, s, floorSettings(dungeon, index, loot));
      if (!started.active) return finish(s, s.stopping ? 'Stopped.' : started.message);
      const { result, reason, stopped } = await follow(fighter, s, started, status => {
        update({ message: status.message });
        show(status.progress);
        return floorRunningOutcome(dungeon, index, shown);
      });
      show(result.progress);
      if (stopped) return finish(s, 'Stopped. A queued cast may still finish.');
      const outcome = floorOutcome(dungeon, index, shown) ?? reason;
      const next = floors[index + 1];
      // Fighting next to the gate once it opens, the client can go through on its own, which ends the
      // session. The next floor is then already reached.
      const after = await prober.command(target, '', 'read');
      if (s.stopping) return finish(s, 'Stopped.');
      const at = after.facts?.sceneId;
      if (next && at === next.sceneId) continue;
      if (outcome !== 'done') return finish(s, outcome ?? result.message);
      if (at !== floor.sceneId) return finish(s, after.facts ? `Left ${floor.mapName} before reaching its gate. Stopped.` : after.message);
      if (!next && dungeon.manualGates && !hudCleared(shown?.hud)) {
        return finish(s, `Finished sweeping ${floor.mapName}. Check the clear and take the exit to ${dungeon.exit.sceneName} yourself.`);
      }

      update({ phase: next ? 'gate' : 'exit', message: `Walking to the gate of ${floor.mapName}…` });
      const walk = await trip(walker, s, gateSpot(target, floor));
      if (walk.stopped) return finish(s, 'Stopped. The character halts on its current tile.');
      if (s.stopping) return finish(s, 'Stopped.');
      // At the gate, the client goes through on its own. The walk can end once the next map has loaded,
      // or short of the gate, and the next page says which.
      if (!next) {
        update({ message: 'Confirming the leave prompt at the gate…' });
        const leave = await trip(leaver, s, leaveSettings(floor, dungeon.exit));
        if (leave.stopped) return finish(s, 'Stopped. A confirmed leave may still go through.');
        return finish(s, leave.result.arrived
          ? `Cleared ${dungeon.name}. ${leave.result.message}`
          : `${walk.result.arrived ? '' : `${walk.result.message} `}${leave.result.message}`);
      }
      const cross = await trip(crosser, s, crossSettings(floor, next, dungeon.manualGates));
      if (cross.stopped) return finish(s, 'Stopped. The game may still take you through the gate.');
      if (s.stopping) return finish(s, 'Stopped.');
      if (!cross.result.arrived) {
        return finish(s, `${walk.result.arrived ? '' : `${walk.result.message} `}${cross.result.message}`);
      }
    }
  }

  // Runs a page to its end, showing its messages. A walk the game or server halts is walked again.
  async function trip(adapter, s, settings) {
    for (let restarts = 0; ; restarts++) {
      const started = await begin(adapter, s, settings);
      if (!started.active) return { result: started };
      const ended = await follow(adapter, s, started, status => {
        update({ message: status.message });
        return null;
      });
      if (ended.stopped || !ended.result.halted || restarts >= WALK_RESTARTS) return ended;
      update({ message: walkingAgain(ended.result.message) });
      await pause(WALK_RESTART_MS);
      if (s.stopping) return { result: ended.result, stopped: true };
    }
  }

  return {
    getState: () => state,
    async start(dungeon, loot = null) {
      if (session) return;
      const s = { id: crypto.randomUUID(), stopping: false, target: null, page: null };
      session = s;
      update({ phase: 'starting', message: 'Checking game…', progress: '' });
      try {
        await run(s, dungeon, loot);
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
