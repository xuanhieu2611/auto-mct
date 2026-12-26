import test from 'node:test';
import assert from 'node:assert/strict';
import { connectionPage } from '../../extension/game/connection-page.mjs';
import { endedWell, progressMark, recoveryStep, STUCK_MS, wasCut } from '../../extension/routines/recovery.mjs';
import { createRecoverySession } from '../../extension/runner/recovery-session.mjs';
import { createSpendLedger, SPENDS, usedOne } from '../../extension/runner/spend-ledger.mjs';
import { createWalkRetry } from '../../extension/runner/walk-retry.mjs';
import { createDailySession } from '../../extension/runner/daily-session.mjs';
import { createDungeonRun } from '../../extension/runner/dungeon-run.mjs';
import { dungeonById } from '../../extension/routines/dungeon.mjs';

const origin = 'https://h5.mongchiton.vn';

function gamePage() {
  const listeners = {};
  const bus = {
    on: (name, listener) => (listeners[name] ??= []).push(listener),
    emit: (name, event) => { for (const listener of listeners[name] ?? []) listener(event); },
  };
  const client = { bus, socket: { open: true, stats: { inBytes: 1 } }, game: { self: { id: 42 }, loading: false }, scene: { main: {} } };
  globalThis.location = { origin, pathname: '/choi/' };
  globalThis.window = { vlcm: client };
  return { client, bus, read: () => connectionPage('read', origin) };
}

test('the watcher follows the client through a drop and back, even one between two reads', (t) => {
  t.after(() => { delete globalThis.window; delete globalThis.location; });
  const { client, bus, read } = gamePage();
  assert.deepEqual(read(), { characterId: 42, droppedMs: null, state: 'online' });
  bus.emit('net:state', { state: 'closed', expected: true });
  assert.equal(read().state, 'online', 'a server change closes on purpose');
  client.socket.open = false;
  bus.emit('net:state', { state: 'closed' });
  assert.equal(read().state, 'reconnecting');
  client.socket.open = true;
  assert.equal(read().state, 'reconnecting', 'the socket is open but the character is not in the game yet');
  bus.emit('self:info', { id: 42 });
  const back = read();
  assert.equal(back.state, 'online');
  assert.ok(back.droppedMs >= 0, 'the drop is still known');
});

test('the watcher tells a kick, a use elsewhere, and a client that gave up apart', (t) => {
  t.after(() => { delete globalThis.window; delete globalThis.location; });
  const { client, bus, read } = gamePage();
  read();
  bus.emit('net:relog', { state: 'giveup' });
  assert.equal(read().state, 'login');
  bus.emit('self:info', {});
  bus.emit('kick', { reason: 'Tài khoản đang được dùng ở nơi khác' });
  assert.deepEqual([read().state, read().elsewhere], ['kicked', true]);
  bus.emit('self:info', {});
  bus.emit('kick', { reason: 'Bảo trì' });
  assert.deepEqual([read().state, read().elsewhere, read().reason], ['kicked', false, 'Bảo trì']);
  bus.emit('self:info', {});
  client.game.self.id = 0;
  assert.equal(read().state, 'login', 'no character in the game');
});

test('a link silent for 30 seconds reads as reconnecting', (t) => {
  t.after(() => { delete globalThis.window; delete globalThis.location; });
  let at = 1000;
  t.mock.method(performance, 'now', () => at);
  const { client, read } = gamePage();
  assert.equal(read().state, 'online');
  at += 29_000;
  assert.equal(read().state, 'online');
  at += 1000;
  assert.equal(read().state, 'reconnecting');
  client.socket.stats.inBytes++;
  assert.equal(read().state, 'online');
});

const online = { state: 'online', documentId: 'd1', origin, characterId: 42, droppedMs: null };

test('only a drop, a new page, or a lost game counts as cut off', () => {
  assert.equal(wasCut(online, 'd1'), false);
  assert.equal(wasCut({ ...online, droppedMs: 5000 }, 'd1'), true);
  assert.equal(wasCut({ ...online, droppedMs: 60_000 }, 'd1'), false);
  assert.equal(wasCut({ ...online, documentId: 'd2' }, 'd1'), true);
  assert.equal(wasCut({ ...online, state: 'login' }, 'd1'), true);
  assert.equal(wasCut({ ...online, state: 'away', documentId: null }, 'd1'), false, 'the extension player opened another tab');
});

test('waiting goes on only with the same character, and never when the account is used elsewhere', () => {
  const ran = { origin, characterIds: new Set([42]) };
  assert.equal(recoveryStep(online, ran, 0).kind, 'resume');
  assert.equal(recoveryStep({ ...online, characterId: 7 }, ran, 0).kind, 'stop');
  assert.equal(recoveryStep({ ...online, state: 'kicked', elsewhere: true, reason: '' }, ran, 0).kind, 'stop');
  assert.equal(recoveryStep({ ...online, state: 'kicked', reason: 'Bảo trì' }, ran, 0).login, true);
  assert.equal(recoveryStep({ ...online, state: 'login' }, ran, 0).login, false);
  assert.equal(recoveryStep({ ...online, state: 'login' }, ran, 2 * 60_000).login, true);
});

test('progress is kills, EXP, steps, and matches, and plain waits are not judged', () => {
  const training = (stats, phase = 'off', casts = 0) => () => ({ training: { stats, casts }, trip: { phase } });
  assert.notEqual(progressMark('training', training({ exp: 1 })), progressMark('training', training({ exp: 2 })));
  assert.equal(progressMark('training', training({ exp: 1 }, 'off', 1)), progressMark('training', training({ exp: 1 }, 'off', 9)), 'casting alone is not progress');
  assert.equal(progressMark('training', training(null)), undefined);
  assert.equal(progressMark('training', training({ exp: 1 }, 'approval')), null);
  assert.equal(progressMark('arena', () => ({ phase: 'queue', matches: 0 })), null);
  assert.equal(progressMark('assassin', () => ({ phase: 'offline', kills: 0 })), null, 'waiting for an offline target');
  assert.equal(progressMark('daily', name => (name === 'daily' ? { stepId: 'arena' } : { phase: 'queue', matches: 0 })), null);
  assert.ok(progressMark('daily', name => (name === 'daily' ? { stepId: 'weekly' } : { phase: 'hunt', progress: '3/10' })).includes('3/10'));
  assert.equal(endedWell('mission', { outcome: 'done' }), true);
  assert.equal(endedWell('dungeon', { queue: [1, 2], results: [{ outcome: 'done' }] }), false);
  assert.equal(endedWell('training', {}), false);
});

test('the ledger remembers a spend until the game confirms it', async () => {
  const replies = [];
  const ledger = createSpendLedger();
  const adapter = ledger.track({ command: async () => replies.shift() }, { spends: SPENDS.supply, confirms: usedOne });
  replies.push({ active: true }, { active: false, done: true });
  await adapter.command({}, 'r', 'start', { op: 'buy' });
  assert.equal(ledger.pending(), 'mua thuốc');
  await adapter.command({}, 'r', 'status');
  assert.equal(ledger.pending(), null);

  replies.push({ active: true }, { active: false, done: false, uncertain: true });
  await adapter.command({}, 'r', 'start', { op: 'repair' });
  await adapter.command({}, 'r', 'status');
  assert.equal(ledger.pending(), 'sửa đồ');

  replies.push({ active: false, sent: true }, { done: true, count: 3 }, { done: true, count: 2 });
  await adapter.command({}, 'r', 'stone-use', { count: 3 });
  await adapter.command({}, 'r', 'stone-read');
  assert.equal(ledger.pending(), 'dùng Đá Mài');
  await adapter.command({}, 'r', 'stone-read');
  assert.equal(ledger.pending(), null);
});

test('a blocked walk goes again at once twice, then every 5 minutes, and Stop ends the wait', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const retry = createWalkRetry();
  const said = [];
  let stopping = false;
  const jam = { halted: true, jammed: true, message: 'Kẹt. Đã dừng chuyến đi.' };
  const step = async (ms) => { for (let i = 0; i < ms / 500; i++) { t.mock.timers.tick(500); await new Promise(resolve => setImmediate(resolve)); } };
  for (let i = 0; i < 2; i++) {
    const waited = retry.wait(jam, message => said.push(message), () => stopping);
    await step(1000);
    assert.equal(await waited, true);
  }
  let over = false;
  const long = retry.wait(jam, message => said.push(message), () => stopping).then(() => { over = true; });
  await step(4 * 60_000);
  assert.equal(over, false);
  stopping = true;
  await step(500);
  await long;
  assert.deepEqual(said, ['Kẹt. Đang đi lại…', 'Kẹt. Đang đi lại…', 'Kẹt. Sẽ thử lại sau 5 phút…']);
  assert.equal(await retry.wait({ active: false, message: 'Bị chặn' }, () => {}, () => false), false, 'a refusal is final');
});

// A session that runs until it is stopped or cut, and counts its resumes.
function fakeSession(extra = {}) {
  const listeners = new Set();
  let snap = { phase: 'off', message: '', outcome: null };
  const session = {
    resumes: 0,
    snapshot: () => snap,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    set(patch) { snap = { ...snap, ...patch }; for (const listener of listeners) listener(snap); },
    busy: () => snap.phase !== 'off',
    start: () => session.set({ phase: 'on' }),
    stop: () => session.set({ phase: 'off' }),
    resume() { session.resumes++; session.set({ phase: 'on' }); },
    ...extra,
  };
  return session;
}

const tick = ms => new Promise(resolve => setTimeout(resolve, ms));
async function until(condition) {
  for (let i = 0; i < 400 && !condition(); i++) await tick(2);
  assert.ok(condition(), 'condition not met');
}

function recovering() {
  const names = ['daily', 'dungeon', 'mission', 'escort', 'assassin', 'arena', 'pk', 'training'];
  const sessions = Object.fromEntries(names.map(name => [name, fakeSession()]));
  sessions.training.stopTrip = () => {};
  sessions.training.set({ training: { stats: null, casts: 0 }, trip: { phase: 'off' } });
  let lefts = 0;
  sessions.arena.left = () => lefts++;
  const link = { ...online };
  const ledger = createSpendLedger();
  const recovery = createRecoverySession({
    sessions, ledger, connection: { read: async () => ({ ...link }) },
    timing: { poll: 4, wait: 4, settle: 4, ready: 4, begin: 20, grace: 0 },
  });
  return { sessions, link, ledger, recovery, lefts: () => lefts };
}

test('a routine the connection cut off waits, then goes on once the character is back', async () => {
  const { sessions, link, recovery } = recovering();
  sessions.mission.start();
  await tick(30);
  Object.assign(link, { state: 'reconnecting', droppedMs: 0 });
  sessions.mission.set({ phase: 'off', outcome: 'stopped' });
  await until(() => recovery.busy());
  assert.equal(recovery.snapshot().routine, 'Nhiệm vụ');
  assert.equal(recovery.snapshot().link, 'reconnecting');
  await tick(30);
  assert.equal(sessions.mission.resumes, 0);
  Object.assign(link, { state: 'online', droppedMs: 5000 });
  await until(() => sessions.mission.resumes === 1);
  assert.equal(recovery.busy(), false);
  assert.equal(recovery.snapshot().link, 'online');
  recovery.stop();
  sessions.mission.stop();
});

test('nothing goes on after Stop, a normal end, a finished run, or an unconfirmed spend', async () => {
  const stopped = recovering();
  stopped.sessions.pk.start();
  await tick(20);
  Object.assign(stopped.link, { state: 'reconnecting', droppedMs: 0 });
  stopped.recovery.stop();
  stopped.sessions.pk.stop();
  await tick(60);
  assert.equal(stopped.recovery.busy(), false);

  const normal = recovering();
  normal.sessions.pk.start();
  await tick(20);
  normal.sessions.pk.stop();
  await tick(60);
  assert.equal(normal.sessions.pk.resumes, 0);

  const finished = recovering();
  finished.sessions.mission.start();
  await tick(20);
  Object.assign(finished.link, { state: 'reconnecting', droppedMs: 0 });
  finished.sessions.mission.set({ phase: 'off', outcome: 'done' });
  await tick(60);
  assert.equal(finished.recovery.busy(), false);

  const spent = recovering();
  spent.sessions.training.start();
  await tick(20);
  await spent.ledger.track({ command: async () => ({ active: true }) }, { spends: SPENDS.supply }).command({}, 'r', 'start', { op: 'buy' });
  Object.assign(spent.link, { droppedMs: 0 });
  spent.sessions.training.stop();
  await until(() => spent.recovery.snapshot().alert);
  assert.match(spent.recovery.snapshot().message, /mua thuốc/);
  assert.equal(spent.sessions.training.resumes, 0);
});

test('news of a failure is told at once, and why a routine stopped only when no drop explains it', async () => {
  const { sessions, link, recovery } = recovering();
  sessions.training.start();
  await tick(15);
  recovery.trouble('Đã tắt Mua thuốc.');
  assert.deepEqual(recovery.snapshot().alert, { id: 1, message: 'Đã tắt Mua thuốc.' });
  recovery.trouble('Hộp thoại. Đã dừng.', { stopped: true });
  assert.equal(recovery.snapshot().alert.id, 1);
  sessions.training.set({ phase: 'off' });
  await until(() => recovery.snapshot().alert.id === 2);
  assert.equal(recovery.snapshot().message, 'Hộp thoại. Đã dừng.');
  assert.equal(sessions.training.resumes, 0);

  sessions.training.start();
  await tick(15);
  recovery.trouble('Không đọc được game.', { stopped: true });
  Object.assign(link, { state: 'reconnecting' });
  sessions.training.set({ phase: 'off' });
  await until(() => recovery.snapshot().phase === 'waiting');
  Object.assign(link, online);
  await until(() => sessions.training.resumes === 1);
  assert.equal(recovery.snapshot().alert.id, 2, 'the drop explains it');
  recovery.close();
});

test('Stop while waiting gives up, and another character or place ends the wait with news', async () => {
  for (const [change, resumes] of [[{ state: 'online', characterId: 7 }, 0], [{ state: 'kicked', reason: 'ở nơi khác', elsewhere: true }, 0]]) {
    const { sessions, link, recovery, lefts } = recovering();
    sessions.arena.start();
    await tick(20);
    Object.assign(link, { state: 'reconnecting', droppedMs: 0 });
    sessions.arena.stop();
    await until(() => recovery.busy());
    Object.assign(link, change);
    await until(() => !recovery.busy());
    assert.ok(recovery.snapshot().alert);
    assert.equal(sessions.arena.resumes, resumes);
    assert.ok(lefts() > 0, 'its teammates hear');
  }
  const { sessions, link, recovery } = recovering();
  sessions.pk.start();
  await tick(20);
  Object.assign(link, { state: 'reconnecting', droppedMs: 0 });
  sessions.pk.stop();
  await until(() => recovery.busy());
  recovery.stop();
  Object.assign(link, { state: 'online' });
  await tick(60);
  assert.equal(sessions.pk.resumes, 0);
  // A new Start is followed again.
  sessions.pk.start();
  await tick(20);
  sessions.pk.stop();
  await until(() => sessions.pk.resumes === 1);
  recovery.stop();
});

test('a routine that keeps ending right after it goes on is given up after three tries', async () => {
  const { sessions, link, recovery } = recovering();
  sessions.pk.resume = () => {
    sessions.pk.resumes++;
    sessions.pk.set({ phase: 'on' });
    setTimeout(() => sessions.pk.set({ phase: 'off' }), 2);
  };
  sessions.pk.start();
  await tick(20);
  link.droppedMs = 0;
  sessions.pk.stop();
  await until(() => recovery.snapshot().alert);
  assert.equal(sessions.pk.resumes, 3);
  assert.match(recovery.snapshot().message, /3 lần/);
});

test('an hour without progress starts the routine again once, and another hour stops it', async (t) => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  // Each look counts at most three polls, so time is moved along with the looks.
  const age = async (condition) => { for (let i = 0; i < 4000 && !condition(); i++) { now += STUCK_MS; await tick(1); } assert.ok(condition()); };
  assert.equal(STUCK_MS, 60 * 60_000);
  const slow = recovering();
  slow.recovery.close();
  const own = createRecoverySession({
    sessions: slow.sessions, ledger: slow.ledger, connection: { read: async () => ({ ...online }) },
    timing: { poll: STUCK_MS / 2, wait: 1, settle: 1, ready: 1, begin: 20, grace: 0 },
  });
  slow.sessions.pk.set({ phase: 'on', casts: 5 });
  await age(() => slow.sessions.pk.resumes === 1);
  await age(() => own.snapshot().alert !== null);
  assert.match(own.snapshot().message, /không có tiến triển/);
  assert.equal(slow.sessions.pk.busy(), false);
  assert.equal(slow.sessions.pk.resumes, 1);
});

test('Hàng ngày goes on from the step that was cut off, keeping what ended before', async () => {
  const log = [];
  let hold = true;
  const step = (id) => {
    let busy = false;
    return {
      id, label: id,
      start: () => { log.push(`${id} start`); busy = id === 'b' && hold; },
      resume: () => { log.push(`${id} resume`); },
      busy: () => busy, stop() { busy = false; },
      end: () => (id === 'b' && hold ? { outcome: 'stopped', message: 'cut' } : { outcome: 'done', message: id }),
    };
  };
  const steps = ['a', 'b', 'c'].map(step);
  const daily = createDailySession({
    steps, storage: { get: async () => ({ dailySettings: { on: { a: true, b: true, c: true } } }), set: async () => {} },
    missionSettings: () => ({ raise: 'off', skip: false }),
  });
  await tick(5);
  const first = daily.start(null);
  await tick(20);
  steps[1].stop();
  await first;
  hold = false;
  await daily.resume();
  assert.deepEqual(log, ['a start', 'b start', 'b resume', 'c start']);
  assert.deepEqual(daily.snapshot().results.map(({ id, outcome }) => [id, outcome]), [['a', 'done'], ['b', 'done'], ['c', 'done']]);
});

test('a phó bản queue goes on from the entry that was cut off, without running the finished one again', async () => {
  const cleared = { normals: 1200, elites: 8 };
  let cut = false;
  let fights = 0;
  const fighter = {
    prepare: async () => (cut ? { target: null, message: 'Kết nối với game đã đóng.' } : { target: { origin, characterId: 42 } }),
    async command(target, runId, name) {
      if (name === 'start') fights++;
      return name === 'stop' ? { active: false, message: '', progress: cleared } : { active: true, message: '', progress: cleared };
    },
  };
  const walker = {
    async command() {
      cut = fights === 2;
      return { active: false, arrived: true, message: 'Đã tới Tương Dương.' };
    },
  };
  const run = createDungeonRun({ fighter, walker, onState() {} });
  const dungeon = dungeonById('lien-tram');
  await run.startList([{ dungeon }, { dungeon }]);
  assert.deepEqual(run.getState().results.map(({ outcome }) => outcome), ['done', 'stopped']);
  cut = false;
  await run.resume();
  assert.deepEqual(run.getState().results.map(({ outcome }) => outcome), ['done', 'done']);
  assert.equal(fights, 4, 'each entry fought its two phases once');
});

test('training goes back to its spot and trains with the settings it had', async () => {
  const { createTrainingSession } = await import('../../extension/runner/training-session.mjs');
  const target = { origin, characterId: 42, tabId: 1, documentId: 'd1' };
  const log = [];
  let active = true;
  const combat = {
    prepare: async () => ({ target }),
    async command(at, runId, name, settings) {
      if (name === 'start') {
        log.push(['train', settings.radius]);
        active = true;
        return { active, message: '', casts: 0, events: [], stats: null, spot: { sceneId: 20001, sceneName: 'A', tx: 10, ty: 20 } };
      }
      if (name === 'stop') active = false;
      return { active, message: active ? '' : 'Kết nối với game đã đóng.', casts: 0, events: [], stats: null };
    },
  };
  const walker = {
    prepare: async () => ({ target }),
    async command(at, runId, name, spot) {
      if (name === 'start') log.push(['walk', spot.sceneId, spot.tx, spot.ty]);
      return { active: false, arrived: true, message: '' };
    },
  };
  const training = createTrainingSession({ combat, walker, storage: { get: async () => ({}), set: async () => {} } });
  await training.start({ radius: 9 });
  active = false;
  for (let i = 0; i < 100 && training.busy(); i++) await tick(20);
  await training.resume();
  assert.deepEqual(log, [['train', 9], ['walk', 20001, 10, 20], ['train', 9]]);
  assert.equal(training.running(), true);
  await training.stop();
});

test('an account\'s real sessions: Tự PK goes on after a drop, and not after the player\'s Dừng', async () => {
  const { createAccountSessions } = await import('../../extension/runner/account-sessions.mjs');
  const starts = [];
  const page = { link: { state: 'online', characterId: 42, droppedMs: null }, fighting: false };
  const api = {
    host: { hiddenPagesRunFullSpeed: true },
    tabs: { query: async () => [{ id: 1, url: `${origin}/choi/` }] },
    permissions: { contains: async () => true },
    storage: { local: { get: async () => ({}), set: async () => {} } },
    scripting: {
      async executeScript({ func, args }) {
        const reply = {
          connectionPage: () => ({ ...page.link }),
          inspectGamePage: () => ({ clientFound: true, skillSnapshot: { characterId: 42 } }),
          combatPage: () => {
            if (args[0] === 'start') { starts.push(args[4]); page.fighting = true; }
            if (args[0] === 'stop') page.fighting = false;
            return { active: page.fighting, message: '', casts: 0, events: [], stats: null };
          },
        }[func.name]();
        return [{ documentId: 'd1', result: reply }];
      },
    },
  };
  const sessions = createAccountSessions(api);
  await tick(10);
  await sessions.pk.start();
  await tick(100);
  page.link = { ...page.link, state: 'reconnecting', droppedMs: 0 };
  page.fighting = false;
  for (let i = 0; i < 100 && !sessions.recovery.busy(); i++) await tick(50);
  assert.equal(sessions.recovery.snapshot().routine, 'Tự PK');
  page.link = { ...page.link, state: 'online', droppedMs: 2000 };
  for (let i = 0; i < 160 && starts.length < 2; i++) await tick(50);
  assert.deepEqual(starts[1], starts[0], 'the same settings');
  await tick(200);
  page.link = { ...page.link, state: 'reconnecting' };
  await sessions.pk.stop();
  await tick(1500);
  assert.equal(sessions.recovery.busy(), false);
  assert.equal(starts.length, 2);
  sessions.recovery.close();
});
