import { entryFor, npcStop, quoteProblem, spotLabel } from '../routines/travel.mjs';

export const APPROVAL_MS = 30000;

// Walks back to a saved spot. A spot on a map with no portal in first walks to the NPC that sends
// players there, reads that floor's exact cost, and waits for a one-time approval before the teleport.
// `walker` runs the leased travel page; `teleport` runs the one-shot NPC page.
export function createReturnTrip({ walker, teleport, onState }) {
  let session = null;
  let state = { phase: 'off', message: '', quote: null };
  const update = patch => { state = { ...state, ...patch }; onState(state); };
  function finish(s, message) {
    if (session !== s) return;
    clearTimeout(s.timer);
    session = null;
    update({ phase: 'off', message, quote: null });
  }
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  // One leased walk. Resolves with the page's final result, or null if stopped or disconnected.
  async function walk(s, destination) {
    let result = await walker.command(s.target, s.id, 'start', destination);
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
      const here = await walker.command(target, s.id, 'here');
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
        // Like the in-game Cổ Mộ Mật Thất panel, only a floor that costs đồng asks first.
        // The enter step still re-reads the menu and sends nothing unless the cost is unchanged.
        if (quote.cost > 0) {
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
    const result = await walk(s, spot);
    const walked = result ? result.message : 'Stopped. The character halts on its current tile.';
    finish(s, s.teleported ? `${s.teleported} ${walked}` : walked);
  }

  return {
    getState: () => state,
    async start(spot) {
      if (session) return;
      const s = { id: crypto.randomUUID(), stopping: false, walking: false, decide: null, timer: 0, target: null, teleported: '' };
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
