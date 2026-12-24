import { JAM_RESTARTS, JAM_RETRY_MS, WALK_RESTARTS, WALK_RESTART_MS, walkingAgain, walkingLater } from '../routines/travel.mjs';

const STOP_POLL_MS = 500;

// One leg's walks, started again after the game or server halts one. A blocked walk is routed again at once
// JAM_RESTARTS times and then every JAM_RETRY_MS; one halted otherwise, at most WALK_RESTARTS times.
export function createWalkRetry() {
  let halts = 0;
  let jams = 0;
  return {
    // Whether the walk that ended with `result` should start again, after waiting for as long as that takes. `say` shows
    // a status line, and `stopping()` ends the wait; the caller checks it before walking.
    async wait(result, say, stopping) {
      if (!result?.halted) return false;
      if (!result.jammed && halts++ >= WALK_RESTARTS) return false;
      const later = result.jammed && jams++ >= JAM_RESTARTS;
      say((later ? walkingLater : walkingAgain)(result.message));
      // Only the long wait needs to notice Stop on its way.
      const step = later ? STOP_POLL_MS : WALK_RESTART_MS;
      for (let left = later ? JAM_RETRY_MS : WALK_RESTART_MS; left > 0 && !stopping(); left -= step) {
        await new Promise(resolve => setTimeout(resolve, step));
      }
      return true;
    },
  };
}
