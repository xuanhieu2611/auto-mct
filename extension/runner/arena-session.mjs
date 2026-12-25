import { COMBAT_LEASE_MS } from '../game/combat-page.mjs';
import {
  AFTER, DONE, DROP_SKIP_MS, EXIT_AFTER_MS, FORMING, HOURS_TEXT, MATCH, MIN_LEVEL, STOPPED, WAITING, arenaFight, arenaOpen,
  arenaSummary, arenaTeam, dropsNear, formStep, gone, joinStep, limitReached, matchStep, normalizeArenaSettings, phaseRound, playing, readyPhase,
  running, skipFor, teamNames, teamPhase,
} from '../routines/arena.mjs';
import { loadPkSettings } from '../side-panel/pk-settings.mjs';

// Where the player's Liên Đấu 3vs3 choices are saved, in the account's own `storage.local`.
const SETTINGS_KEY = 'arenaSettings';
const PAGE_LEASE_MS = 2000;
// How long things may take, overridable by tests:
// - poll: between page and fight renewals; look: between reads while waiting for the queue, the match, or its end.
// - mates: for the three accounts of the team to be running; prompt: for the team, when a member starts with the
//   registration prompt already showing; join: for the members to come into the team, and for a member to be invited;
//   agree: for a member to see the leader's registration, and for the leader to hear the members are ready; next: for a
//   member to hear of the leader's next round. A teammate in a match or reading its bag gets up to match + leave more.
// - queue: from registering to the match; quiet: a queue gone this long without a match (the icon goes a little
//   before the arena map loads); match: one match; exit: from the result window showing to pressing Thoát thi đấu, if
//   the game hasn't sent the character back by then; leave: from the match's end to being back home.
// - leftover: an item near that Tự Đánh isn't picking up for this long, more than its wait after a refused pickup, no
//   longer holds up the match's objectives.
// - startRetry and startTries: a page asking for another try, like Tự Đánh while the arena map loads.
const TIMING = Object.freeze({
  poll: 300, look: 1000, mates: 2 * 60_000, prompt: 10_000, join: 2 * 60_000, agree: 2 * 60_000, next: 5 * 60_000,
  queue: 6 * 60_000, quiet: 30_000, match: 20 * 60_000, exit: EXIT_AFTER_MS, leave: 3 * 60_000, leftover: 2500, startRetry: 300,
  startTries: 20,
});
// Tự Đánh may fail to start this many times in a row inside a match before the run gives up. One that started and then
// ended on its own, such as when a revive reloads the map, is always started again: a match has many deaths.
const FIGHT_RESTARTS = 5;
// The status while a match objective's page step starts.
const OBJECTIVE_TEXT = Object.freeze({ capture: 'Đang tới cờ…', charm: 'Đang tới Thần Phù…', walk: 'Đang tới chỗ boss…' });
// A step of forming the team that leaves it exactly as it was this many times in a row isn't working.
const SAME_STEP_LIMIT = 2;

// One account's Liên Đấu 3vs3, apart from any panel. It owns the player's saved choices and the run. The three accounts
// of a team each run it, and coordinate through `team`, the app's channel (teamOf(api)): each publishes its character
// name, its role (leader with Làm đội trưởng on, else member), and its phase, and the team is the three accounts
// running it at once (arenaTeam), fixed for the run once found. The leader forms the game's team, kicks anyone else,
// and presses Bắt đầu; the members accept its invite and agree to its registration; each plays its matches (flags on
// Vân Đài, Thần Phù, the boss spot, else Tự Đánh, jumping as the player's Tự PK settings say), presses the result's
// Thoát thi đấu once if the game doesn't send it back, and then reads its Túi Liên Đấu. A run may start at any point:
// in a match it plays that match first, and queued it waits for the match; a member with the leader's registration
// prompt showing agrees to it once it has found the team, else leaves it to the player. A run ends when the arena's
// hours end, with Dừng khi đủ danh vọng at the day's danh vọng limit, or when a teammate ends. Each page step is confirmed
// before the next; none is retried but Bắt đầu, once, when the game gave no sign of it. The snapshot's `outcome` says how the last run ended, for Hàng ngày: `done` after
// a match, `skipped` with nothing to do now (the arena closed, the limit reached), else `stopped`; its `team` is the
// team found, { leader, members }, or null. `available` is false in the extension, which has no teammates, and the
// panel then hides the control. `arena` runs the arena page and `fighter` the combat page; `clock` tells the time for
// the arena's hours. `cut` says whether the connection just dropped: a run it ended goes on once back, so its teammates
// keep waiting as for one in a match, until `left()`. A run controls the character.
export function createArenaSession({ arena, fighter, storage, team, cut = async () => false, timing = {}, clock = () => Date.now() }) {
  const T = { ...TIMING, ...timing };
  const listeners = new Set();
  let snap = {
    phase: 'off', message: '', outcome: null, matches: 0, role: null, team: null, available: team.available === true,
    settings: normalizeArenaSettings(null),
  };
  const notify = patch => {
    snap = { ...snap, ...patch };
    for (const listener of listeners) listener(snap);
  };
  let saved = false;
  void Promise.resolve().then(() => storage.get(SETTINGS_KEY)).then(({ [SETTINGS_KEY]: settings }) => {
    if (!saved) notify({ settings: normalizeArenaSettings(settings) });
  }, () => {});
  let session = null;
  // The last round this account led: rounds only go up, even across runs (see routines/arena.mjs).
  let ledRound = 0;
  const busy = () => session !== null;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const publish = (patch) => {
    try {
      team.publish(patch);
    } catch {
      // The channel refuses only malformed values; our own are short.
    }
  };

  async function ended(s, message, outcome) {
    const away = (outcome ?? 'stopped') === 'stopped' && !s.stopping && await cut().catch(() => false);
    finish(s, message, outcome, away && !s.stopping);
  }
  function finish(s, message, outcome = 'stopped', away = false) {
    if (session !== s) return;
    session = null;
    if (s.self) publish(away ? { phase: MATCH } : { phase: outcome === 'stopped' ? STOPPED : DONE, role: null });
    notify({ phase: 'off', message, outcome });
  }

  async function begin(adapter, s, settings) {
    for (let tries = 1; ; tries++) {
      if (s.stopping) return { active: false, message: 'Đã dừng.' };
      const result = await adapter.command(s.target, s.id, 'start', settings);
      if (result.active) s.page = adapter;
      if (!result.retry || result.active || tries >= T.startTries) return result;
      await pause(T.startRetry);
    }
  }

  // Stops a running page and returns its final status. A page the game can't reach stops on its own once its lease
  // runs out, so that is waited for.
  async function halt(adapter, s, last) {
    try {
      return await adapter.command(s.target, s.id, 'stop');
    } catch {
      notify({ message: 'Không liên lạc được với game. Đang chờ nó dừng…' });
      await pause(adapter === fighter ? COMBAT_LEASE_MS : PAGE_LEASE_MS);
      return { ...last, active: false };
    } finally {
      s.page = null;
    }
  }

  // Renews a running page until it ends, `check(result)` gives a reason to end it, or Stop is pressed.
  async function follow(adapter, s, result, check = async () => null) {
    for (;;) {
      if (!result.active) {
        s.page = null;
        return { result, reason: null };
      }
      notify({ message: result.message });
      const reason = await check(result);
      if (reason) return { result: await halt(adapter, s, result), reason };
      await pause(T.poll);
      if (s.stopping) return { result: await halt(adapter, s, result), reason: null, stopped: true };
      result = await adapter.command(s.target, s.id, 'status');
    }
  }

  // One arena page step to its end. A step that waits on teammate `watch`, such as for its invite, ends early if that
  // teammate ends or leaves, with `mate` set to its state.
  async function pageStep(s, settings, watch = null) {
    const started = await begin(arena, s, settings);
    if (!started.active) return started;
    const { result, reason, stopped } = await follow(arena, s, started, async () => (watch && gone(team.read(watch)) ? 'mate' : null));
    if (reason === 'mate') return { ...result, done: false, mate: { name: watch, state: team.read(watch) } };
    return stopped ? { ...result, stopped: true } : result;
  }

  // Who a match spares: the team once found, else this account and whoever runs Liên Đấu 3vs3 now. Tự Đánh spares the
  // game's team on its own too.
  const spared = s => (s.team ? teamNames(s.team) : [s.self, ...team.others().filter(running).map(state => state.name)]);
  async function look(s) {
    const { facts } = await arena.command(s.target, '', 'read', { names: spared(s) }).catch(() => ({}));
    if (facts) followCharacter(s, facts);
    return facts ?? null;
  }

  // A match can be played on another server, where the same character has another ID until it is back home, so the steps
  // and Tự Đánh go on with the ID it has now. Outside the arena, only the character this run started with is followed.
  function followCharacter(s, { characterId, arena: inMatch, name }) {
    if (!characterId || characterId === s.target.characterId) return;
    if (!inMatch && name !== s.self) throw new Error('Another character is in the game');
    s.target = { ...s.target, characterId };
  }

  async function read(s) {
    for (let tries = 1; !s.stopping; tries++) {
      const result = await arena.command(s.target, '', 'read', {});
      if (result.facts) return result.facts;
      if (!result.retry || tries >= T.startTries) return null;
      await pause(T.startRetry);
    }
    return null;
  }

  // How a teammate that ended or left ends this run, or null while it still runs.
  function mateEnd(s, name, state) {
    if (!state) return { end: [`Không thấy ${name} chạy Liên Đấu 3vs3 trong ứng dụng.`] };
    if (state.phase === STOPPED) return { end: [`${name} đã dừng Liên Đấu 3vs3.`] };
    if (state.phase === DONE) return { end: [`${name} đã xong Liên Đấu 3vs3.`, s.matches ? 'done' : 'skipped'] };
    return null;
  }

  // How a page step that didn't finish ends the run.
  const failed = (s, result) => (result.mate ? mateEnd(s, result.mate.name, result.mate.state)
    : { end: [s.stopping || result.stopped ? 'Đã dừng.' : result.message] });

  // Waits until `test(state)` holds for teammate `name`, or it ends or leaves. Returns null to go on, else { end }.
  // The time doesn't run while the teammate plays a match or reads its bag, up to T.match + T.leave more in all, and
  // starts again in full once it is done there: an account that started in a match comes back later than the others.
  async function waitMate(s, name, test, timeoutMs, waiting) {
    notify({ message: waiting });
    const cap = Date.now() + timeoutMs + T.match + T.leave;
    let deadline = Date.now() + timeoutMs;
    for (;;) {
      const away = playing(team.read(name));
      const { state, timedOut, stopped } = await team.wait(name, now => gone(now) || test(now) || playing(now) !== away,
        { timeoutMs: Math.max(0, (away ? cap : deadline) - Date.now()), signal: s.abort.signal });
      if (stopped || s.stopping) return { end: ['Đã dừng.'] };
      const ended = mateEnd(s, name, state);
      if (ended) return ended;
      if (test(state)) return null;
      if (timedOut) return { end: [`${name} chưa sẵn sàng.`] };
      if (away) deadline = Math.min(cap, Date.now() + timeoutMs);
    }
  }

  // Finds the team among the accounts running Liên Đấu 3vs3, waiting up to `timeoutMs` for exactly one leader and two
  // members, this account included, and fixes it for the run as `s.team`. Returns null once found, else { end }, with
  // `timedOut` set when the time ran out.
  async function discover(s, timeoutMs) {
    const self = { name: s.self, role: s.role };
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const found = arenaTeam(self, team.others());
      if (found.kind === 'ready') {
        s.team = found.team;
        notify({ team: found.team });
        return null;
      }
      if (found.kind === 'stop') return { end: [found.message] };
      notify({ phase: 'mates', message: found.message });
      const { timedOut, stopped } = await team.waitOthers(
        others => arenaTeam(self, others).message !== found.message,
        { timeoutMs: Math.max(0, deadline - Date.now()), signal: s.abort.signal },
      );
      if (stopped || s.stopping) return { end: ['Đã dừng.'] };
      if (timedOut) return { end: [`Chờ ${timeoutMs / 60_000} phút mà ${found.missing}.`], timedOut: true };
    }
  }

  // The team window's word on the team.
  async function roster(s) {
    const result = await pageStep(s, { op: 'roster' });
    return result.done ? { roster: result.roster } : failed(s, result);
  }

  // The leader: a team of exactly the three, led by it.
  async function form(s) {
    const invited = [];
    let since = null;
    let last = '';
    let repeats = 0;
    for (;;) {
      if (s.stopping) return { end: ['Đã dừng.'] };
      const read = await roster(s);
      if (read.end) return read;
      const step = formStep(s.team, s.self, read.roster, invited);
      if (step.kind === 'ready') return null;
      if (step.kind === 'stop') return { end: [step.message] };
      if (step.kind === 'wait') {
        since ??= Date.now();
        const left = step.missing.find(name => gone(team.read(name)));
        if (left) return { end: [`${left} không còn chạy Liên Đấu 3vs3.`] };
        if (Date.now() - since >= T.join) return { end: [`${step.missing.join(', ')} chưa vào nhóm.`] };
        notify({ phase: 'form', message: `Đang chờ ${step.missing.join(', ')} vào nhóm…` });
        await pause(T.look);
        continue;
      }
      const signature = JSON.stringify([step, read.roster]);
      repeats = signature === last ? repeats + 1 : 0;
      last = signature;
      if (repeats >= SAME_STEP_LIMIT) return { end: ['Bước vừa rồi không làm thay đổi nhóm. Đã dừng.'] };
      notify({ phase: 'form' });
      const result = await pageStep(s, { op: step.kind, ...(step.name ? { name: step.name } : {}) });
      if (!result.done) return failed(s, result);
      if (step.kind === 'invite') invited.push(step.name);
    }
  }

  // A member: in the leader's team. Out of it, it waits for the leader to be forming the team before it waits for the
  // invite, since the leader may still be in a match or reading its bag.
  async function join(s) {
    const { leader } = s.team;
    for (let tries = 0; tries < 2; tries++) {
      if (s.stopping) return { end: ['Đã dừng.'] };
      const read = await roster(s);
      if (read.end) return read;
      const step = joinStep(s.team, s.self, read.roster);
      if (step.kind === 'joined') return null;
      if (step.kind === 'stop' || tries) return { end: [step.message ?? 'Chưa vào được nhóm của đội trưởng.'] };
      notify({ phase: 'join' });
      const forming = now => now.phase === FORMING || phaseRound(now.phase, 'team') !== null;
      const waited = await waitMate(s, leader, forming, T.next, `Đang chờ ${leader} lập nhóm…`);
      if (waited) return waited;
      const result = await pageStep(s, { op: 'join', leader, waitMs: T.join }, leader);
      if (!result.done) return failed(s, result);
    }
    return null;
  }

  // A member that starts with a registration prompt showing: it agrees once if the team is found in a short while and
  // the leader runs (the page checks the prompt names exactly the three, from the leader); otherwise it presses
  // nothing, and the match step waits for the queue the player may still join. Returns null to go on, else { end }.
  async function agreeShown(s) {
    const found = await discover(s, T.prompt);
    if (found && !found.timedOut) return found;
    if (found) {
      notify({ message: 'Chưa thấy đủ đội trong ứng dụng. Auto MCT không bấm lời báo danh; hãy tự chọn trong game.' });
      return null;
    }
    const { leader } = s.team;
    s.round = phaseRound(team.read(leader)?.phase, 'team') ?? s.round;
    publish({ phase: readyPhase(s.round) });
    notify({ phase: 'agree' });
    const result = await pageStep(s, { op: 'agree', leader, names: teamNames(s.team), waitMs: T.agree }, leader);
    return result.done ? null : failed(s, result);
  }

  // From the registration to the end of the match, and back home. In the match, matchStep picks each next objective:
  // a capture, a pickup, or the boss walk runs as one arena page step with Tự Đánh stopped, and a failed one is passed
  // over for a while (a failed walk for the rest of the match); otherwise Tự Đánh fights until an objective comes up.
  async function match(s) {
    publish({ phase: MATCH });
    notify({ phase: 'queue', message: 'Đang chờ ghép trận…' });
    const queuedAt = Date.now();
    let quietSince = null;
    for (;;) {
      if (s.stopping) return { end: ['Đã dừng.'] };
      const facts = await look(s);
      if (facts?.arena && !facts.loading) break;
      if (facts) {
        const waiting = facts.queued || facts.confirm || facts.arena;
        quietSince = waiting ? null : quietSince ?? Date.now();
        if (quietSince !== null && Date.now() - quietSince >= T.quiet) {
          return { end: ['Hàng chờ Liên Đấu 3vs3 đã kết thúc mà không vào trận.'] };
        }
      }
      if (Date.now() - queuedAt >= T.queue) return { end: [`Chờ ${T.queue / 60_000} phút chưa vào trận.`] };
      await pause(T.look);
    }
    // The match: each pass reads the facts and plays the next objective, or fights with Tự Đánh until one comes up.
    const began = Date.now();
    const skips = new Map();
    let walkFailed = false;
    let resultAt = null;
    // The match is over once its result window shows or the character has left the arena.
    const ended = (facts) => {
      if (facts?.arena && facts.result) resultAt ??= Date.now();
      return !!facts && (!facts.arena || facts.result);
    };
    const next = (facts) => {
      if (!facts.match) return { kind: 'fight' };
      const step = matchStep(facts.match, s.settings, facts.sceneId, skips, Date.now());
      return step.kind === 'walk' && walkFailed ? { kind: 'fight' } : step;
    };
    // Whether an objective is still there to take, read afresh.
    const still = async (kind, target) => {
      const facts = await look(s);
      if (!facts?.match || ended(facts)) return false;
      if (kind === 'capture') return facts.match.flags.some(flag => flag.id === target.id && !flag.ours);
      if (kind === 'charm') return facts.match.charms.some(charm => charm.id === target.id);
      return true;
    };
    const slow = () => ({ end: [`Trận Liên Đấu 3vs3 quá ${T.match / 60_000} phút.`] });
    for (let restarts = 0; ;) {
      if (s.stopping) return { end: ['Đã dừng.'] };
      if (Date.now() - began >= T.match) return slow();
      const facts = await look(s);
      if (ended(facts)) break;
      // The game revives in the arena. Tự Đánh can't start on a dead character, so that isn't one of its failed starts.
      if (facts?.dead) {
        notify({ phase: 'fight', message: 'Đang chờ game hồi sinh…' });
        await pause(T.look);
        continue;
      }
      const step = facts ? next(facts) : { kind: 'wait' };
      if (step.kind === 'wait') {
        await pause(T.look);
        continue;
      }
      if (step.kind !== 'fight') {
        const { kind, ...target } = step;
        notify({ phase: 'objective', message: OBJECTIVE_TEXT[kind] });
        const result = await pageStep(s, { op: kind, ...(kind === 'walk' ? { tx: target.tx, ty: target.ty } : { id: target.id }) });
        if (result.failed) {
          if (kind === 'walk') walkFailed = true;
          else skips.set(target.id, Date.now() + skipFor(kind));
        } else if (!result.done && (s.stopping || result.stopped || result.uncertain || await still(kind, target))) {
          // Anything but the object having gone, turned ours, or the match ending (a teammate's capture or pickup, a
          // step the page refused a moment late) stops the run: a dialog, a changed connection, a client that can't.
          return failed(s, result);
        }
        continue;
      }
      notify({ phase: 'fight', message: 'Đang đấu…' });
      const started = await begin(fighter, s, arenaFight(s.settings, s.training));
      if (s.stopping) return { end: ['Đã dừng.'] };
      let reason = null;
      if (started.active) {
        restarts = 0;
        let readAt = 0;
        let left = new Map();
        const followed = await follow(fighter, s, started, async ({ looting }) => {
          if (Date.now() - began >= T.match) return 'slow';
          if (Date.now() - readAt < T.look) return null;
          readAt = Date.now();
          const now = await look(s);
          if (ended(now)) return 'over';
          // An objective waits while Tự Đánh still has items to pick up, but not for one it leaves, such as one no
          // walk reaches.
          if (looting || !now?.match || now.dead) {
            left = new Map();
            return null;
          }
          left = new Map(dropsNear(now.match).map(drop => [drop, left.get(drop) ?? Date.now()]));
          for (const [drop, since] of left) if (Date.now() - since >= T.leftover) skips.set(drop, Date.now() + DROP_SKIP_MS);
          return next(now).kind !== 'fight' ? 'objective' : null;
        });
        if (followed.stopped) return { end: ['Đã dừng. Chiêu đã xếp hàng có thể vẫn ra.'] };
        if (followed.reason === 'slow') return slow();
        reason = followed.reason;
      }
      if (reason === 'over') break;
      // A fight ended for an objective doesn't count as Tự Đánh ending on its own.
      if (reason === 'objective') continue;
      if (ended(await look(s))) break;
      if (restarts++ >= FIGHT_RESTARTS) return { end: [started.message || 'Tự Đánh không chạy được trong trận.'] };
      await pause(T.look);
    }
    notify({ phase: 'leave', message: 'Trận đã xong. Đang chờ game đưa về…' });
    const endedAt = Date.now();
    // Still in the arena with the result window up: press Thoát thi đấu once, T.exit after the result first showed.
    if (resultAt !== null) {
      for (;;) {
        if (s.stopping) return { end: ['Đã dừng.'] };
        const facts = await look(s);
        if ((facts && (!facts.arena || !facts.result)) || Date.now() - endedAt >= T.leave) break;
        if (facts && Date.now() - resultAt >= T.exit) {
          const result = await pageStep(s, { op: 'exit' });
          if (!result.done && !result.skip) return failed(s, result);
          break;
        }
        await pause(T.look);
      }
    }
    for (;;) {
      if (s.stopping) return { end: ['Đã dừng.'] };
      const facts = await look(s);
      if (facts && !facts.arena && !facts.loading) return null;
      if (Date.now() - endedAt >= T.leave) return { end: ['Trận đã xong nhưng nhân vật chưa rời đấu trường. Hãy kiểm tra trong game.'] };
      await pause(T.look);
    }
  }

  // The Túi Liên Đấu: its rewards claimed, which moves today's limit, the limit, and the items and sort the player chose. Returns { end } or { limit }.
  async function bag(s) {
    const { claim, loot, sort, stopAtLimit } = s.settings;
    if (!claim && !loot && !sort && !stopAtLimit) return { limit: false };
    publish({ phase: AFTER });
    notify({ phase: 'bag', message: 'Đang mở Túi Liên Đấu…' });
    const result = await pageStep(s, { op: 'bag', claim, loot, sort });
    if (!result.done) return failed(s, result);
    notify({ message: result.message });
    return { limit: stopAtLimit && limitReached(result.bag) };
  }

  const atLimit = s => [`${s.matches ? `${arenaSummary(s.matches)} ` : ''}Đã nhận đủ danh vọng Liên Đấu 3vs3 hôm nay.`, s.matches ? 'done' : 'skipped'];
  const closed = s => [`${s.matches ? `${arenaSummary(s.matches)} ` : ''}Liên Đấu 3vs3 chỉ mở ${HOURS_TEXT}.`, s.matches ? 'done' : 'skipped'];

  // One match played to its end and counted. Returns null to go on, else { end }.
  async function play(s) {
    const played = await match(s);
    if (played) return played;
    s.matches++;
    notify({ matches: s.matches });
    return null;
  }

  async function run(s) {
    const facts = await read(s);
    if (s.stopping) return ['Đã dừng.'];
    if (!facts) return ['Chưa đọc được nhân vật. Hãy vào game rồi thử lại.'];
    s.role = s.settings.lead ? 'leader' : 'member';
    notify({ role: s.role });
    if (facts.level < MIN_LEVEL) return [`Liên Đấu 3vs3 cần cấp ${MIN_LEVEL}.`, 'skipped'];
    // In a match, queued, or asked to register: that comes first, whatever the hour.
    const busyAlready = facts.arena || facts.queued || facts.confirm;
    if (!busyAlready && !arenaOpen(clock())) return closed(s);
    s.self = facts.name;
    publish({ name: facts.name, server: facts.server, map: facts.sceneName, party: null, role: s.role, phase: busyAlready ? MATCH : WAITING });
    if (busyAlready) {
      if (s.role === 'member' && facts.confirm && !facts.arena && !facts.queued) {
        const agreed = await agreeShown(s);
        if (agreed) return agreed.end;
      }
      const played = await play(s);
      if (played) return played.end;
    }
    const bagged = await bag(s);
    if (bagged.end) return bagged.end;
    if (bagged.limit) return atLimit(s);
    publish({ phase: WAITING });
    if (!arenaOpen(clock())) return closed(s);
    if (!s.team) {
      const found = await discover(s, T.mates);
      if (found) return found.end;
    }
    const { leader, members } = s.team;
    for (;;) {
      if (s.stopping) return ['Đã dừng.'];
      if (!arenaOpen(clock())) return closed(s);
      if (s.role === 'leader') {
        s.round = ++ledRound;
        publish({ phase: FORMING });
        const formed = await form(s);
        if (formed) return formed.end;
        publish({ phase: teamPhase(s.round) });
        for (const name of members) {
          const waited = await waitMate(s, name, now => now.phase === readyPhase(s.round), T.agree, `Đang chờ ${name} sẵn sàng…`);
          if (waited) return waited.end;
        }
        notify({ phase: 'register', message: 'Đang báo danh…' });
        const result = await pageStep(s, {
          op: 'register', matchPower: s.settings.matchPower, matchLevel: s.settings.matchLevel,
        });
        if (!result.done) return failed(s, result).end;
      } else {
        const joined = await join(s);
        if (joined) return joined.end;
        const waited = await waitMate(s, leader, now => phaseRound(now.phase, 'team') > s.round, T.next, `Đang chờ ${leader} báo danh…`);
        if (waited) return waited.end;
        s.round = phaseRound(team.read(leader)?.phase, 'team') ?? s.round + 1;
        publish({ phase: readyPhase(s.round) });
        notify({ phase: 'agree' });
        const result = await pageStep(s, { op: 'agree', leader, names: teamNames(s.team), waitMs: T.agree }, leader);
        if (!result.done) return failed(s, result).end;
      }
      const played = await play(s);
      if (played) return played.end;
      const after = await bag(s);
      if (after.end) return after.end;
      if (after.limit) return atLimit(s);
      publish({ phase: AFTER });
    }
  }

  // The last run, for resume().
  let last = null;
  async function begun(earlier = null) {
    if (busy()) return;
    if (!snap.available) {
      notify({ message: 'Liên Đấu 3vs3 chỉ chạy trong ứng dụng Auto MCT.', outcome: 'skipped' });
      return;
    }
    const s = {
      id: crypto.randomUUID(), stopping: false, abort: new AbortController(), target: null, page: null,
      settings: earlier?.settings ?? snap.settings, self: null, role: null, team: null, round: 0, matches: earlier?.matches ?? 0, training: null,
    };
    session = last = s;
    notify({ phase: 'starting', message: 'Đang kiểm tra game…', outcome: null, matches: s.matches, role: null, team: null });
    try {
      const { target, message } = await arena.prepare();
      if (s.stopping) return finish(s, 'Đã hủy.');
      if (!target) return finish(s, message);
      s.target = target;
      const { jumpToPlayers, pkJumpStyle } = await loadPkSettings(storage);
      s.training = { jumpToPlayers, pkJumpStyle };
      await ended(s, ...await run(s));
    } catch {
      if (s.page && s.target) await s.page.command(s.target, s.id, 'stop').catch(() => {});
      await ended(s, 'Tab game đã thay đổi. Đã dừng.');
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
    // Whether this shell has teammates: only the desktop app does.
    available: snap.available,
    // Keeps the player's choices, normalized, and saves them.
    saveSettings(settings) {
      saved = true;
      notify({ settings: normalizeArenaSettings(settings) });
      return storage.set({ [SETTINGS_KEY]: snap.settings });
    },
    // Runs with the saved choices.
    start: () => begun(),
    // Goes on with a run the connection cut off, wherever the character is now: a run may start at any point.
    resume: () => last && begun(last),
    // A cut-off run that won't go on, for the teammates still waiting.
    left() {
      if (!busy() && last?.self) publish({ phase: STOPPED, role: null });
    },
    // Stops the step running. A choice already sent can still go through.
    stop() {
      const s = session;
      if (!s || s.stopping) return;
      s.stopping = true;
      s.abort.abort();
      notify({ phase: 'stopping', message: 'Đang dừng…' });
    },
  };
}
