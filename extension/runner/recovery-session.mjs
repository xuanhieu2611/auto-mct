import { endedWell, progressMark, recoveryStep, SHORT_RUN_MS, SHORT_RUNS, STUCK_MS, wasCut } from '../routines/recovery.mjs';

// The routines that control the character, Hàng ngày first since it runs the others.
const NAMES = Object.freeze({
  daily: 'Hàng ngày', dungeon: 'Phó bản', mission: 'Nhiệm vụ', escort: 'Vận tiêu', assassin: 'Thích Khách',
  arena: 'Liên Đấu 3vs3', pk: 'Tự PK', training: 'Tự Đánh',
});
// How often things are looked at, overridable by tests:
// - poll: the connection and progress while a routine runs; wait: the connection while one waits to go on.
// - settle: from a routine's end to judging it, since one hands over to the next step or walks back after a death.
// - ready: from being back in the game to going on, while the client gets its bag and tasks again.
// - begin: for a resumed routine to be running; one that isn't is tried again, as is one that ends before that.
// - grace: after a stuck routine starts again, for its counters to start over.
const TIMING = Object.freeze({ poll: 5000, wait: 2000, settle: 1000, ready: 3000, begin: 10_000, grace: 2 * 60_000 });
// Walks blocked this many times in a row are worth telling the player about.
const JAM_ALERT = 3;

// Kết nối lại: goes on with what one account was doing after a lost connection, and starts a stuck routine again.
// It watches which routine runs through the sessions themselves, so they start and stop as ever. When one ends
// because the connection dropped, it waits for the game's own reconnect and calls that session's `resume()`, unless the
// player stopped it, a spending action was left unconfirmed, or another character or place has the account. A routine
// with no progress for an hour is stopped and resumed once, and stopped for good after another hour.
// `connection.read()` reads the game's connection, `ledger` knows the unconfirmed action, and `reload`, when given,
// reloads the game page before a stuck routine goes on. No shell gives it yet: see docs/tasks/002-recovery-and-market.md.
// The snapshot has `phase` (`off`, or `waiting` to go on), the `routine` waiting, `message`, `link` for the account's mark
// (`online`, `reconnecting`, or `login`), and `alert`, { id, message }, whose new ID is news for a player who looks elsewhere.
export function createRecoverySession({ sessions, connection, ledger, reload = null, timing = {} }) {
  const T = { ...TIMING, ...timing };
  const listeners = new Set();
  let snap = { phase: 'off', routine: null, message: '', link: 'online', alert: null };
  const notify = patch => {
    if (Object.entries(patch).every(([key, value]) => snap[key] === value)) return;
    snap = { ...snap, ...patch };
    for (const listener of listeners) listener(snap);
  };
  let alerts = 0;
  const alert = message => notify({ message, alert: { id: ++alerts, message } });
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  // The routine running or waiting to go on, or null.
  let run = null;
  let jams = 0;
  const isRunning = name => (sessions[name].running ?? sessions[name].busy)();
  const top = () => Object.keys(NAMES).find(isRunning) ?? null;

  // Every change of a routine comes here. It only notes what runs; judging an end waits for `settle`.
  function sync() {
    const name = top();
    if (name && run) {
      if (run.name === name) return;
      // Hàng ngày hands over to Tự Đánh at the spot.
      Object.assign(run, { name, mark: undefined, stillMs: 0, stuck: false });
      return;
    }
    if (!name) {
      // A stopped routine is over at once, so another can be followed.
      if (run?.stopped) {
        run = null;
        notify({ link: 'online' });
      }
      return;
    }
    const own = run = {
      name, stopped: false, documentId: null, origin: null, characterIds: new Set(),
      // Progress: what it last showed, how long that has stood still, and whether it was started again for that.
      mark: undefined, stillMs: 0, stuck: false, restarting: false, graceUntil: 0,
      // Resumes in a row that ended within a minute, when the last one began, and whether it never ran.
      shorts: 0, resumedAt: null, failed: false,
      // Why it ended, when the routine itself said so.
      halted: '',
    };
    jams = 0;
    ledger.clear();
    notify({ phase: 'off', routine: null, message: '' });
    void follow(own);
  }

  const over = own => run !== own || own.stopped;
  function end(own, message = '', alerting = false) {
    if (run !== own) return;
    run = null;
    if (own.name === 'arena' || own.name === 'daily') sessions.arena.left?.();
    notify({ phase: 'off', routine: null, message, link: 'online' });
    if (alerting) alert(message);
  }

  async function look(own) {
    const link = await connection.read();
    if (link.state === 'online' && !over(own)) {
      own.documentId = link.documentId;
      own.origin = link.origin;
      own.characterIds.add(link.characterId);
    }
    return link;
  }

  // One routine from its start to its end for good, through every time the connection cuts it off.
  async function follow(own) {
    for (;;) {
      await watch(own);
      if (over(own)) return end(own);
      const { resumedAt } = own;
      const ranMs = resumedAt === null ? Infinity : Date.now() - resumedAt;
      const { restarting } = own;
      own.restarting = false;
      if (!restarting) {
        if (endedWell(own.name, sessions[own.name].snapshot())) return end(own);
        const link = await connection.read();
        if (over(own)) return end(own);
        // A resume the game wasn't ready for ends at once; it gets another try too.
        if (!wasCut(link, own.documentId) && (own.halted || (!own.failed && ranMs >= T.begin))) {
          return end(own, own.halted, own.halted !== '');
        }
      }
      const what = ledger.pending();
      if (what) return end(own, `Mất kết nối khi đang ${what}, chưa rõ đã xong chưa. Hãy kiểm tra trong game rồi tự bắt đầu lại.`, true);
      own.shorts = ranMs < SHORT_RUN_MS ? own.shorts + 1 : 0;
      if (own.shorts >= SHORT_RUNS) return end(own, `${NAMES[own.name]} đã chạy tiếp ${SHORT_RUNS} lần mà đều dừng ngay. Hãy kiểm tra trong game.`, true);
      if (!await wait(own, restarting)) return end(own);
      own.resumedAt = Date.now();
      own.halted = '';
      own.stillMs = 0;
      notify({ phase: 'off', routine: null, message: `Đã chạy tiếp ${NAMES[own.name]}.`, link: 'online' });
      Promise.resolve().then(() => (over(own) ? null : sessions[own.name].resume())).catch(() => {});
      const until = Date.now() + T.begin;
      while (!over(own) && !top() && Date.now() < until) await pause(Math.min(T.settle, 100));
      own.failed = !top();
    }
  }

  // Until the routine has ended: keeps the account's mark, and measures progress.
  async function watch(own) {
    let at = Date.now();
    let polledAt = -Infinity;
    for (;;) {
      if (over(own)) return;
      if (!top()) {
        await pause(T.settle);
        if (over(own) || !top()) return;
        continue;
      }
      if (Date.now() - polledAt < T.poll) {
        await pause(Math.min(T.poll, T.settle));
        continue;
      }
      polledAt = Date.now();
      const link = await look(own);
      if (over(own) || !top()) continue;
      notify({ link: { reconnecting: 'reconnecting', kicked: 'login' }[link.state] ?? 'online' });
      // A computer that slept in between didn't run the routine either.
      const passed = Math.min(Date.now() - at, T.poll * 3);
      at = Date.now();
      if (link.state === 'online') measure(own, passed);
    }
  }

  function measure(own, passed) {
    const mark = progressMark(own.name, name => sessions[name].snapshot());
    if (mark === null) return;
    if (mark !== undefined && mark !== own.mark) {
      const first = own.mark === undefined;
      own.mark = mark;
      if (own.stuck && (first || Date.now() < own.graceUntil)) return;
      own.stuck = false;
      own.stillMs = 0;
      return;
    }
    own.stillMs += passed;
    if (own.stillMs < STUCK_MS) return;
    own.stillMs = 0;
    const { name } = own;
    if (own.stuck || ledger.pending()) {
      own.stopped = true;
      alert(`${NAMES[name]} không có tiến triển trong ${STUCK_MS / 60_000} phút nên đã dừng. Hãy kiểm tra trong game.`);
      halt(name);
      return;
    }
    own.stuck = own.restarting = true;
    halt(name);
  }
  function halt(name) {
    if (name === 'training') void sessions.training.stopTrip();
    void sessions[name].stop();
  }

  // Waits until the character is back in the game. False when it won't go on.
  async function wait(own, restarting) {
    const began = Date.now();
    let told = false;
    if (restarting) {
      own.mark = undefined;
      own.graceUntil = Date.now() + T.grace;
      notify({ phase: 'waiting', routine: NAMES[own.name], message: `${NAMES[own.name]} không có tiến triển trong ${STUCK_MS / 60_000} phút. Đang chạy lại…` });
      if (reload) await reload();
    }
    for (;;) {
      const link = await connection.read();
      if (over(own)) return false;
      const step = recoveryStep(link, own, Date.now() - began);
      if (step.kind === 'stop') {
        end(own, step.message, true);
        return false;
      }
      if (step.kind === 'resume') {
        await pause(T.ready);
        if (over(own)) return false;
        const again = await look(own);
        if (over(own)) return false;
        if (recoveryStep(again, own, 0).kind === 'resume') return true;
        continue;
      }
      notify({ phase: 'waiting', routine: NAMES[own.name], message: step.message, link: step.login ? 'login' : 'reconnecting' });
      if (step.login && !told) {
        told = true;
        alert(`${step.message} ${NAMES[own.name]} sẽ tự chạy tiếp khi nhân vật vào game.`);
      }
      await pause(T.wait);
    }
  }

  const detach = Object.keys(NAMES).map(name => sessions[name].subscribe(sync));
  const session = {
    snapshot: () => snap,
    // Returns a function that detaches the listener. Detaching never stops anything.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    // A routine waiting to go on holds the others, as when it runs.
    busy: () => snap.phase !== 'off',
    // The player stopped the routine, or the wait to go on: nothing starts again by itself.
    stop() {
      if (!run) return;
      run.stopped = true;
      if (snap.phase === 'off') return;
      end(run, 'Đã dừng. Không tự chạy tiếp.');
    },
    // How each walk of the account ends, for telling the player once about a way that stays blocked.
    walked(name, result) {
      if (result.active) return;
      if (result.arrived) jams = 0;
      if (result.jammed && ++jams === JAM_ALERT) alert(`Nhân vật bị kẹt đường. ${result.message} Sẽ tự thử lại mỗi 5 phút.`);
    },
    // News from the routine itself. With `stopped`, it is why the routine ends, told only if it wasn't the connection
    // that ended it.
    trouble(message, { stopped = false } = {}) {
      if (!run || run.stopped) return;
      if (stopped) run.halted = message;
      else alert(message);
    },
    // Whether the connection just dropped, for a session that must tell its teammates.
    cut: async () => run !== null && !run.stopped && !ledger.pending() && wasCut(await connection.read(), run.documentId),
    close() {
      session.stop();
      for (const off of detach) off();
    },
  };
  return session;
}
