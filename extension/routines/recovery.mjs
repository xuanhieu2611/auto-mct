// When a routine that ended goes on again by itself, and when a running one counts as stuck. No browser APIs.

// A routine that ends this soon after the connection dropped ended because of it. Some take a while to notice, such
// as one waiting half a minute for a map to load.
export const DROP_WINDOW_MS = 60_000;
// A routine resumed this many times in a row, each lasting under SHORT_RUN_MS, isn't resumed again.
export const SHORT_RUNS = 3;
export const SHORT_RUN_MS = 60_000;
// The game page may be loading or signing in for this long before it counts as needing the player.
export const ABSENT_MS = 2 * 60_000;
// A running routine without progress for this long is stuck.
export const STUCK_MS = 60 * 60_000;

// Whether a routine that just ended was cut off by the connection. `link` is a read by runner/connection.mjs, and
// `documentId` the page the routine ran on, if that was read. In the extension, a player who opened another tab ended
// the routine that way, not the connection.
export const wasCut = (link, documentId) => link.state !== 'away' && (link.state !== 'online'
  || (documentId != null && link.documentId !== documentId)
  || (link.droppedMs !== null && link.droppedMs < DROP_WINDOW_MS));

// Whether a routine that ended, as its session's last snapshot says, had finished what it was doing. Tự Đánh and Tự PK
// have no end of their own.
export function endedWell(name, { outcome, queue = [], results = [] }) {
  if (name === 'dungeon' || name === 'daily') {
    return results.length > 0 && results.length === queue.length && results.at(-1).outcome !== 'stopped';
  }
  return outcome === 'done' || outcome === 'skipped';
}

// What to do while a cut-off routine waits: { kind: 'resume' }, { kind: 'wait', login, message }, or
// { kind: 'stop', message }. `ran` is the origin and the IDs of the character it ran on (a match on
// another server gives the same character another ID), and `waitedMs` how long it has waited.
export function recoveryStep(link, ran, waitedMs) {
  if (link.state === 'kicked' && link.elsewhere) {
    return { kind: 'stop', message: 'Tài khoản đang được dùng ở nơi khác, nên không tự chạy tiếp.' };
  }
  if (link.state === 'online') {
    return ran.characterIds.has(link.characterId) && link.origin === ran.origin ? { kind: 'resume' }
      : { kind: 'stop', message: 'Đã đăng nhập nhân vật khác, nên không tự chạy tiếp.' };
  }
  if (link.state === 'reconnecting') return { kind: 'wait', login: false, message: 'Mất kết nối. Đang chờ game kết nối lại…' };
  if (link.state === 'kicked' || waitedMs >= ABSENT_MS) {
    const why = link.reason ? ` Game báo: ${link.reason}` : '';
    return { kind: 'wait', login: true, message: `Cần đăng nhập lại trong game.${why}` };
  }
  return { kind: 'wait', login: false, message: 'Đang chờ nhân vật vào game…' };
}

// Phases of Liên Đấu 3vs3 that only wait for teammates or the queue.
const ARENA_WAITS = new Set(['mates', 'form', 'join', 'agree', 'register', 'queue']);

// What moves when a routine gets somewhere, as text to compare: monsters killed, EXP, steps, turns, or matches. Moving
// around isn't progress. Null while the routine only waits, which isn't being stuck, and undefined when there is nothing
// to compare yet, as while training travels. `name` is a session's name and
// `snapshots` gives every session's snapshot by name.
export function progressMark(name, snapshots) {
  const snap = snapshots(name);
  const mark = (...parts) => JSON.stringify([name, ...parts]);
  switch (name) {
    case 'training': {
      const { casts, stats } = snap.training;
      if (snap.trip.phase === 'approval') return null;
      if (!stats) return undefined;
      // Without readable EXP, as at the level cap, casts say it fights.
      return mark(stats.exp ?? `casts ${casts}`);
    }
    // Tự PK casts only at players.
    case 'pk':
      return mark(snap.casts);
    case 'dungeon':
      return mark(snap.index, snap.pass, snap.phase, snap.progress);
    case 'mission':
      return mark(snap.missionId, snap.phase, snap.rounds, snap.progress);
    case 'escort':
      return mark(snap.phase, snap.trips);
    // An offline target is waited for as long as the mission lasts.
    case 'assassin':
      return snap.phase === 'offline' ? null : mark(snap.phase, snap.kills);
    case 'arena':
      return ARENA_WAITS.has(snap.phase) ? null : mark(snap.matches, ['fight', 'objective', 'leave'].includes(snap.phase));
    // The running step's own progress.
    case 'daily': {
      const step = { daily: 'mission', weekly: 'mission', dungeons: 'dungeon', gifts: null, train: null }[snap.stepId];
      const inner = step === undefined ? snap.stepId : step;
      if (!inner) return mark(snap.stepId);
      const own = progressMark(inner, snapshots);
      return typeof own === 'string' ? mark(snap.stepId, own) : own;
    }
    default:
      return null;
  }
}
