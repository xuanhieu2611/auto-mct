const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');

const origin = 'http://localhost:3100';
const plain = value => JSON.parse(JSON.stringify(value));
// What a run shows when it ends, without its list.
const shown = ({ phase, message, progress }) => ({ phase, message, progress });
const loadRoutine = import('../../extension/routines/dungeon.mjs');
const loadRunner = import('../../extension/runner/dungeon-run.mjs');

test('Liên Trảm clears 1200 monsters, then 8 bosses, then walks out to Tương Dương', async () => {
  const { dungeonById, phaseSettings, phaseOutcome, runningOutcome, progressText, exitSpot, BOSS_WAIT_MS } = await loadRoutine;
  const dungeon = dungeonById('lien-tram');
  assert.equal(dungeon.sceneId, 20032);
  assert.deepEqual(phaseSettings(dungeon, 'clear').map,
    { sceneId: 20032, name: 'Khu Liên Trảm', bossNames: ['Quan Liên Trảm'], normals: true, elites: false, idle: 'sweep' });
  assert.deepEqual(phaseSettings(dungeon, 'bosses').map,
    { sceneId: 20032, name: 'Khu Liên Trảm', bossNames: ['Quan Liên Trảm'], normals: true, elites: true, idle: 'rally' },
    'the boss phase also takes what clearing left behind');
  assert.equal(phaseSettings(dungeon, 'clear').loot, null, 'picks nothing up unless asked');
  assert.equal(phaseSettings(dungeon, 'clear').revive, false, 'spends no Hoa Hồng unless asked');
  assert.deepEqual(['clear', 'bosses'].map(phase => phaseSettings(dungeon, phase, null, false, false, true).revive), [true, true]);
  assert.deepEqual([phaseSettings(dungeon, 'clear').oneShot, phaseSettings(dungeon, 'bosses').oneShot], [true, false],
    'one shot per normal monster, every shot for a boss');
  const loot = { categories: ['money'], minLevel: 0, minQuality: 0, ownSect: false };
  assert.equal(phaseSettings(dungeon, 'bosses', loot).loot, loot, 'the Tự Đánh pickup filter');

  const idle = { emptySweeps: 0, idleMs: 0 };
  assert.equal(phaseOutcome(dungeon, 'clear', { normals: 1199, elites: 0 }, idle), null);
  assert.equal(phaseOutcome(dungeon, 'clear', { normals: 1200, elites: 0 }, idle), 'done');
  assert.equal(phaseOutcome(dungeon, 'clear', { normals: 900, elites: 0 }, { ...idle, emptySweeps: 1 }), 'done', 'nothing left on the map');
  assert.equal(phaseOutcome(dungeon, 'bosses', { normals: 1200, elites: 7 }, { ...idle, idleMs: BOSS_WAIT_MS - 1 }), null);
  assert.equal(phaseOutcome(dungeon, 'bosses', { normals: 1200, elites: 8 }, idle), 'done');
  assert.match(phaseOutcome(dungeon, 'bosses', { normals: 1200, elites: 3 }, { ...idle, idleMs: BOSS_WAIT_MS }),
    /Không có boss xuất hiện trong 2 phút sau 3\/8\. Đã dừng trong/);
  assert.equal(runningOutcome(dungeon, 'bosses', { normals: 1200, elites: 8 }, { ...idle, looting: true }), null,
    'picks up the last drops first');
  assert.equal(runningOutcome(dungeon, 'bosses', { normals: 1200, elites: 8 }, idle), 'done');
  assert.equal(runningOutcome(dungeon, 'bosses', { normals: 1200, elites: 8 }, { ...idle, bossDown: true }), null,
    'the last boss at 0 HP can still be hit for drops');
  assert.match(runningOutcome(dungeon, 'bosses', { normals: 1200, elites: 3 }, { ...idle, idleMs: BOSS_WAIT_MS, looting: true }),
    /Không có boss xuất hiện/, 'a reason to stop still stops');
  assert.equal(progressText(dungeon, { normals: 1300, elites: 2 }), 'Quái 1200/1200 · Boss 2/8');
  assert.deepEqual(exitSpot({ origin, characterId: 3 }, dungeon),
    { origin, characterId: 3, anywhere: true, sceneId: 20002, sceneName: 'Tương Dương' });
});

// Fake page adapters. Each combat session answers its start, then its statuses in order, then its stop.
// `scenes` are the map checks' scene IDs, or their whole facts, in order; the last one repeats.
function runFixture({ sessions = [], walks = [], walkStatuses = [], leaves = [], leaveStatuses = [], scenes = [20032], crosses = [], crossStatuses = [], reward = { active: false, claimed: true, message: 'Đã nhận phần thưởng tầng 16.' } } = {}) {
  const calls = [];
  const states = [];
  const target = { origin, characterId: 3, tabId: 1, documentId: 'd' };
  const queue = sessions.map(session => ({ statuses: [], ...session }));
  const walkQueue = [...walks];
  let current = null;
  const fighter = {
    prepare: async () => ({ target }),
    async command(_target, _id, name, settings) {
      calls.push(['fight', name, settings]);
      if (name === 'start') {
        const next = queue[0];
        const reply = next.retry?.shift() ?? next.start ?? { active: true, message: 'Đang tìm monster…', progress: {} };
        if (reply.active) current = queue.shift();
        return reply;
      }
      if (name === 'status') return current.statuses.shift() ?? { active: true, message: 'Fighting…', progress: current.last };
      return current.stop ?? { active: false, message: 'Stopped.', progress: current.last };
    },
  };
  const walker = {
    async command(_target, _id, name, settings) {
      calls.push(['walk', name, settings]);
      if (name === 'start') return walkQueue.shift() ?? { active: false, arrived: true, message: 'Đã ở Tương Dương rồi.' };
      if (name === 'status') return walkStatuses.shift() ?? { active: true, message: 'Đang đi tới Tương Dương…' };
      return { active: false, arrived: false, message: 'Stopped.' };
    },
  };
  const leaver = {
    async command(_target, _id, name, settings) {
      calls.push(['leave', name, settings]);
      if (name === 'start') return leaves.shift() ?? { active: false, arrived: false, message: 'No prompt.' };
      if (name === 'status') return leaveStatuses.shift() ?? { active: true, arrived: false, message: 'Đang ra Tương Dương…' };
      return { active: false, arrived: false, message: 'Stopped.' };
    },
  };
  const sceneQueue = [...scenes];
  const prober = {
    async command(_target, _id, name) {
      calls.push(['probe', name]);
      const sceneId = sceneQueue.length > 1 ? sceneQueue.shift() : sceneQueue[0];
      return sceneId === 'loading' ? { active: false, message: 'Đang chờ bản đồ tải xong…', retry: true }
        : { active: false, message: '', facts: typeof sceneId === 'object' ? sceneId : { sceneId } };
    },
  };
  const crosser = {
    async command(_target, _id, name, settings) {
      calls.push(['cross', name, settings]);
      if (name === 'start') return crosses.shift() ?? { active: false, arrived: true, message: 'Đã ở the next floor rồi.' };
      if (name === 'status') return crossStatuses.shift() ?? { active: true, arrived: false, message: 'Going through the gate…' };
      return { active: false, arrived: false, message: 'Stopped.' };
    },
  };
  const mazeReward = { async command(_target, _id, name, settings) {
    calls.push(['reward', name, settings]);
    return reward;
  } };
  return { fighter, walker, leaver, prober, crosser, mazeReward, calls, states, onState: state => states.push(structuredClone(state)) };
}
const settle = () => new Promise(resolve => setImmediate(resolve));
async function drive(t, running, check = () => false) {
  let finished = false;
  running.then(() => { finished = true; });
  for (let i = 0; i < 400 && !finished && !check(); i++) {
    t.mock.timers.tick(500);
    await settle();
    await settle();
  }
}
const named = (calls, who) => calls.filter(([w]) => w === who).map(([, name]) => name);

test('Doanh Trại 5 waits for native loot and for Stop before walking to the gate', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const cleared = { gateOpen: true, looting: false };
  const f = runFixture({
    scenes: [20062, 20062],
    sessions: [{
      start: { active: true, progress: { ...cleared, looting: true } },
      statuses: [{ active: true, progress: cleared }, { active: false, progress: cleared, nativeStopPending: false }],
      stop: { active: false, progress: cleared, nativeStopPending: true },
    }],
    crosses: [{ active: false, arrived: false, message: 'Test ends at the gate.' }],
  });
  const runner = createDungeonRun(f);
  const running = runner.start(dungeonById('doanh-trai'));
  await drive(t, running);
  await running;
  assert.deepEqual(f.calls.map(([who, cmd]) => `${who}:${cmd}`), [
    'probe:read', 'fight:start', 'fight:status', 'fight:stop', 'fight:status', 'probe:read', 'walk:start', 'cross:start',
  ]);
  assert.equal(f.calls[1][2].nativeMoneyFloor, true);
});

test('Doanh Trại 15 will not walk to the open gate if native Stop is unverified', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const pending = { active: false, progress: { gateOpen: true }, nativeStopPending: true };
  const f = runFixture({ scenes: [20067], sessions: [{
    start: { active: true, progress: pending.progress }, statuses: Array(40).fill(pending), stop: pending,
  }] });
  const runner = createDungeonRun(f);
  const running = runner.start(dungeonById('doanh-trai'));
  await drive(t, running);
  await running;
  assert.deepEqual(named(f.calls, 'walk'), []);
  assert.match(f.states.at(-1).message, /Chưa xác nhận Tự Đánh của game đã dừng/);
});

test('Doanh Trại 5 starts again when the game\'s Tự Đánh goes off, until it fails quickly 4 times in a row', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const off = { active: false, message: 'Game không tiếp tục Tự Đánh. Đã dừng.', progress: {}, nativeEnded: true };
  const session = ms => ({ start: { active: true, progress: {} }, statuses: [{ ...off, stats: { ms } }] });
  // Two quick failures, one that ran long enough to count as working, then four quick ones.
  const f = runFixture({ scenes: [20062], sessions: [10_000, 10_000, 90_000, 10_000, 10_000, 10_000, 10_000].map(session) });
  const runner = createDungeonRun(f);
  const running = runner.start(dungeonById('doanh-trai'));
  await drive(t, running);
  await running;
  assert.equal(named(f.calls, 'fight').filter(name => name === 'start').length, 7);
  assert.deepEqual(named(f.calls, 'walk'), []);
  assert.match(f.states.at(-1).message, /Game không tiếp tục Tự Đánh/);
});

test('an unconfirmed native Stop keeps why the money floor ended', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const pending = { active: false, message: 'Game hiện hộp thoại. Tự Đánh đã dừng.', progress: {}, nativeStopPending: true };
  const f = runFixture({ scenes: [20062], sessions: [{ start: { active: true, progress: {} }, statuses: Array(40).fill(pending) }] });
  const runner = createDungeonRun(f);
  const running = runner.start(dungeonById('doanh-trai'));
  await drive(t, running);
  await running;
  assert.equal(f.states.at(-1).message,
    'Game hiện hộp thoại. Tự Đánh đã dừng. Chưa xác nhận Tự Đánh của game đã dừng. Hãy kiểm tra trong game.');
  assert.equal(named(f.calls, 'fight').filter(name => name === 'start').length, 1, 'a dialog is no reason to start again');
});

test('runs each phase as its own session and adds up the kills', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const f = runFixture({
    sessions: [
      { statuses: [{ active: true, message: 'Đang đánh Lính Liên Trảm', progress: { normals: 600, elites: 0 } },
        { active: true, message: 'Đang đánh Lính Liên Trảm', progress: { normals: 1200, elites: 1 } }],
      stop: { active: false, message: 'Stopped.', progress: { normals: 1200, elites: 1 } } },
      { statuses: [{ active: true, message: 'Đang đánh Quan Liên Trảm', progress: { normals: 0, elites: 4 } }],
      last: { normals: 0, elites: 7 }, stop: { active: false, message: 'Stopped.', progress: { normals: 0, elites: 7 } } },
    ],
    walks: [{ active: true, message: 'Đang đi tới Tương Dương…' }],
    walkStatuses: [{ active: false, arrived: true, message: 'Đã tới Tương Dương.' }],
  });
  const run = createDungeonRun(f);
  const running = run.start(dungeonById('lien-tram'));
  await drive(t, running);
  await running;
  assert.deepEqual(named(f.calls, 'fight'), ['start', 'status', 'status', 'stop', 'start', 'status', 'status', 'stop']);
  const starts = f.calls.filter(([w, name]) => w === 'fight' && name === 'start').map(([, , settings]) => settings.map);
  assert.deepEqual([starts[0].normals, starts[0].elites, starts[1].normals, starts[1].elites], [true, false, true, true]);
  assert.deepEqual(f.calls.find(([w, name]) => w === 'walk' && name === 'start')[2],
    { origin, characterId: 3, anywhere: true, sceneId: 20002, sceneName: 'Tương Dương' });
  assert.ok(f.states.some(state => state.progress === 'Quái 600/1200 · Boss 0/8'));
  assert.deepEqual(shown(f.states.at(-1)),
    { phase: 'off', message: 'Đã xong Liên Trảm. Đã tới Tương Dương.', progress: 'Quái 1200/1200 · Boss 8/8' });
});

test('a walk out that the server corrects is walked again, up to a limit', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const corrected = { active: false, arrived: false, halted: true, message: 'Máy chủ đã chỉnh lại vị trí của bạn. Đã dừng chuyến đi.' };
  const session = () => ({ statuses: [{ active: true, message: 'Fighting…', progress: { normals: 1200, elites: 8 } }], last: { normals: 1200, elites: 8 } });
  const f = runFixture({
    sessions: [session(), session()],
    walks: [{ active: true, message: 'Đang đi tới Tương Dương…' }, { active: true, message: 'Đang đi tới Tương Dương…' }],
    walkStatuses: [corrected, { active: false, arrived: true, message: 'Đã tới Tương Dương.' }],
  });
  const running = createDungeonRun(f).start(dungeonById('lien-tram'));
  await drive(t, running);
  await running;
  assert.deepEqual(named(f.calls, 'walk'), ['start', 'status', 'start', 'status']);
  assert.ok(f.states.some(state => state.message === 'Máy chủ đã chỉnh lại vị trí của bạn. Đang đi lại…'));
  assert.equal(f.states.at(-1).message, 'Đã xong Liên Trảm. Đã tới Tương Dương.');

  const { WALK_RESTARTS } = await import('../../extension/routines/travel.mjs');
  const stubborn = runFixture({
    sessions: [session(), session()],
    walks: Array.from({ length: WALK_RESTARTS + 1 }, () => ({ active: true, message: 'Đang đi tới Tương Dương…' })),
    walkStatuses: Array.from({ length: WALK_RESTARTS + 1 }, () => corrected),
  });
  const giving = createDungeonRun(stubborn).start(dungeonById('lien-tram'));
  await drive(t, giving);
  await giving;
  assert.equal(named(stubborn.calls, 'walk').filter(name => name === 'start').length, WALK_RESTARTS + 1, 'the first walk and every restart');
  assert.equal(named(stubborn.calls, 'leave').length > 0, true, 'then the gate decides, as for any walk that stops short');
});

test('the dungeon HUD count wins over the routine count, and only an empty map ends the boss phase', async () => {
  const { dungeonById, kills, phaseOutcome, progressText, BOSS_WAIT_MS } = await loadRoutine;
  const dungeon = dungeonById('lien-tram');
  const idle = { emptySweeps: 0, idleMs: 0 };
  const at = (killed, round = null, elites = 0) =>
    ({ normals: 4, elites, hud: { killed, total: 1208, stage: round ? 'BOSS' : null, round, rounds: round ? 8 : null } });
  assert.equal(progressText(dungeon, at(410)), 'Quái 410/1200 · Boss 0/8', 'the screenshot case: 4 counted, 410 on the HUD');
  assert.deepEqual(kills(dungeon, at(410, 3)), { normals: 408, elites: 2, cleared: false }, 'BOSS 3/8: two bosses are dead');
  assert.deepEqual(kills(dungeon, at(410, 1, 1)), { normals: 409, elites: 1, cleared: false }, 'a boss the routine saw die');
  assert.equal(phaseOutcome(dungeon, 'clear', at(1200, 2), idle), null, 'the first boss is among the 1,200');
  assert.equal(phaseOutcome(dungeon, 'clear', at(1201, 2), idle), 'done');
  assert.equal(phaseOutcome(dungeon, 'bosses', at(1207, 8, 8), idle), null, 'a straggler is still alive');
  assert.match(phaseOutcome(dungeon, 'bosses', at(1207, 8, 8), { ...idle, idleMs: BOSS_WAIT_MS }),
    /Không thấy quái trong 2 phút, nhưng bảng phó bản mới hiện Đã hạ 1207\/1208\. Đã dừng trong/);
  assert.equal(phaseOutcome(dungeon, 'bosses', at(1208, 8, 3), idle), 'done', 'the HUD shows every monster dead');
  assert.equal(progressText(dungeon, at(1208, 8)), 'Quái 1200/1200 · Boss 8/8');
  assert.equal(phaseOutcome(dungeon, 'bosses', { normals: 1200, elites: 8, hud: null }, idle), 'done', 'without the HUD, the routine count');
});

test('kills shown and judged follow the latest HUD reading across phases', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const hud = (killed, round = null) => ({ killed, total: 1208, round });
  const f = runFixture({
    sessions: [
      { statuses: [{ active: true, message: 'Fighting…', progress: { normals: 4, elites: 0, hud: hud(410, 1) } },
        { active: true, message: 'Fighting…', progress: { normals: 9, elites: 0, hud: hud(1201, 1) } }],
      last: { normals: 9, elites: 0, hud: hud(1201, 1) } },
      { statuses: [{ active: true, message: 'Fighting…', progress: { normals: 0, elites: 7, hud: hud(1207, 8) } },
        { active: true, message: 'Fighting…', progress: { normals: 0, elites: 7, hud: null } }],
      last: { normals: 1, elites: 7, hud: hud(1208, 8) } },
    ],
  });
  const running = createDungeonRun(f).start(dungeonById('lien-tram'));
  await drive(t, running);
  await running;
  assert.ok(f.states.some(state => state.progress === 'Quái 410/1200 · Boss 0/8'));
  assert.ok(f.states.some(state => state.message === 'Fighting…' && state.progress === 'Quái 1200/1200 · Boss 7/8'),
    'a moment without the HUD keeps the last reading');
  assert.deepEqual(named(f.calls, 'fight'), ['start', 'status', 'status', 'stop', 'start', 'status', 'status', 'status', 'stop']);
  assert.deepEqual(shown(f.states.at(-1)),
    { phase: 'off', message: 'Đã xong Liên Trảm. Đã ở Tương Dương rồi.', progress: 'Quái 1200/1200 · Boss 8/8' });
});

test('every phase picks up with the Tự Đánh filter, and the last one finishes looting before it walks out', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const loot = { categories: ['money', 'equip'], minLevel: 0, minQuality: 3, ownSect: false };
  const f = runFixture({
    sessions: [
      { statuses: [{ active: true, message: 'Fighting…', progress: { normals: 1200, elites: 0 } }], last: { normals: 1200, elites: 0 } },
      { statuses: [{ active: true, message: 'Picking up Đồng…', progress: { normals: 0, elites: 8, looting: true } },
        { active: true, message: 'Đang nhặt đồ…', progress: { normals: 0, elites: 8, looting: true } }],
      last: { normals: 0, elites: 8, looting: false } },
    ],
  });
  const running = createDungeonRun(f).start(dungeonById('lien-tram'), loot);
  await drive(t, running);
  await running;
  const starts = f.calls.filter(([w, name]) => w === 'fight' && name === 'start').map(([, , settings]) => settings.loot);
  assert.deepEqual(starts, [loot, loot]);
  assert.deepEqual(named(f.calls, 'fight').slice(3), ['start', 'status', 'status', 'status', 'stop'],
    'the boss phase ends only once nothing is left to pick up');
  assert.match(f.states.at(-1).message, /^Đã xong Liên Trảm\./);
});

test('waits for the last walk or cast before the next phase starts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const busy = { active: false, retry: true, message: 'Hãy đứng yên và làm xong thao tác đang dở trước.' };
  const f = runFixture({ sessions: [
    { statuses: [{ active: true, message: 'Fighting…', progress: { normals: 1200, elites: 0 } }], last: { normals: 1200, elites: 0 } },
    { retry: [busy, busy], statuses: [{ active: true, message: 'Fighting…', progress: { normals: 0, elites: 8 } }], last: { normals: 0, elites: 8 } },
  ] });
  const running = createDungeonRun(f).start(dungeonById('lien-tram'));
  await drive(t, running);
  await running;
  assert.equal(named(f.calls, 'fight').filter(name => name === 'start').length, 4);
  assert.match(f.states.at(-1).message, /^Đã xong Liên Trảm\. Đã ở Tương Dương\ rồi./);
});

test('a map left before the end, or a boss that never comes, stops inside without walking out', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById, BOSS_WAIT_MS } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const dungeon = dungeonById('lien-tram');

  const left = runFixture({ sessions: [
    { statuses: [{ active: false, message: 'Game hoặc bản đồ đã thay đổi.', progress: { normals: 300, elites: 0 } }] },
  ] });
  const leaving = createDungeonRun(left).start(dungeon);
  await drive(t, leaving);
  await leaving;
  assert.deepEqual(shown(left.states.at(-1)), { phase: 'off', message: 'Game hoặc bản đồ đã thay đổi.', progress: 'Quái 300/1200 · Boss 0/8' });
  assert.deepEqual(named(left.calls, 'walk'), []);

  const waiting = runFixture({ sessions: [
    { statuses: [{ active: true, message: 'Fighting…', progress: { normals: 1200, elites: 0 } }], last: { normals: 1200, elites: 0 } },
    { statuses: [{ active: true, message: 'Đang chờ boss tiếp theo…', progress: { normals: 0, elites: 5, idleMs: BOSS_WAIT_MS } }],
      last: { normals: 0, elites: 5 } },
  ] });
  const stuck = createDungeonRun(waiting).start(dungeon);
  await drive(t, stuck);
  await stuck;
  assert.match(waiting.states.at(-1).message, /Không có boss xuất hiện trong 2 phút sau 5\/8\. Đã dừng trong phó bản\./);
  assert.equal(named(waiting.calls, 'fight').at(-1), 'stop');
  assert.deepEqual(named(waiting.calls, 'walk'), []);

  const elsewhere = runFixture({ sessions: [{ start: { active: false, message: 'Hãy vào Khu Liên Trảm trước.' } }] });
  await createDungeonRun(elsewhere).start(dungeon);
  assert.equal(elsewhere.states.at(-1).message, 'Hãy vào Khu Liên Trảm trước.');
  assert.deepEqual(named(elsewhere.calls, 'fight'), ['start']);
});

test('a map that closes after the last boss still counts and walks out', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const f = runFixture({ sessions: [
    { statuses: [{ active: true, message: 'Fighting…', progress: { normals: 1200, elites: 0 } }], last: { normals: 1200, elites: 0 } },
    { statuses: [{ active: false, message: 'Game hoặc bản đồ đã thay đổi.', progress: { normals: 0, elites: 8, looting: true } }] },
  ] });
  const running = createDungeonRun(f).start(dungeonById('lien-tram'));
  await drive(t, running);
  await running;
  assert.equal(f.states.at(-1).message, 'Đã xong Liên Trảm. Đã ở Tương Dương rồi.');
});

test('a walk stopped at the gate hands over to the leave prompt, and a missing prompt says both reasons', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const dungeon = dungeonById('lien-tram');
  const done = { normals: 0, elites: 0, hud: { killed: 1208, total: 1208, round: 8 } };
  const cleared = [{ last: done }, { last: done }];
  const gate = { active: true, message: 'Đang đi tới Tương Dương…' };
  const timedOut = { active: false, arrived: false, message: 'Không qua được cổng dịch chuyển. Đã dừng chuyến đi.' };
  const f = runFixture({
    sessions: structuredClone(cleared), walks: [gate], walkStatuses: [timedOut],
    leaves: [{ active: true, arrived: false, message: 'Đang chờ hộp thoại rời bản đồ ở cổng…' }],
    leaveStatuses: [{ active: false, arrived: true, message: 'Đã qua cổng ra Tương Dương.' }],
  });
  const running = createDungeonRun(f).start(dungeon);
  await drive(t, running);
  await running;
  assert.deepEqual(f.calls.find(([w, name]) => w === 'leave' && name === 'start')[2],
    { sceneId: 20032, mapName: 'Khu Liên Trảm', gate: { tx: 133, ty: 17 }, exitSceneId: 20002, exitName: 'Tương Dương' });
  assert.equal(f.states.at(-1).message, 'Đã xong Liên Trảm. Đã qua cổng ra Tương Dương.');

  const none = runFixture({ sessions: structuredClone(cleared), walks: [gate], walkStatuses: [timedOut],
    leaves: [{ active: false, arrived: false, message: 'Không có hộp thoại “Đồng ý rời khỏi bản đồ?” ở cổng. Không rời.' }] });
  const missing = createDungeonRun(none).start(dungeon);
  await drive(t, missing);
  await missing;
  assert.equal(none.states.at(-1).message,
    'Không qua được cổng dịch chuyển. Đã dừng chuyến đi. Không có hộp thoại “Đồng ý rời khỏi bản đồ?” ở cổng. Không rời.');
  assert.deepEqual(named(none.calls, 'leave'), ['start'], 'tried once');
});

test('Stop ends the running phase and starts nothing after it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const f = runFixture({ sessions: [{ last: { normals: 40, elites: 0 } }] });
  const run = createDungeonRun(f);
  const running = run.start(dungeonById('lien-tram'));
  await drive(t, running, () => named(f.calls, 'fight').filter(name => name === 'status').length >= 2);
  run.stop();
  run.stop();
  assert.equal(f.states.at(-1).phase, 'stopping');
  await drive(t, running);
  await running;
  assert.deepEqual(named(f.calls, 'fight').slice(-1), ['stop']);
  assert.equal(named(f.calls, 'fight').filter(name => name === 'start').length, 1);
  assert.deepEqual(shown(f.states.at(-1)), { phase: 'off', message: 'Đã dừng. Chiêu đã xếp hàng có thể vẫn ra.', progress: 'Quái 40/1200 · Boss 0/8' });
});

const rounds = (stage, round) => ({ killed: null, total: null, stage, round, rounds: 5 });

test('Vạn Thú holds (54, 54) against every monster and exits for each of its three clear conditions', async t => {
  const { dungeonById, VAN_THU_EMPTY_MS } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const dungeon = dungeonById('van-thu');
  for (const [label, progress] of Object.entries({ reward: { rewardedMs: 2100 }, hud: { hud: { killed: 18, total: 18 } },
    empty: { emptyMs: VAN_THU_EMPTY_MS, hud: { killed: 17, total: 18 } } })) await t.test(label, async fixture => {
    fixture.mock.timers.enable({ apis: ['setTimeout'] });
    const f = runFixture({ scenes: [20195, { sceneId: 20195, at: [54, 54] }],
      sessions: [{ statuses: [
        { active: true, message: 'Searching', progress: { emptyMs: VAN_THU_EMPTY_MS - 1, emptySweeps: 30 } },
        { active: true, message: 'Cleared', progress },
      ], last: progress }], leaves: [{ active: false, arrived: true, message: 'Đã qua cổng ra Tương Dương.' }] });
    const running = createDungeonRun(f).startList([{ dungeon }], null, false, true);
    await drive(fixture, running);
    await running;
    assert.deepEqual(f.calls.filter(([who, action]) => who === 'walk' && action === 'start').map(([, , spot]) => [spot.tx, spot.ty]),
      [[54, 54], [42, 30]]);
    assert.deepEqual(named(f.calls, 'fight'), ['start', 'status', 'status', 'stop']);
    const combat = f.calls.find(([who]) => who === 'fight')[2];
    assert.equal(combat.revive, true);
    assert.deepEqual(combat.map, { sceneId: 20195, name: 'Vạn thú tập kích', bossNames: [], normals: true, elites: true,
      idle: 'guard', watchEmpty: true, spot: { tx: 54, ty: 54 } });
    assert.equal(combat.range, 10);
    assert.deepEqual(named(f.calls, 'leave'), ['start']);
    assert.equal(f.calls.find(([who]) => who === 'leave')[2].searchedEmpty, label === 'empty');
    assert.equal(f.states.at(-1).results[0].outcome, 'done');
  });
});

test('Lưỡng Nghi clears 5 rounds, only then fights its boss, and leaves once the boss is dead', async () => {
  const { dungeonById, phaseSettings, phaseOutcome, runningOutcome, progressText, leaveSettings, BOSS_WAIT_MS } = await loadRoutine;
  const dungeon = dungeonById('luong-nghi');
  assert.deepEqual([dungeon.sceneId, dungeon.level, dungeon.rounds, dungeon.bosses], [20176, 35, 5, 1]);
  assert.deepEqual(phaseSettings(dungeon, 'clear').map, {
    sceneId: 20176, name: 'Lưỡng Nghi Trận', bossNames: ['Chủ Lưỡng Nghi'], normals: true, elites: false, idle: 'sweep', bossesLast: true,
  }, 'clearing never fights the boss back');
  assert.deepEqual(phaseSettings(dungeon, 'bosses').map,
    { sceneId: 20176, name: 'Lưỡng Nghi Trận', bossNames: ['Chủ Lưỡng Nghi'], normals: true, elites: true, idle: 'rally' });
  assert.deepEqual([phaseSettings(dungeon, 'clear').oneShot, phaseSettings(dungeon, 'bosses').oneShot], [true, false]);

  const idle = { emptySweeps: 0, idleMs: 0 };
  const at = (hud, normals = 40, elites = 0) => ({ normals, elites, hud });
  assert.equal(phaseOutcome(dungeon, 'clear', at(rounds('Lượt', 3)), idle), null);
  assert.equal(phaseOutcome(dungeon, 'clear', at(rounds('Lượt', 5)), { ...idle, emptySweeps: 2 }), null,
    'the next round comes once this one dies, so an empty sweep is not the end');
  assert.equal(phaseOutcome(dungeon, 'clear', at(rounds('Lượt', 5), 9999), idle), null, 'no monster count to reach');
  assert.equal(phaseOutcome(dungeon, 'clear', at(rounds('BOSS', 5)), idle), 'done', 'the HUD turns to BOSS');
  assert.equal(phaseOutcome(dungeon, 'clear', at(null), idle), null);
  assert.equal(phaseOutcome(dungeon, 'clear', at(rounds('Lượt', 4)), { ...idle, idleMs: BOSS_WAIT_MS }),
    'Không thấy quái trong 2 phút, và bảng phó bản đang hiện Lượt 4/5. Đã dừng trong phó bản.');
  assert.equal(phaseOutcome(dungeon, 'clear', at(null), { ...idle, idleMs: BOSS_WAIT_MS }),
    'Không thấy quái trong 2 phút, và bảng phó bản không hiện lượt. Đã dừng trong phó bản.');
  assert.equal(phaseOutcome(dungeon, 'bosses', at(rounds('BOSS', 5)), idle), null);
  assert.equal(phaseOutcome(dungeon, 'bosses', at(rounds('BOSS', 5), 40, 1), idle), 'done', 'the boss is dead');
  assert.equal(runningOutcome(dungeon, 'bosses', at(rounds('BOSS', 5), 40, 1), { ...idle, bossDown: true }), null,
    'hit at 0 HP for drops first');
  assert.match(phaseOutcome(dungeon, 'bosses', at(rounds('BOSS', 5)), { ...idle, idleMs: BOSS_WAIT_MS }), /Không có boss xuất hiện trong 2 phút sau 0\/1/);

  assert.equal(progressText(dungeon, at(rounds('Lượt', 3), 57)), 'Lượt 3/5 · Quái 57 · Boss 0/1');
  assert.equal(progressText(dungeon, at(rounds('BOSS', 5), 90, 1)), 'Lượt 5/5 xong · Quái 90 · Boss 1/1');
  assert.equal(progressText(dungeon, at(null, 0)), 'Lượt ?/5 · Quái 0 · Boss 0/1');
  assert.deepEqual(leaveSettings(dungeon), {
    sceneId: 20176, mapName: 'Lưỡng Nghi Trận', gate: { tx: 45, ty: 111 }, exitSceneId: 20002, exitName: 'Tương Dương',
    rounds: 5, bossNames: ['Chủ Lưỡng Nghi'],
  });
});

test('Lưỡng Nghi runs through the rounds, the boss, and the leave prompt', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const f = runFixture({
    scenes: [20176],
    sessions: [
      { statuses: [
        { active: true, message: 'Đang đánh Thủ Vệ Lưỡng Nghi', progress: { normals: 30, elites: 0, emptySweeps: 1, hud: rounds('Lượt', 3) } },
        { active: true, message: 'Đang quét bản đồ tìm monster…', progress: { normals: 75, elites: 0, hud: rounds('BOSS', 5) } },
      ], stop: { active: false, message: 'Stopped.', progress: { normals: 75, elites: 0, hud: rounds('BOSS', 5) } } },
      { statuses: [{ active: true, message: 'Đang đánh Chủ Lưỡng Nghi', progress: { normals: 0, elites: 0, hud: rounds('BOSS', 5) } },
        { active: true, message: 'Đang đánh Chủ Lưỡng Nghi', progress: { normals: 0, elites: 1, hud: rounds('BOSS', 5) } }],
      stop: { active: false, message: 'Stopped.', progress: { normals: 0, elites: 1, hud: rounds('BOSS', 5) } } },
    ],
    walks: [{ active: true, message: 'Đang đi tới Tương Dương…' }],
    walkStatuses: [{ active: false, arrived: false, message: 'Không qua được cổng dịch chuyển. Đã dừng chuyến đi.' }],
    leaves: [{ active: true, arrived: false, message: 'Đang ra Tương Dương…' }],
    leaveStatuses: [{ active: false, arrived: true, message: 'Đã qua cổng ra Tương Dương.' }],
  });
  const running = createDungeonRun(f).start(dungeonById('luong-nghi'), null, true);
  await drive(t, running);
  await running;
  const starts = f.calls.filter(([w, name]) => w === 'fight' && name === 'start').map(([, , settings]) => settings);
  assert.deepEqual(starts.map(({ oneShot }) => oneShot), [true, false]);
  assert.deepEqual(starts.map(({ map }) => [map.elites, map.bossesLast]), [[false, true], [true, undefined]]);
  assert.ok(f.states.some(state => state.progress === 'Lượt 3/5 · Quái 30 · Boss 0/1'));
  assert.ok(f.states.some(state => state.message === 'Đang đánh boss…'), 'no count to fall short of');
  assert.deepEqual(f.calls.find(([w, name]) => w === 'leave' && name === 'start')[2].bossNames, ['Chủ Lưỡng Nghi']);
  assert.deepEqual(shown(f.states.at(-1)), {
    phase: 'off', message: 'Đã xong Lưỡng Nghi. Đã qua cổng ra Tương Dương.', progress: 'Lượt 5/5 xong · Quái 75 · Boss 1/1',
  });
});

test('a Lưỡng Nghi boss that attacks during the rounds stops the run inside', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const f = runFixture({ sessions: [{ statuses: [{
    active: false, message: 'Chủ Lưỡng Nghi đã tấn công trước lượt của nó. Tự Đánh đã dừng.', progress: { normals: 12, elites: 0, hud: rounds('Lượt', 2) },
  }] }] });
  const running = createDungeonRun(f).start(dungeonById('luong-nghi'));
  await drive(t, running);
  await running;
  assert.equal(named(f.calls, 'fight').filter(name => name === 'start').length, 1, 'no boss phase');
  assert.deepEqual(named(f.calls, 'walk'), [], 'stays inside');
  assert.equal(f.states.at(-1).message, 'Chủ Lưỡng Nghi đã tấn công trước lượt của nó. Tự Đánh đã dừng.');
});

test('Thiên Quan crosses the paid gate and resumes after the expected next stage loads', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const dungeon = dungeonById('thien-quan');
  assert.deepEqual(dungeon.floors.map(floor => floor.sceneId), Array.from({ length: 13 }, (_, i) => 20038 + i));
  const hud = { stage: 'Lượt', round: 2, rounds: 13, total: null, killed: null };
  const waiting = { gateOpen: false, hud, emptySweeps: 1 };
  const open = { ...waiting, gateOpen: true, elites: 1 };
  const paid = 'Đã dùng 1 Hoa Hồng. Đang chờ Thiên Quan 3 tải xong…';
  const f = runFixture({ scenes: [20039, 20039, 20040], sessions: [{ statuses: [
    { active: true, message: 'Searching for monsters…', progress: waiting },
    { active: true, message: 'Gate opened.', progress: open },
  ], last: open }, { statuses: [{ active: false, message: 'Stopped on the next stage.' }] }],
  crosses: [{ active: true, arrived: false, message: paid }],
  crossStatuses: [{ active: false, arrived: true, message: 'Đã qua Thiên Quan 3.' }] });
  const run = createDungeonRun(f);
  const running = run.start(dungeon);
  await drive(t, running);
  await running;
  assert.deepEqual(named(f.calls, 'fight'), ['start', 'status', 'status', 'stop', 'start', 'status'], 'Lượt and an empty sweep are not completion');
  assert.deepEqual(f.calls.find(([w, name]) => w === 'walk' && name === 'start')[2],
    { origin, characterId: 3, sceneId: 20039, sceneName: 'Thiên Quan 2', tx: 16, ty: 15 });
  assert.deepEqual(f.calls.find(([w, name]) => w === 'cross' && name === 'start')[2],
    { sceneId: 20039, mapName: 'Thiên Quan 2', gate: { tx: 16, ty: 15 }, nextSceneId: 20040, nextName: 'Thiên Quan 3', paidGate: true });
  assert.deepEqual(named(f.calls, 'leave'), []);
  assert.ok(f.states.some(state => state.phase === 'gate' && state.message === paid));
  const starts = f.calls.filter(([who, name]) => who === 'fight' && name === 'start');
  assert.equal(starts[1][2].map.sceneId, 20040);
  assert.ok(f.calls.indexOf(starts[1]) > f.calls.findIndex(([who, name]) => who === 'cross' && name === 'status'));
});

test('a floor gate the character ended off is walked to again, at most 3 times and only after a finished walk', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const off = { active: false, arrived: false, stuck: true, message: 'Không ở cổng của Thiên Quan 2.' };
  const there = { active: false, arrived: true, message: 'Đã tới cổng.' };
  const short = { active: false, arrived: false, short: true, message: 'Dừng cách cổng 3 ô.' };
  const manual = { active: false, arrived: false, message: 'Bạn tự di chuyển. Đã dừng chuyến đi.' };
  const paid = { active: false, arrived: false, message: 'Đã xác nhận dùng 1 Hoa Hồng. Không xác nhận lại.' };
  const drop = { statuses: [{ active: false, message: 'Stopped on the next stage.' }] };
  for (const [walks, crosses, tries, message] of [
    [[there, short, there], [off, off], 3, /Stopped on the next stage/],
    [[there, there, there], [off, off, off, off], 3, /Không ở cổng của Thiên Quan 2/],
    [[there, manual], [off, off], 2, /Bạn tự di chuyển.*Không ở cổng/],
    [[there], [paid], 1, /Không xác nhận lại/],
  ]) {
    const f = runFixture({ scenes: [20039, 20039, 20040], walks: [...walks], crosses: [...crosses],
      sessions: [{ last: { gateOpen: true } }, drop] });
    const running = createDungeonRun(f).start(dungeonById('thien-quan'));
    await drive(t, running);
    await running;
    assert.deepEqual(named(f.calls, 'walk'), Array(tries).fill('start'));
    assert.deepEqual(named(f.calls, 'cross'), Array(tries).fill('start'));
    assert.match(f.states.at(-1).message, message);
  }
});

test('Thiên Quan stops inside if gate state or the final kill count is unverified', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById, FLOOR_WAIT_MS } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  for (const [sceneId, progress, expected] of [
    [20039, { gateOpen: null, idleMs: FLOOR_WAIT_MS, emptySweeps: 2 }, /chưa cho biết cổng/],
    [20050, { idleMs: FLOOR_WAIT_MS, hud: { killed: 11, total: 12 } }, /Không thấy quái.*Đã hạ 11\/12.*Thiên Quan 13/],
  ]) {
    const f = runFixture({ scenes: [sceneId], sessions: [{ last: progress }] });
    const running = createDungeonRun(f).start(dungeonById('thien-quan'));
    await drive(t, running);
    await running;
    assert.deepEqual(named(f.calls, 'walk'), []);
    assert.deepEqual(named(f.calls, 'leave'), []);
    assert.match(f.states.at(-1).message, expected);
  }
});

test('Thiên Quan returns to Tương Dương after an explicit final-stage HUD clear', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const hud = { killed: 12, total: 12, stage: 'Lượt', round: 13, rounds: 13 };
  const f = runFixture({ scenes: [20050], sessions: [{ last: { hud } }],
    leaves: [{ active: false, arrived: true, message: 'Đã qua cổng ra Tương Dương.' }] });
  const running = createDungeonRun(f).start(dungeonById('thien-quan'));
  await drive(t, running);
  await running;
  assert.deepEqual(f.calls.find(([who, name]) => who === 'leave' && name === 'start')[2], {
    sceneId: 20050, mapName: 'Thiên Quan 13', gate: { tx: 16, ty: 15 }, exitSceneId: 20002, exitName: 'Tương Dương', emptyMap: true,
  });
  assert.equal(f.states.at(-1).message, 'Đã xong Thiên Quan. Đã qua cổng ra Tương Dương.');
});

test('a final floor without a kill count walks to the town gate only after the sweep and loot', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  for (const [dungeonId, sceneId, tx, ty] of [['doanh-trai', 20119, 79, 46], ['thien-quan', 20050, 16, 15]]) {
    const pendingLoot = { emptySweeps: 1, looting: true };
    const finished = { emptySweeps: 1, looting: false };
    const f = runFixture({ scenes: [sceneId], sessions: [{ statuses: [
      { active: true, progress: { emptySweeps: 0, gateOpen: true } },
      { active: true, progress: pendingLoot },
      { active: true, progress: finished },
    ], last: finished }], leaves: [{ active: false, arrived: false, message: 'HUD unverified.' }] });
    const running = createDungeonRun(f).start(dungeonById(dungeonId));
    await drive(t, running);
    await running;
    assert.deepEqual(f.calls.filter(([kind]) => kind === 'fight').map(([, command]) => command),
      ['start', 'status', 'status', 'status', 'stop']);
    const [, , spot] = f.calls.find(([kind]) => kind === 'walk');
    assert.deepEqual([spot.sceneId, spot.tx, spot.ty], [sceneId, tx, ty]);
    assert.match(f.states.at(-1).message, /HUD unverified/);
  }
});

test('the reward notice ends the last floor or a one-map dungeon, after a moment for drops and the loot', async () => {
  const { dungeonById, floorOutcome, floorRunningOutcome, floorProgressText, phaseOutcome, runningOutcome, addKills, emptyTotals,
    progressText, REWARD_SETTLE_MS } = await loadRoutine;
  const thienQuan = dungeonById('thien-quan');
  const hud = { stage: 'Lượt', round: 13, rounds: 13, killed: null, total: null };
  const fresh = { hud, emptySweeps: 0, idleMs: 0, rewardedMs: 0 };
  const settled = { ...fresh, rewardedMs: REWARD_SETTLE_MS };
  assert.equal(floorOutcome(thienQuan, 12, { hud, emptySweeps: 0, idleMs: 0, rewardedMs: null }), null);
  assert.equal(floorOutcome(thienQuan, 12, fresh), 'done');
  assert.equal(floorRunningOutcome(thienQuan, 12, fresh), null, 'drops from the last kill can land a moment later');
  assert.equal(floorRunningOutcome(thienQuan, 12, { ...settled, looting: true }), null);
  assert.equal(floorRunningOutcome(thienQuan, 12, settled), 'done');
  assert.equal(floorOutcome(thienQuan, 11, { ...settled, gateOpen: false }), null, 'not before the last stage');
  assert.equal(floorProgressText(thienQuan, 12, settled), 'Tầng 13/13 · Quái 0 · Đã nhận phần thưởng phó bản');

  const lienTram = dungeonById('lien-tram');
  const totals = addKills(emptyTotals(), { normals: 700, elites: 0, rewardedMs: 0 });
  assert.equal(totals.rewarded, true);
  assert.equal(addKills(totals, { normals: 1, rewardedMs: null }).rewarded, true, 'stays once seen');
  assert.equal(phaseOutcome(lienTram, 'clear', totals, { emptySweeps: 0 }), 'done');
  assert.equal(runningOutcome(lienTram, 'clear', totals, { rewardedMs: 0 }), null);
  assert.equal(runningOutcome(lienTram, 'clear', totals, { rewardedMs: REWARD_SETTLE_MS }), 'done');
  assert.equal(progressText(lienTram, totals), 'Quái 1200/1200 · Boss 8/8');
  assert.equal(progressText(dungeonById('luong-nghi'), { ...totals, hud: { stage: 'Lượt', round: 3, rounds: 5 } }),
    'Lượt 5/5 xong · Quái 700 · Boss 1/1');
});

test('Thiên Quan 13 picks up and walks out once the reward notice comes, with no kill count', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const hud = { stage: 'Lượt', round: 13, rounds: 13, killed: null, total: null };
  const searching = { hud, emptySweeps: 0, idleMs: 30_000, rewardedMs: null };
  const f = runFixture({ scenes: [20050], sessions: [{ statuses: [
    { active: true, progress: searching },
    { active: true, progress: { ...searching, rewardedMs: 0 } },
    { active: true, progress: { ...searching, rewardedMs: 2500, looting: true } },
    { active: true, progress: { ...searching, rewardedMs: 3000 } },
  ], last: { ...searching, rewardedMs: 3000 } }],
  leaves: [{ active: false, arrived: true, message: 'Đã qua cổng ra Tương Dương.' }] });
  const running = createDungeonRun(f).start(dungeonById('thien-quan'));
  await drive(t, running);
  await running;
  assert.deepEqual(named(f.calls, 'fight'), ['start', 'status', 'status', 'status', 'status', 'stop']);
  const [, , spot] = f.calls.find(([kind]) => kind === 'walk');
  assert.deepEqual([spot.sceneId, spot.tx, spot.ty], [20050, 16, 15]);
  assert.equal(f.states.at(-1).message, 'Đã xong Thiên Quan. Đã qua cổng ra Tương Dương.');
});

test('Thiên Quan 13 with nothing left to fight picks up and walks out after the floor wait', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById, FLOOR_WAIT_MS } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const hud = { stage: 'Lượt', round: 13, rounds: 13, killed: null, total: null };
  const empty = { hud, emptySweeps: 0, idleMs: FLOOR_WAIT_MS, rewardedMs: null };
  const f = runFixture({ scenes: [20050], sessions: [{ statuses: [
    { active: true, progress: { ...empty, idleMs: 60_000 } },
    { active: true, progress: { ...empty, looting: true } },
    { active: true, progress: empty },
  ], last: empty }], leaves: [{ active: false, arrived: true, message: 'Đã qua cổng ra Tương Dương.' }] });
  const running = createDungeonRun(f).start(dungeonById('thien-quan'));
  await drive(t, running);
  await running;
  assert.deepEqual(named(f.calls, 'fight'), ['start', 'status', 'status', 'status', 'stop']);
  assert.equal(f.calls.find(([who, name]) => who === 'leave' && name === 'start')[2].emptyMap, true);
  assert.equal(f.states.at(-1).message, 'Đã xong Thiên Quan. Đã qua cổng ra Tương Dương.');
});

test('a one-map dungeon that gets the reward notice while clearing skips the boss phase and walks out', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const done = { normals: 900, elites: 0, emptySweeps: 0, rewardedMs: 5000 };
  const f = runFixture({ sessions: [{ statuses: [{ active: true, progress: done }], last: done }] });
  const running = createDungeonRun(f).start(dungeonById('lien-tram'));
  await drive(t, running);
  await running;
  assert.deepEqual(named(f.calls, 'fight'), ['start', 'status', 'stop'], 'no boss phase');
  assert.equal(f.states.at(-1).message, 'Đã xong Liên Trảm. Đã ở Tương Dương rồi.');
  assert.ok(f.states.some(state => state.progress === 'Quái 1200/1200 · Boss 8/8'));
});

test('Doanh Trại is 20 floors on two maps, each cleared once its next gate opens', async () => {
  const { dungeonById, floorIndex, floorSettings, floorOutcome, floorRunningOutcome, floorProgressText, gateSpot, crossSettings,
    leaveSettings, FLOOR_WAIT_MS } = await loadRoutine;
  const dungeon = dungeonById('doanh-trai');
  assert.equal(dungeon.level, 25);
  assert.deepEqual(dungeon.floors.map(floor => floor.sceneId), [20060, 20110, 20061, 20111, 20062, 20112, 20063, 20113,
    20064, 20114, 20065, 20115, 20066, 20116, 20067, 20117, 20068, 20118, 20069, 20119]);
  assert.deepEqual(plain(dungeon.floors[0]), { sceneId: 20060, mapName: 'Doanh Trại 1', gate: { tx: 86, ty: 29 } });
  assert.deepEqual(plain(dungeon.floors[19]), { sceneId: 20119, mapName: 'Doanh Trại 20', gate: { tx: 79, ty: 46 } });
  assert.deepEqual(dungeon.floors.flatMap((floor, index) =>
    floorSettings(dungeon, index).nativeMoneyFloor ? [floor.sceneId] : []), [20062, 20067]);
  assert.equal(floorIndex(dungeon, 20111), 3);
  assert.equal(floorIndex(dungeon, 20002), -1);

  const settings = floorSettings(dungeon, 2);
  assert.deepEqual(settings.map,
    { sceneId: 20061, name: 'Doanh Trại 3', bossNames: [], normals: true, elites: true, idle: 'sweep', gate: { tx: 86, ty: 29 } },
    'every monster on the floor, and whether its gate has opened');
  assert.deepEqual([settings.oneShot, settings.revive, settings.loot], [true, false, null]);
  assert.equal(floorSettings(dungeon, 19).map.gate, undefined, 'an open exit is not a final-floor clear signal');

  const idle = { normals: 3, elites: 0, emptySweeps: 0, idleMs: 0, gateOpen: false, hud: null };
  assert.equal(floorOutcome(dungeon, 2, idle), null);
  assert.equal(floorOutcome(dungeon, 2, { ...idle, gateOpen: true }), 'done');
  assert.equal(floorOutcome(dungeon, 2, { ...idle, emptySweeps: 3 }), null, 'only the gate says the floor is cleared');
  assert.equal(floorOutcome(dungeon, 2, { ...idle, hud: { killed: 40, total: 40, round: null } }), null);
  assert.equal(floorOutcome(dungeon, 2, { ...idle, idleMs: FLOOR_WAIT_MS }),
    'Không thấy quái trong 2 phút, và cổng sang Doanh Trại 4 vẫn đóng. Đã dừng trong Doanh Trại 3.');
  assert.match(floorOutcome(dungeon, 2, { ...idle, gateOpen: null, idleMs: FLOOR_WAIT_MS }), /chưa cho biết cổng sang Doanh Trại 4 đã mở chưa/);
  assert.equal(floorRunningOutcome(dungeon, 2, { ...idle, gateOpen: true, looting: true }), null, 'picks up the drops first');
  assert.equal(floorRunningOutcome(dungeon, 2, { ...idle, gateOpen: true }), 'done');

  const last = { normals: 0, elites: 0, emptySweeps: 0, idleMs: 0 };
  assert.equal(floorOutcome(dungeon, 19, { ...last, hud: { killed: 39, total: 40, round: null } }), null);
  assert.equal(floorOutcome(dungeon, 19, { ...last, hud: { killed: 40, total: 40, round: null } }), 'done');
  assert.equal(floorOutcome(dungeon, 19, { ...last, gateOpen: true }), null, 'already open is not completion');
  const swept = { ...last, emptySweeps: 1, hud: { stage: 'Lượt', round: 20, rounds: 20 } };
  assert.equal(floorRunningOutcome(dungeon, 19, { ...swept, looting: true }), null);
  assert.equal(floorRunningOutcome(dungeon, 19, { ...swept, looting: false }), 'done');
  assert.equal(floorOutcome(dungeon, 19, { ...swept, hud: { killed: 39, total: 40 } }), null, 'kill count takes precedence');
  assert.equal(floorOutcome(dungeon, 19, { ...last, hud: null, emptySweeps: 1 }), 'done', 'without the HUD, a sweep that finds nothing');
  assert.equal(floorOutcome(dungeon, 19, { ...last, hud: null, idleMs: FLOOR_WAIT_MS - 1 }), null);
  assert.equal(floorOutcome(dungeon, 19, { ...last, hud: { stage: 'Lượt', round: 20, rounds: 20 }, idleMs: FLOOR_WAIT_MS }), 'done',
    'or the floor wait with no monster in sight');
  assert.equal(floorOutcome(dungeon, 18, { ...last, hud: null, idleMs: FLOOR_WAIT_MS, gateOpen: false }).startsWith('Không thấy quái'), true,
    'only on the last floor');
  assert.equal(floorOutcome(dungeon, 19, { ...last, hud: { killed: 39, total: 40, round: null }, emptySweeps: 1 }), null);
  assert.equal(floorOutcome(dungeon, 19, { ...last, hud: { killed: 39, total: 40, round: null }, idleMs: FLOOR_WAIT_MS }),
    'Không thấy quái trong 2 phút, nhưng bảng phó bản mới hiện Đã hạ 39/40. Đã dừng trong Doanh Trại 20.');

  assert.equal(floorProgressText(dungeon, 2, { normals: 5, elites: 1, hud: null }), 'Tầng 3/20 · Quái 6');
  assert.equal(floorProgressText(dungeon, 2, { normals: 5, elites: 1, hud: { killed: 12, total: 40, round: null } }), 'Tầng 3/20 · Đã hạ 12/40');
  assert.equal(floorProgressText(dungeon, 0, null), 'Tầng 1/20 · Quái 0');
  assert.deepEqual(gateSpot({ origin, characterId: 3 }, dungeon.floors[1]),
    { origin, characterId: 3, sceneId: 20110, sceneName: 'Doanh Trại 2', tx: 79, ty: 46 });
  assert.deepEqual(crossSettings(dungeon.floors[1], dungeon.floors[2]),
    { sceneId: 20110, mapName: 'Doanh Trại 2', gate: { tx: 79, ty: 46 }, nextSceneId: 20061, nextName: 'Doanh Trại 3' });
  assert.deepEqual(leaveSettings(dungeon.floors[19], dungeon.exit),
    { sceneId: 20119, mapName: 'Doanh Trại 20', gate: { tx: 79, ty: 46 }, exitSceneId: 20002, exitName: 'Tương Dương' });
  assert.equal(leaveSettings(dungeon.floors[19], dungeon.exit, true).emptyMap, true);
});

test('Doanh Trại runs from the current floor, through each opened gate, and out after floor 20', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const loot = { categories: ['money'], minLevel: 0, minQuality: 0, ownSect: false };
  const f = runFixture({
    scenes: [20069, 20069, 20119],
    sessions: [
      { statuses: [{ active: true, message: 'Đang đánh Bách Trưởng', progress: { normals: 4, elites: 0, gateOpen: false, hud: { killed: 4, total: 30, round: null } } },
        { active: true, message: 'Fighting…', progress: { normals: 30, elites: 0, gateOpen: true, hud: null } }],
      last: { normals: 30, elites: 0, gateOpen: true } },
      { statuses: [{ active: true, message: 'Fighting…', progress: { normals: 40, elites: 0, hud: { killed: 40, total: 40, round: null } } }],
        last: { normals: 40, elites: 0, hud: { killed: 40, total: 40, round: null } } },
    ],
    walks: [{ active: false, arrived: true, message: 'Đã tới Doanh Trại 19 (86, 29).' }, { active: false, arrived: true, message: 'Arrived.' }],
    crosses: [
      { active: false, retry: true, message: 'Đang chờ Doanh Trại 20 tải xong…' },
      { active: true, arrived: false, message: 'Đang qua cổng sang Doanh Trại 20…' },
    ],
    crossStatuses: [{ active: false, arrived: true, message: 'Đã qua Doanh Trại 20.' }],
    leaves: [{ active: false, arrived: true, message: 'Đã ở Tương Dương rồi.' }],
  });
  const running = createDungeonRun(f).start(dungeonById('doanh-trai'), loot, true, true, true);
  await drive(t, running);
  await running;
  const fights = f.calls.filter(([w, name]) => w === 'fight' && name === 'start').map(([, , settings]) => settings);
  assert.deepEqual(fights.map(settings => settings.map.sceneId), [20069, 20119]);
  assert.deepEqual(fights.map(settings => settings.loot), [loot, loot]);
  assert.deepEqual(fights.map(settings => settings.oneShot), [true, true]);
  assert.deepEqual(fights.map(settings => settings.bossSpacing), [true, true]);
  assert.deepEqual(fights.map(settings => settings.revive), [true, true], 'each floor revives with Hoa Hồng when asked');
  assert.deepEqual(f.calls.filter(([w, name]) => w === 'walk' && name === 'start').map(([, , spot]) => [spot.sceneId, spot.tx, spot.ty]),
    [[20069, 86, 29], [20119, 79, 46]], 'walks onto each gate');
  assert.deepEqual(f.calls.find(([w, name]) => w === 'cross' && name === 'start')[2],
    { sceneId: 20069, mapName: 'Doanh Trại 19', gate: { tx: 86, ty: 29 }, nextSceneId: 20119, nextName: 'Doanh Trại 20' });
  assert.deepEqual(f.calls.find(([w, name]) => w === 'leave' && name === 'start')[2],
    { sceneId: 20119, mapName: 'Doanh Trại 20', gate: { tx: 79, ty: 46 }, exitSceneId: 20002, exitName: 'Tương Dương', emptyMap: true });
  assert.ok(f.states.some(state => state.progress === 'Tầng 19/20 · Đã hạ 4/30'));
  assert.ok(f.states.some(state => state.phase === 'gate' && state.message === 'Đang chờ Doanh Trại 20 tải xong…'));
  assert.ok(f.states.some(state => state.progress === 'Tầng 19/20 · Đã hạ 4/30' && state.message === 'Fighting…'),
    'a moment without the HUD keeps the last reading');
  assert.deepEqual(shown(f.states.at(-1)),
    { phase: 'off', message: 'Đã xong Doanh Trại. Đã ở Tương Dương rồi.', progress: 'Tầng 20/20 · Đã hạ 40/40' });
});

test('town start walks to Truyền Tống, enters once, and clears only after verifying the selected dungeon', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  for (const [dungeonId, arrived, scene, expected] of [
    ['doanh-trai', true, 20060, 20060], ['doanh-trai', false, 20002, undefined], ['doanh-trai', true, 20110, undefined],
    ['lien-tram', true, 20032, 20032], ['thien-quan', true, 20038, 20038], ['thien-quan', true, 20039, undefined],
    ['luong-nghi', true, 20176, 20176], ['luong-nghi', true, 20032, undefined],
  ]) {
    const f = runFixture({ scenes: [20002, scene], sessions: [{ start: { active: false, message: 'Fixture done.' } }] });
    f.entrant = { async command(_target, _id, command, settings) {
      f.calls.push(['entry', command, settings]);
      return command === 'start' ? { active: true } : { active: false, arrived, message: 'Entry result.' };
    } };
    const run = createDungeonRun(f).start(dungeonById(dungeonId));
    await drive(t, run);
    await run;
    assert.equal(f.calls.find(([kind]) => kind === 'walk')[2].npcId, 1656);
    assert.deepEqual(named(f.calls, 'entry'), ['start', 'status']);
    assert.equal(f.calls.find(([kind]) => kind === 'entry')[2].difficulty, 0);
    assert.equal(f.calls.find(([kind]) => kind === 'fight')?.[2].map.sceneId, expected);
  }
});

test('Stop during town entry sends no follow-up status or combat command', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const f = runFixture({ scenes: [20002] });
  const runner = createDungeonRun({ ...f, entrant: { async command(_target, _id, command) {
    f.calls.push(['entry', command]);
    if (command === 'start') runner.stop();
    return { active: command === 'start', message: 'Stopped.' };
  } } });
  const running = runner.start(dungeonById('doanh-trai'));
  await drive(t, running);
  await running;
  assert.deepEqual(named(f.calls, 'entry'), ['start', 'stop']);
  assert.deepEqual(named(f.calls, 'fight'), []);
});

test('Doanh Trại stops outside the dungeon, at a prompt at the gate, and on a floor whose gate stays shut', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById, FLOOR_WAIT_MS } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const dungeon = dungeonById('doanh-trai');

  const outside = runFixture({ scenes: [20002] });
  await createDungeonRun(outside).start(dungeon);
  assert.equal(outside.states.at(-1).message, 'Hãy vào Doanh Trại trước.');
  assert.deepEqual(named(outside.calls, 'fight'), []);

  const asked = runFixture({
    scenes: [20060],
    sessions: [{ statuses: [{ active: true, message: 'Fighting…', progress: { normals: 9, elites: 0, gateOpen: true } }], last: { normals: 9, elites: 0, gateOpen: true } }],
    walks: [{ active: false, arrived: true, message: 'Arrived.' }],
    crosses: [{ active: false, arrived: false, message: 'Cổng hỏi “Vào tầng sau?”. Auto MCT không trả lời để bạn tự quyết.' }],
  });
  const asking = createDungeonRun(asked).start(dungeon);
  await drive(t, asking);
  await asking;
  assert.equal(asked.states.at(-1).message, 'Cổng hỏi “Vào tầng sau?”. Auto MCT không trả lời để bạn tự quyết.');
  assert.deepEqual(named(asked.calls, 'cross'), ['start'], 'tried once');
  assert.equal(named(asked.calls, 'fight').filter(name => name === 'start').length, 1);

  const shut = runFixture({
    scenes: [20110],
    sessions: [{ statuses: [{ active: true, message: 'Đang quét bản đồ tìm monster…', progress: { normals: 9, elites: 0, gateOpen: false, idleMs: FLOOR_WAIT_MS } }],
      last: { normals: 9, elites: 0, gateOpen: false, idleMs: FLOOR_WAIT_MS } }],
  });
  const waiting = createDungeonRun(shut).start(dungeon);
  await drive(t, waiting);
  await waiting;
  assert.equal(shut.states.at(-1).message,
    'Không thấy quái trong 2 phút, và cổng sang Doanh Trại 3 vẫn đóng. Đã dừng trong Doanh Trại 2.');
  assert.deepEqual(named(shut.calls, 'walk'), []);
});

test('a Doanh Trại floor the client left during combat waits for the map and continues without walking', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const f = runFixture({
    scenes: [20060, 'loading', 'loading', 20110],
    sessions: [
      { statuses: [{ active: false, message: 'Game hoặc bản đồ đã thay đổi.', progress: { normals: 20, elites: 0, gateOpen: false } }] },
      { statuses: [{ active: true, message: 'Fighting…', progress: { normals: 1, elites: 0, gateOpen: false } }], last: { normals: 1, elites: 0, gateOpen: false } },
    ],
  });
  const run = createDungeonRun(f);
  const running = run.start(dungeonById('doanh-trai'));
  await drive(t, running, () => named(f.calls, 'fight').filter(name => name === 'start').length >= 2);
  run.stop();
  await drive(t, running);
  await running;
  const fights = f.calls.filter(([w, name]) => w === 'fight' && name === 'start').map(([, , settings]) => settings.map.sceneId);
  assert.deepEqual(fights, [20060, 20110]);
  assert.deepEqual(named(f.calls, 'walk'), []);
  assert.equal(f.states.at(-1).message, 'Đã dừng. Chiêu đã xếp hàng có thể vẫn ra.');
});

test('the map check only reads monsters, the map, and the dungeon HUD', async () => {
  const { dungeonProbe } = await import('../../extension/game/dungeon-probe.mjs');
  const line = text => ({ textContent: ` ${text} `, getClientRects: () => [{}] });
  const hidden = { textContent: 'old', getClientRects: () => [] };
  const actors = [
    { kind: 3, name: 'Lính Liên Trảm', mobType: 0, tx: 90, ty: 60 },
    { kind: 3, name: 'Lính Liên Trảm', mobType: 0, tx: 20, ty: 70, dead: true },
    { kind: 3, name: 'Quan Liên Trảm', mobType: 3, tx: 79, ty: 54, hp: 0, maxHp: 44100 },
    { kind: 3, name: 'Quan Liên Trảm', mobType: 3, tx: 70, ty: 60, hp: 0, maxHp: 44100, dead: true, removeAt: 9000 },
    { kind: 1, name: 'Someone', tx: 80, ty: 60 },
  ];
  const window = { vlcm: { game: { self: { id: 3 }, sceneId: 20032, nowMs: 1000, canAttack: actor => !actor.dead }, scene: {
    main: { tx: 80, ty: 60 }, list: actors, info: { id: 20032, name: 'Khu Liên Trảm' }, grid: { w: 160, h: 120 },
  } } };
  const probe = runInNewContext(`(${dungeonProbe.toString()})`, {
    window, location: { origin, pathname: '/choi/' },
    document: { querySelectorAll: () => [line('Đã hạ: 2/1208'), hidden, line('BOSS: 1/8')] },
  });
  assert.deepEqual(plain(probe('read', origin, 3).facts), {
    sceneId: 20032, sceneName: 'Khu Liên Trảm', size: [160, 120], at: [80, 60],
    monsters: [
      { name: 'Lính Liên Trảm', mobType: 0, alive: 1, dead: 1, farthest: 60 },
      { name: 'Quan Liên Trảm', mobType: 3, alive: 1, dead: 1, farthest: 10 },
    ],
    bosses: [
      { name: 'Quan Liên Trảm', mobType: 3, hp: 0, maxHp: 44100, dead: false, noHit: false, attackable: true, goneInMs: null, away: 6 },
      { name: 'Quan Liên Trảm', mobType: 3, hp: 0, maxHp: 44100, dead: true, noHit: false, attackable: false, goneInMs: 8000, away: 10 },
    ],
    hud: ['Đã hạ: 2/1208', 'BOSS: 1/8'],
  });
  window.vlcm.game.loading = true;
  assert.deepEqual(plain(probe('read', origin, 3)), { active: false, message: 'Đang chờ bản đồ tải xong…', retry: true });
  assert.equal(probe('read', origin, 4).retry, undefined);
  assert.match(probe('read', origin, 4).message, /Hãy vào game/);
});

test('Thiên Quan map check reports the next gate state, not the open town exit', async () => {
  const { dungeonProbe } = await import('../../extension/game/dungeon-probe.mjs');
  const next = { x: 16, y: 15 };
  const info = { id: 20039, trans: [{ x: 90, y: 68, closed: false }, next] };
  const window = { vlcm: { game: { self: { id: 3 } }, scene: { main: { tx: 18, ty: 15 }, info, list: [] } } };
  const probe = runInNewContext(`(${dungeonProbe.toString()})`, {
    window, location: { origin, pathname: '/choi/' }, document: { querySelectorAll: () => [] },
  });
  const state = () => probe('read', origin, 3).facts.nextGateOpen;
  assert.equal(state(), null);
  next.closed = true;
  assert.equal(state(), false);
  next.closed = false;
  assert.equal(state(), true);
  info.id = 20050;
  assert.equal(state(), undefined, 'both gates lead to town on the final stage');
});

test('Lưỡng Nghi map check distinguishes same-name live guards by the raw model fields', async () => {
  const { dungeonProbe } = await import('../../extension/game/dungeon-probe.mjs');
  const guard = (tx, file, extra = {}) => ({
    kind: 3, name: 'Thủ Vệ Lưỡng Nghi', tx, ty: 80, hp: 42, mobType: 0, cfgId: 12012, sex: 0,
    body: { file }, ...extra,
  });
  const list = [
    guard(90, 'mid123'), guard(82, 'mid123'), guard(83, 'mid456'), guard(84, 'mid789', { dead: true }),
    guard(85, 'mid789', { hp: 0 }), guard(86, null, { sex: undefined }),
    guard(81, 'mid987', { name: 'Chủ Lưỡng Nghi', mobType: 2 }),
  ];
  const window = { vlcm: { game: { self: { id: 3 } }, scene: {
    main: { tx: 80, ty: 80 }, info: { id: 20176 }, list,
  } } };
  const probe = runInNewContext(`(${dungeonProbe.toString()})`, {
    window, location: { origin, pathname: '/choi/' }, document: { querySelectorAll: () => [] },
  });
  const facts = plain(probe('read', origin, 3).facts);
  assert.deepEqual(facts.guardVariants, [
    { cfgId: 12012, sex: 0, file: 'mid123', alive: 2, at: [82, 80] },
    { cfgId: 12012, sex: 0, file: 'mid456', alive: 1, at: [83, 80] },
    { cfgId: 12012, sex: null, file: null, alive: 1, at: [86, 80] },
  ]);
  assert.equal(facts.monsters[0].name, 'Thủ Vệ Lưỡng Nghi');
});

// Mê Cung, as the map check reads it: floor `floor` from its `loadSeq`-th map load. Gate 2 is listed first, as the
// client's order isn't left to right.
test('Phu Tử Trận parses hint tokens and waits for a new order or the reward notice', async () => {
  const { dungeonById, orderedWaveStep, orderedSettings, parseOrderHint, ORDER_HINT_WAIT_MS } = await loadRoutine;
  const hint = '<font color="red">Gợi ý lượt này:</font>  Hỏa, [ignore] Thủy；【ignore】Khôi.';
  const order = ['hỏa', 'thủy', 'khôi'];
  assert.deepEqual(parseOrderHint(hint), order);
  assert.deepEqual(parseOrderHint('Gợi ý lượt này: (đợi)'), []);
  assert.deepEqual(orderedWaveStep(hint, null, 0), { kind: 'start', order });
  assert.deepEqual(orderedWaveStep('Thủy', order, 0, { active: true }), { kind: 'fight' });
  const finished = { active: true, orderDone: true };
  assert.deepEqual(orderedWaveStep('HỎA THỦY KHÔI', order, 1000, finished), { kind: 'wait' });
  assert.deepEqual(orderedWaveStep('Khôi', order, 1000, finished), { kind: 'start', order: ['khôi'] });
  assert.match(orderedWaveStep('', order, ORDER_HINT_WAIT_MS, finished).message, /60 giây/);
  assert.equal(orderedWaveStep('Hỏa Thủy Khôi', order, ORDER_HINT_WAIT_MS, finished).kind, 'stop');
  assert.equal(orderedWaveStep('', null, ORDER_HINT_WAIT_MS).kind, 'stop');
  assert.equal(orderedWaveStep('Khôi', order, 0, { ...finished, progress: { rewardedMs: 0 } }).kind, 'wait');
  assert.equal(orderedWaveStep('', order, 0, { ...finished, progress: { rewardedMs: 2000 } }).kind, 'exit');
  const dungeon = dungeonById('phu-tu');
  assert.equal(dungeon.gate, undefined);
  const settings = orderedSettings(dungeon, order, null, true, true);
  assert.deepEqual([settings.singleTarget, settings.oneShot, settings.revive, settings.map.order], [true, false, true, order]);
});

test('the ordered map probe reads only the visible hint and switches off known extra-hit weapons', async () => {
  const { dungeonProbe } = await import('../../extension/game/dungeon-probe.mjs');
  const calls = [];
  let mount = 0;
  let visible = true;
  const store = {
    hidden: null, bow: null,
    requestHidden() { calls.push('hidden info'); },
    requestBow() { calls.push('bow info'); },
    hiddenUse(on) { calls.push(['hidden use', on]); },
    bowUse(on) { calls.push(['bow use', on]); },
  };
  const hint = { textContent: ' Gợi ý lượt này: Khôi ', getClientRects: () => visible ? [1] : [] };
  const game = { sceneId: 20175, self: { id: 3 }, canAct: true, mountFight: { id: () => mount }, weaponStore: store };
  const scene = { info: { id: 20175, trans: [{ target: 20002, x: 12, y: 34 }, { target: 20176, x: 50, y: 60 }] }, list: [], main: { tx: 1, ty: 1 } };
  const origin = 'https://h5.mongchiton.vn';
  const probe = runInNewContext(`(${dungeonProbe.toString()})`, {
    window: { vlcm: { game, scene, socket: { open: true } } }, location: { origin, pathname: '/choi/' },
    document: { visibilityState: 'visible', querySelectorAll: () => [], querySelector: selector =>
      selector === '.pb-hud > .pb-hud-line:last-child' ? hint : null }, getComputedStyle: () => ({ visibility: 'visible' }),
  });
  const run = command => probe(command, origin, 3);
  const facts = JSON.parse(JSON.stringify(run('read').facts));
  assert.deepEqual([facts.hint, facts.exitGate], ['Gợi ý lượt này: Khôi', { tx: 12, ty: 34 }]);
  visible = false;
  assert.equal(run('read').facts.hint, '');
  mount = 10;
  assert.match(run('ordered-weapons').message, /Hãy cất thú chiến/);
  assert.deepEqual(calls, []);
  mount = 0;
  assert.equal(run('ordered-weapons').weapons, 'unknown');
  assert.equal(run('ordered-check').weapons, 'unknown');
  store.hidden = { have: true, use: true };
  store.bow = { id: 2, use: true };
  assert.equal(run('ordered-disable').weapons, 'on');
  assert.equal(run('ordered-check').weapons, 'on', 'the off state must be read back');
  store.hidden.use = store.bow.use = false;
  assert.equal(run('ordered-check').weapons, 'off');
  assert.deepEqual(calls, ['hidden info', 'bow info', ['hidden use', false], ['bow use', false]]);
});

const mazeScene = floor => (floor === 1 ? 20033 : 20175 + floor);
const mazeFloor = (floor, loadSeq, extra = {}) => ({
  sceneId: mazeScene(floor), sceneName: `Mê Cung ${floor}`, loadSeq, dead: false, at: [78, 78],
  gates: [
    { tx: 78, ty: 80, target: 20002, targetName: 'Tương Dương', open: true },
    ...(floor < 16 ? [
      { tx: 116, ty: 28, target: mazeScene(floor + 1), targetName: `Mê Cung ${floor + 1}`, open: true },
      { tx: 40, ty: 26, target: mazeScene(floor + 1), targetName: `Mê Cung ${floor + 1}`, open: true },
    ] : []),
  ],
  ...extra,
});
const secretRoom = loadSeq => ({
  sceneId: 20192, sceneName: 'Mê Cung Thần Bí 1', loadSeq, dead: false, at: [70, 70],
  gates: [{ tx: 78, ty: 80, target: 20185, targetName: 'Mê Cung 10', open: true }],
});
const town = { sceneId: 20002, sceneName: 'Tương Dương' };
const walkedTo = calls => calls.filter(([w, name]) => w === 'walk' && name === 'start').map(([, , spot]) => [spot.sceneId, spot.tx, spot.ty]);

test('Mê Cung learns which gate goes up from where each one leads', async () => {
  const { dungeonById, mazeRoom, mazeMemory, learnMazeGate, mazeChoice, mazeStep } = await loadRoutine;
  const dungeon = dungeonById('me-cung');
  assert.deepEqual([dungeon.level, dungeon.maze, dungeon.mazeFloors, dungeon.exit.sceneId], [40, true, 16, 20002]);
  assert.deepEqual(mazeRoom('Mê Cung 3'), { floor: 3 });
  assert.deepEqual(mazeRoom(' Mê  Cung 16 '), { floor: 16 });
  assert.deepEqual(mazeRoom('Mê Cung Thần Bí 2'), { secret: true });
  assert.equal(mazeRoom('Mê Cung 17'), null);
  assert.equal(mazeRoom('Tương Dương'), null);

  let memory = mazeMemory();
  assert.equal(mazeChoice(memory, 1), 1, 'gate 1 first');
  memory = learnMazeGate({ ...memory, pending: { floor: 1, gate: 1 } }, 2);
  assert.deepEqual(memory, { prefer: 1, known: { 1: 1 }, bad: {}, pending: null }, 'up: remembered and preferred');
  memory = learnMazeGate({ ...memory, pending: { floor: 2, gate: 1 } }, 1);
  assert.deepEqual(memory, { prefer: 2, known: { 1: 1 }, bad: { 2: [1] }, pending: null }, 'back: bad there, the other preferred');
  assert.equal(mazeChoice(memory, 1), 1, 'a gate known to go up wins over the preferred one');
  assert.equal(mazeChoice(memory, 2), 2);
  memory = learnMazeGate({ ...memory, pending: { floor: 2, gate: 2 } }, 2);
  assert.equal(mazeChoice(memory, 2), null, 'both gates led back');

  const gates = mazeFloor(4, 1).gates;
  assert.deepEqual(mazeStep(mazeMemory(), { floor: 4 }, gates).gate, gates[2], 'gate 1 is the left one');
  assert.deepEqual(mazeStep({ ...mazeMemory(), prefer: 2 }, { floor: 4 }, gates), { gate: gates[1], number: 2 });
  assert.deepEqual(mazeStep(mazeMemory(), { floor: 4 }, [gates[0], gates[1], { ...gates[2], open: false }]),
    { gate: gates[1], number: 2 }, 'a closed left gate does not change the number of the right gate');
  assert.deepEqual(mazeStep(mazeMemory(), { floor: 16 }, mazeFloor(16, 1).gates), { gate: gates[0], exit: true });
  assert.deepEqual(mazeStep(mazeMemory(), { secret: true }, secretRoom(1).gates), { gate: secretRoom(1).gates[0], secret: true });
  assert.deepEqual(mazeStep(mazeMemory(), { secret: true }, [gates[0]]),
    { stop: 'Không thấy đúng một cổng từ Mê Cung Thần Bí về Mê Cung. Đã dừng.' });
});

test('Mê Cung keeps a gate that goes up and switches after one leads back, without fighting', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const f = runFixture({
    scenes: [mazeFloor(1, 1), mazeFloor(1, 1), mazeFloor(2, 2), mazeFloor(1, 3), mazeFloor(2, 4), mazeFloor(3, 5), town],
  });
  const running = createDungeonRun(f).start(dungeonById('me-cung'));
  await drive(t, running);
  await running;
  assert.deepEqual(walkedTo(f.calls), [[20033, 40, 26], [20177, 40, 26], [20033, 40, 26], [20177, 116, 28], [20178, 116, 28]],
    'gate 1 up from floor 1, gate 1 back from floor 2, then gate 2 there');
  assert.deepEqual(f.calls.find(([w, name]) => w === 'cross' && name === 'start')[2],
    { sceneId: 20033, mapName: 'Mê Cung 1', gate: { tx: 40, ty: 26 }, maze: true, fromSeq: 1 });
  assert.deepEqual(named(f.calls, 'fight'), [], 'nothing is fought');
  assert.ok(f.states.some(state => state.message === 'Cổng 1 của Mê Cung 2 dẫn lùi. Đang đi cổng 1 của Mê Cung 1…'));
  assert.ok(f.states.some(state => state.phase === 'gate' && state.progress === 'Tầng 2/16'));
  assert.equal(f.states.at(-1).message, 'Đã tới Tương Dương, không phải Mê Cung. Đã dừng.');
});

test('Mê Cung stops once both gates of a floor have led back', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const f = runFixture({ scenes: [mazeFloor(5, 1), mazeFloor(5, 1), mazeFloor(4, 2), mazeFloor(5, 3), mazeFloor(5, 4)] });
  const running = createDungeonRun(f).start(dungeonById('me-cung'));
  await drive(t, running);
  await running;
  assert.deepEqual(walkedTo(f.calls), [[20180, 40, 26], [20179, 116, 28], [20180, 116, 28]],
    'gate 1 led back, so gate 2, which came back to the same floor');
  assert.deepEqual(shown(f.states.at(-1)),
    { phase: 'off', message: 'Cổng 2 của Mê Cung 5 dẫn lùi. Cả hai cổng của Mê Cung 5 đều dẫn lùi. Đã dừng.', progress: 'Tầng 5/16' });
});

test('Mê Cung leaves the secret room by its gate back to a floor, and judges the gate on that floor', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const f = runFixture({ scenes: [mazeFloor(9, 1), mazeFloor(9, 1), secretRoom(2), mazeFloor(10, 3), town] });
  const running = createDungeonRun(f).start(dungeonById('me-cung'));
  await drive(t, running);
  await running;
  assert.deepEqual(walkedTo(f.calls), [[20184, 40, 26], [20192, 78, 80], [20185, 40, 26]]);
  assert.deepEqual(f.calls.filter(([w, name]) => w === 'cross' && name === 'start')[1][2],
    { sceneId: 20192, mapName: 'Mê Cung Thần Bí 1', gate: { tx: 78, ty: 80 }, maze: true, fromSeq: 2 });
  assert.ok(f.states.some(state => state.progress === 'Mê Cung Thần Bí' && state.message === 'Đang đi cổng về Mê Cung 10 của Mê Cung Thần Bí 1…'));
  assert.ok(f.states.some(state => state.message === 'Cổng 1 của Mê Cung 9 dẫn lên. Đang đi cổng 1 của Mê Cung 10…'));
});

test('Mê Cung claims the floor 16 reward before walking out and confirming leave once', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const f = runFixture({
    scenes: [mazeFloor(15, 1), mazeFloor(15, 1, { experience: { level: 90, exp: 400 } }),
      mazeFloor(16, 2, { experience: { level: 90, exp: 450 } })],
    leaves: [{ active: true, arrived: false, message: 'Đang chờ hộp thoại rời bản đồ ở cổng…' }],
    leaveStatuses: [{ active: false, arrived: true, message: 'Đã qua cổng ra Tương Dương.' }],
  });
  const running = createDungeonRun(f).start(dungeonById('me-cung'));
  await drive(t, running);
  await running;
  assert.deepEqual(walkedTo(f.calls), [[20190, 40, 26], [20191, 84, 64], [20191, 78, 80]]);
  assert.deepEqual(f.calls.filter(([who, command]) => command === 'start').map(([who]) => who),
    ['walk', 'cross', 'walk', 'reward', 'walk', 'leave']);
  assert.deepEqual(f.calls.find(([who]) => who === 'reward')[2], { loadSeq: 2, experience: { level: 90, exp: 400 } });
  assert.deepEqual(named(f.calls, 'leave'), ['start', 'status']);
  assert.deepEqual(f.calls.find(([w, name]) => w === 'leave' && name === 'start')[2],
    { sceneId: 20191, mapName: 'Mê Cung 16', gate: { tx: 78, ty: 80 }, exitSceneId: 20002, exitName: 'Tương Dương', reached: true });
  assert.deepEqual(shown(f.states.at(-1)), { phase: 'off', message: 'Đã xong Mê Cung. Đã qua cổng ra Tương Dương.', progress: 'Tầng 16/16' });
});

test('Mê Cung stays on floor 16 when the reward cannot be verified', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const f = runFixture({ scenes: [mazeFloor(16, 1, { experience: { level: 90, exp: 400 } })], reward: { active: false, claimed: false, message: 'Reward not verified.' } });
  const running = createDungeonRun(f).start(dungeonById('me-cung'));
  await drive(t, running);
  await running;
  assert.deepEqual(walkedTo(f.calls), [[20191, 84, 64]]);
  assert.deepEqual(named(f.calls, 'reward'), ['start']);
  assert.deepEqual(f.calls.find(([who]) => who === 'reward')[2], { loadSeq: 1, experience: { level: 90, exp: 400 } });
  assert.deepEqual(named(f.calls, 'leave'), []);
  assert.equal(f.states.at(-1).message, 'Reward not verified.');
});

test('Mê Cung switches gates if nothing loads, stops on a prompt at once, and stops on death', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const dungeon = dungeonById('me-cung');
  const idle = { active: false, arrived: false, stuck: true, message: 'Vẫn ở Mê Cung 3 10 giây sau khi tới cổng đã mở.' };
  const stuck = runFixture({ scenes: [mazeFloor(3, 1)], crosses: [idle, idle, idle] });
  const giving = createDungeonRun(stuck).start(dungeon);
  await drive(t, giving);
  await giving;
  assert.deepEqual(walkedTo(stuck.calls), [[20178, 40, 26], [20178, 116, 28]]);
  assert.deepEqual(named(stuck.calls, 'cross'), ['start', 'start']);
  assert.ok(stuck.states.some(state => state.message === `${idle.message} Thử cổng còn lại. Đang đi cổng 2 của Mê Cung 3…`));
  assert.equal(stuck.states.at(-1).message, `${idle.message} Mê Cung 3 không còn cổng khác để thử. Đã dừng.`);

  const advanced = runFixture({ scenes: [mazeFloor(3, 1), mazeFloor(3, 1), mazeFloor(4, 2), { sceneName: 'Tương Dương' }], crosses: [idle] });
  const advancing = createDungeonRun(advanced).start(dungeon);
  await drive(t, advancing);
  await advancing;
  assert.ok(advanced.states.some(state => state.message === 'Cổng 2 của Mê Cung 3 dẫn lên. Đang đi cổng 2 của Mê Cung 4…'));

  const asked = runFixture({
    scenes: [mazeFloor(3, 1)],
    crosses: [{ active: false, arrived: false, message: 'Cổng hỏi “Vào?”. Auto MCT không trả lời để bạn tự quyết.' }],
  });
  const asking = createDungeonRun(asked).start(dungeon);
  await drive(t, asking);
  await asking;
  assert.deepEqual(named(asked.calls, 'cross'), ['start'], 'a prompt is never walked into again');
  assert.equal(asked.states.at(-1).message, 'Cổng hỏi “Vào?”. Auto MCT không trả lời để bạn tự quyết.');

  const dead = runFixture({ scenes: [mazeFloor(3, 1), mazeFloor(3, 1, { dead: true })] });
  const dying = createDungeonRun(dead).start(dungeon);
  await drive(t, dying);
  await dying;
  assert.deepEqual(named(dead.calls, 'walk'), []);
  assert.equal(dead.states.at(-1).message, 'Nhân vật đã chết ở Mê Cung 3. Đã dừng.');

  const outside = runFixture({ scenes: [{ sceneId: 20001, sceneName: 'Chung Nam Sơn 2' }] });
  const away = createDungeonRun(outside).start(dungeon);
  await drive(t, away);
  await away;
  assert.equal(outside.states.at(-1).message, 'Hãy vào Mê Cung trước.');
});

test('Mê Cung map check lists every gate, the map load, and death', async () => {
  const { dungeonProbe } = await import('../../extension/game/dungeon-probe.mjs');
  const info = { id: 20033, name: 'Mê Cung 1', trans: [
    { id: 1232, x: 78, y: 80, target: 20002, targetName: 'Tương Dương' },
    { id: 1233, x: 40, y: 26, target: 20177, targetName: 'Mê Cung 2', closed: false },
    { id: 1234, x: 116, y: 28, target: 20177, targetName: 'Mê Cung 2', closed: true },
  ] };
  const window = { vlcm: { game: { self: { id: 3 }, loadSeq: 7 }, scene: { main: { tx: 70, ty: 70 }, info, list: [] } } };
  const probe = runInNewContext(`(${dungeonProbe.toString()})`, {
    window, location: { origin, pathname: '/choi/' }, document: { querySelectorAll: () => [] },
  });
  const facts = plain(probe('read', origin, 3).facts);
  assert.deepEqual([facts.loadSeq, facts.dead], [7, false]);
  assert.deepEqual(facts.gates, [
    { tx: 78, ty: 80, target: 20002, targetName: 'Tương Dương', open: true },
    { tx: 40, ty: 26, target: 20177, targetName: 'Mê Cung 2', open: true },
    { tx: 116, ty: 28, target: 20177, targetName: 'Mê Cung 2', open: false },
  ]);
  info.name = 'Khu Liên Trảm';
  assert.equal(plain(probe('read', origin, 3).facts).gates, undefined, 'only in Mê Cung');
});
