import { WALK_RESTARTS, WALK_RESTART_MS, entryFor, npcStop, quoteProblem, spotLabel, walkingAgain } from '../routines/travel.mjs';

export const APPROVAL_MS = 30000;
// A patient trip, like the walk back after a death sends the character to town, starts while the map may
// still be loading. A command the page says is worth another try is sent again this often, this many times.
const PATIENT_TRIES = 30;
const PATIENT_RETRY_MS = 1000;

// Walks back to a saved spot. A spot on a map with no portal in first walks to the NPC that sends
// players there, reads that floor's exact cost, and, for a floor that asks, waits for a one-time approval before the teleport.
// `walker` runs the leased travel page; `teleport` runs the one-shot NPC page.
// `start` resolves with whether the character arrived, and the trip's last message.
export function createReturnTrip({ walker, teleport, onState }) {
  let session = null;
  let state = { phase: 'off', message: '', quote: null };
  const update = patch => { state = { ...state, ...patch }; onState(state); };
  function finish(s, message, arrived = false) {
    if (session !== s) return;
    clearTimeout(s.timer);
    session = null;
    s.arrived = arrived;
    update({ phase: 'off', message, quote: null });
  }
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  // Sends a walker command, and when patient sends it again while the page asks for another try.
  async function patiently(s, name, settings, patient = s.patient) {
    for (let tries = 1; ; tries++) {
      const result = await walker.command(s.target, s.id, name, settings);
      if (!patient || !result.retry || tries >= PATIENT_TRIES || s.stopping) return result;
      update({ message: `${result.message} Waiting for the game…` });
      await pause(PATIENT_RETRY_MS);
    }
  }

  // One leg of the trip, walked again after the game or server halts the character. A walk started again
  // waits out the halt's last step. Resolves with the page's final result, or null if stopped.
  async function walk(s, destination) {
    for (let restarts = 0; ; restarts++) {
      const result = await leasedWalk(s, destination, s.patient || restarts > 0);
      if (!result?.halted || restarts >= WALK_RESTARTS) return result;
      update({ message: walkingAgain(result.message) });
      await pause(WALK_RESTART_MS);
      if (s.stopping) return null;
    }
  }

  // One leased walk. Resolves with the page's final result, or null if stopped or disconnected.
  async function leasedWalk(s, destination, patient) {
    let result = await patiently(s, 'start', destination, patient);
    s.vipPending = result.vipPending === true;
    if (s.stopping) {
      if (result.active) await walker.command(s.target, s.id, 'stop').catch(() => null);
      return null;
    }
    if (!result.active) return result;
    s.walking = true;
    try {
      for (;;) {
        await pause(500);
        if (s.stopping) {
          result = await walker.command(s.target, s.id, 'stop').catch(() => null);
          return null;
        }
        result = await walker.command(s.target, s.id, 'status');
        s.vipPending = result.vipPending === true;
        if (!result.active) return result;
        update({ message: result.message });
      }
    } finally {
      s.walking = false;
    }
  }

  function approval(s) {
    return new Promise(resolve => {
      s.decide = resolve;
      s.timer = setTimeout(() => resolve(false), APPROVAL_MS);
    });
  }

  async function run(s, spot) {
    const { target, needsH5Access, message } = await walker.prepare();
    if (s.stopping) return finish(s, 'Cancelled.');
    if (!target) return finish(s, needsH5Access ? 'Use Read skills to allow H5 access first.' : message);
    if (target.characterId !== spot.characterId || target.origin !== spot.origin) {
      return finish(s, 'That spot was saved for another character or server.');
    }
    s.target = target;
    const entry = entryFor(spot.sceneId);
    if (entry) {
      const here = await patiently(s, 'here');
      if (s.stopping) return finish(s, 'Cancelled.');
      if (!here.spot) return finish(s, here.message);
      if (here.spot.sceneId !== spot.sceneId) {
        update({ phase: 'on', message: `Walking to ${entry.npcName} in ${entry.npcSceneName}…` });
        const atNpc = await walk(s, npcStop(spot, entry));
        if (!atNpc) return finish(s, 'Stopped. The character halts on its current tile.');
        if (!atNpc.arrived) return finish(s, atNpc.message);

        update({ phase: 'reading', message: `Asking ${entry.npcName} for the price…` });
        const read = await teleport.command(target, s.id, 'quote', entry);
        if (s.stopping) return finish(s, 'Cancelled. Nothing was sent.');
        const problem = read.quote ? quoteProblem(read.quote, entry) : read.message;
        if (problem) return finish(s, problem);
        const { quote } = read;
        // Only a floor the user hasn't let go unattended asks first, whatever its cost.
        // The enter step still re-reads the menu and sends nothing unless the cost is unchanged.
        if (entry.approval) {
          update({ phase: 'approval', quote, message: `Approve the ${quote.name} teleport within ${APPROVAL_MS / 1000} seconds.` });
          const approved = await approval(s);
          clearTimeout(s.timer);
          s.decide = null;
          if (s.stopping || !approved) return finish(s, approved === false && !s.stopping ? 'Approval expired. Nothing was sent.' : 'Cancelled. Nothing was sent.');
        }

        update({ phase: 'entering', quote: null, message: `Teleporting to ${quote.name}…` });
        const entered = await teleport.command(target, s.id, 'enter', { ...entry, cost: quote.cost });
        if (!entered.entered) return finish(s, entered.message);
        if (s.stopping) return finish(s, `${entered.message} Stopped before walking to the spot.`);
        s.teleported = entered.message;
      }
    }
    update({ phase: 'on', message: `Walking to ${spotLabel(spot)}…` });
    const result = await walk(s, { ...spot, vipFlight: true });
    const walked = result ? result.message : s.vipPending
      ? 'Stopped. A requested VIP teleport may still happen.' : 'Stopped. The character halts on its current tile.';
    finish(s, s.teleported ? `${s.teleported} ${walked}` : walked, result?.arrived === true);
  }

  return {
    getState: () => state,
    // A patient trip waits out a loading map; see PATIENT_TRIES.
    async start(spot, { patient = false } = {}) {
      if (session) return { arrived: false, message: 'A trip is already running.' };
      const s = {
        id: crypto.randomUUID(), stopping: false, walking: false, decide: null, timer: 0, target: null, teleported: '', patient, arrived: false,
      };
      session = s;
      update({ phase: 'starting', message: 'Checking game…', quote: null });
      try {
        await run(s, spot);
      } catch {
        if (s.walking || s.target) await walker.command(s.target, s.id, 'stop').catch(() => {});
        finish(s, state.phase === 'entering'
          ? 'Lost contact during the teleport. Check the game before trying again.'
          : 'The game tab changed. Trip stopped.');
      }
      return { arrived: s.arrived, message: state.message };
    },
    approve() {
      if (state.phase === 'approval' && session?.decide) session.decide(true);
    },
    stop() {
      const s = session;
      if (!s || s.stopping) return;
      // A teleport already sent can't be taken back; the run ends once its result arrives.
      s.stopping = true;
      if (state.phase !== 'entering') update({ phase: 'stopping', message: 'Stopping…', quote: null });
      if (s.decide) s.decide(false);
    },
  };
}
