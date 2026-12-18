const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');

const origin = 'http://localhost:3100';
const plain = value => JSON.parse(JSON.stringify(value));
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
  assert.equal(phaseSettings(dungeon, 'clear').revive, false, 'never revives with items');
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
    /No boss appeared for 2 minutes after 3\/8\. Stopped inside/);
  assert.equal(runningOutcome(dungeon, 'bosses', { normals: 1200, elites: 8 }, { ...idle, looting: true }), null,
    'picks up the last drops first');
  assert.equal(runningOutcome(dungeon, 'bosses', { normals: 1200, elites: 8 }, idle), 'done');
  assert.equal(runningOutcome(dungeon, 'bosses', { normals: 1200, elites: 8 }, { ...idle, bossDown: true }), null,
    'the last boss at 0 HP can still be hit for drops');
  assert.match(runningOutcome(dungeon, 'bosses', { normals: 1200, elites: 3 }, { ...idle, idleMs: BOSS_WAIT_MS, looting: true }),
    /No boss appeared/, 'a reason to stop still stops');
  assert.equal(progressText(dungeon, { normals: 1300, elites: 2 }), 'Quái 1200/1200 · Boss 2/8');
  assert.deepEqual(exitSpot({ origin, characterId: 3 }, dungeon),
    { origin, characterId: 3, anywhere: true, sceneId: 20002, sceneName: 'Tương Dương' });
});

// Fake page adapters. Each combat session answers its start, then its statuses in order, then its stop.
// `scenes` are the map checks' scene IDs in order; the last one repeats.
function runFixture({ sessions = [], walks = [], walkStatuses = [], leaves = [], leaveStatuses = [], scenes = [20032], crosses = [], crossStatuses = [] } = {}) {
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
        const reply = next.retry?.shift() ?? next.start ?? { active: true, message: 'Looking for monsters…', progress: {} };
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
      if (name === 'start') return walkQueue.shift() ?? { active: false, arrived: true, message: 'Already at Tương Dương.' };
      if (name === 'status') return walkStatuses.shift() ?? { active: true, message: 'Walking to Tương Dương…' };
      return { active: false, arrived: false, message: 'Stopped.' };
    },
  };
  const leaver = {
    async command(_target, _id, name, settings) {
      calls.push(['leave', name, settings]);
      if (name === 'start') return leaves.shift() ?? { active: false, arrived: false, message: 'No prompt.' };
      if (name === 'status') return leaveStatuses.shift() ?? { active: true, arrived: false, message: 'Leaving for Tương Dương…' };
      return { active: false, arrived: false, message: 'Stopped.' };
    },
  };
  const sceneQueue = [...scenes];
  const prober = {
    async command(_target, _id, name) {
      calls.push(['probe', name]);
      const sceneId = sceneQueue.length > 1 ? sceneQueue.shift() : sceneQueue[0];
      return { active: false, message: '', facts: { sceneId } };
    },
  };
  const crosser = {
    async command(_target, _id, name, settings) {
      calls.push(['cross', name, settings]);
      if (name === 'start') return crosses.shift() ?? { active: false, arrived: true, message: 'Already in the next floor.' };
      if (name === 'status') return crossStatuses.shift() ?? { active: true, arrived: false, message: 'Going through the gate…' };
      return { active: false, arrived: false, message: 'Stopped.' };
    },
  };
  return { fighter, walker, leaver, prober, crosser, calls, states, onState: state => states.push(structuredClone(state)) };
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

test('runs each phase as its own session and adds up the kills', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const f = runFixture({
    sessions: [
      { statuses: [{ active: true, message: 'Fighting Lính Liên Trảm', progress: { normals: 600, elites: 0 } },
        { active: true, message: 'Fighting Lính Liên Trảm', progress: { normals: 1200, elites: 1 } }],
      stop: { active: false, message: 'Stopped.', progress: { normals: 1200, elites: 1 } } },
      { statuses: [{ active: true, message: 'Fighting Quan Liên Trảm', progress: { normals: 0, elites: 4 } }],
      last: { normals: 0, elites: 7 }, stop: { active: false, message: 'Stopped.', progress: { normals: 0, elites: 7 } } },
    ],
    walks: [{ active: true, message: 'Walking to Tương Dương…' }],
    walkStatuses: [{ active: false, arrived: true, message: 'Arrived at Tương Dương.' }],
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
  assert.deepEqual(plain(f.states.at(-1)),
    { phase: 'off', message: 'Cleared Liên Trảm. Arrived at Tương Dương.', progress: 'Quái 1200/1200 · Boss 8/8' });
});

test('a walk out that the server corrects is walked again, up to a limit', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const corrected = { active: false, arrived: false, halted: true, message: 'The server corrected your position. Trip stopped.' };
  const session = () => ({ statuses: [{ active: true, message: 'Fighting…', progress: { normals: 1200, elites: 8 } }], last: { normals: 1200, elites: 8 } });
  const f = runFixture({
    sessions: [session(), session()],
    walks: [{ active: true, message: 'Walking to Tương Dương…' }, { active: true, message: 'Walking to Tương Dương…' }],
    walkStatuses: [corrected, { active: false, arrived: true, message: 'Arrived at Tương Dương.' }],
  });
  const running = createDungeonRun(f).start(dungeonById('lien-tram'));
  await drive(t, running);
  await running;
  assert.deepEqual(named(f.calls, 'walk'), ['start', 'status', 'start', 'status']);
  assert.ok(f.states.some(state => state.message === 'The server corrected your position. Walking again…'));
  assert.equal(f.states.at(-1).message, 'Cleared Liên Trảm. Arrived at Tương Dương.');

  const { WALK_RESTARTS } = await import('../../extension/routines/travel.mjs');
  const stubborn = runFixture({
    sessions: [session(), session()],
    walks: Array.from({ length: WALK_RESTARTS + 1 }, () => ({ active: true, message: 'Walking to Tương Dương…' })),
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
    /No monster in sight for 2 minutes, but the HUD shows 1207\/1208 killed\. Stopped inside/);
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
  assert.deepEqual(plain(f.states.at(-1)),
    { phase: 'off', message: 'Cleared Liên Trảm. Already at Tương Dương.', progress: 'Quái 1200/1200 · Boss 8/8' });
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
        { active: true, message: 'Picking up loot…', progress: { normals: 0, elites: 8, looting: true } }],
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
  assert.match(f.states.at(-1).message, /^Cleared Liên Trảm\./);
});

test('waits for the last walk or cast before the next phase starts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const busy = { active: false, retry: true, message: 'Stop moving and finish the current action first.' };
  const f = runFixture({ sessions: [
    { statuses: [{ active: true, message: 'Fighting…', progress: { normals: 1200, elites: 0 } }], last: { normals: 1200, elites: 0 } },
    { retry: [busy, busy], statuses: [{ active: true, message: 'Fighting…', progress: { normals: 0, elites: 8 } }], last: { normals: 0, elites: 8 } },
  ] });
  const running = createDungeonRun(f).start(dungeonById('lien-tram'));
  await drive(t, running);
  await running;
  assert.equal(named(f.calls, 'fight').filter(name => name === 'start').length, 4);
  assert.match(f.states.at(-1).message, /^Cleared Liên Trảm\. Already at Tương Dương\./);
});

test('a map left before the end, or a boss that never comes, stops inside without walking out', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById, BOSS_WAIT_MS } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const dungeon = dungeonById('lien-tram');

  const left = runFixture({ sessions: [
    { statuses: [{ active: false, message: 'The game or map changed.', progress: { normals: 300, elites: 0 } }] },
  ] });
  const leaving = createDungeonRun(left).start(dungeon);
  await drive(t, leaving);
  await leaving;
  assert.deepEqual(plain(left.states.at(-1)), { phase: 'off', message: 'The game or map changed.', progress: 'Quái 300/1200 · Boss 0/8' });
  assert.deepEqual(named(left.calls, 'walk'), []);

  const waiting = runFixture({ sessions: [
    { statuses: [{ active: true, message: 'Fighting…', progress: { normals: 1200, elites: 0 } }], last: { normals: 1200, elites: 0 } },
    { statuses: [{ active: true, message: 'Waiting for the next boss…', progress: { normals: 0, elites: 5, idleMs: BOSS_WAIT_MS } }],
      last: { normals: 0, elites: 5 } },
  ] });
  const stuck = createDungeonRun(waiting).start(dungeon);
  await drive(t, stuck);
  await stuck;
  assert.match(waiting.states.at(-1).message, /No boss appeared for 2 minutes after 5\/8\. Stopped inside the dungeon\./);
  assert.equal(named(waiting.calls, 'fight').at(-1), 'stop');
  assert.deepEqual(named(waiting.calls, 'walk'), []);

  const elsewhere = runFixture({ sessions: [{ start: { active: false, message: 'Enter Khu Liên Trảm first.' } }] });
  await createDungeonRun(elsewhere).start(dungeon);
  assert.equal(elsewhere.states.at(-1).message, 'Enter Khu Liên Trảm first.');
  assert.deepEqual(named(elsewhere.calls, 'fight'), ['start']);
});

test('a map that closes after the last boss still counts and walks out', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const f = runFixture({ sessions: [
    { statuses: [{ active: true, message: 'Fighting…', progress: { normals: 1200, elites: 0 } }], last: { normals: 1200, elites: 0 } },
    { statuses: [{ active: false, message: 'The game or map changed.', progress: { normals: 0, elites: 8, looting: true } }] },
  ] });
  const running = createDungeonRun(f).start(dungeonById('lien-tram'));
  await drive(t, running);
  await running;
  assert.equal(f.states.at(-1).message, 'Cleared Liên Trảm. Already at Tương Dương.');
});

test('a walk stopped at the gate hands over to the leave prompt, and a missing prompt says both reasons', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const dungeon = dungeonById('lien-tram');
  const done = { normals: 0, elites: 0, hud: { killed: 1208, total: 1208, round: 8 } };
  const cleared = [{ last: done }, { last: done }];
  const gate = { active: true, message: 'Walking to Tương Dương…' };
  const timedOut = { active: false, arrived: false, message: 'Could not get through a portal. Trip stopped.' };
  const f = runFixture({
    sessions: structuredClone(cleared), walks: [gate], walkStatuses: [timedOut],
    leaves: [{ active: true, arrived: false, message: 'Waiting for the leave prompt at the gate…' }],
    leaveStatuses: [{ active: false, arrived: true, message: 'Left through the gate to Tương Dương.' }],
  });
  const running = createDungeonRun(f).start(dungeon);
  await drive(t, running);
  await running;
  assert.deepEqual(f.calls.find(([w, name]) => w === 'leave' && name === 'start')[2],
    { sceneId: 20032, mapName: 'Khu Liên Trảm', gate: { tx: 133, ty: 17 }, exitSceneId: 20002, exitName: 'Tương Dương' });
  assert.equal(f.states.at(-1).message, 'Cleared Liên Trảm. Left through the gate to Tương Dương.');

  const none = runFixture({ sessions: structuredClone(cleared), walks: [gate], walkStatuses: [timedOut],
    leaves: [{ active: false, arrived: false, message: 'No "Đồng ý rời khỏi bản đồ?" prompt at the gate. Not leaving.' }] });
  const missing = createDungeonRun(none).start(dungeon);
  await drive(t, missing);
  await missing;
  assert.equal(none.states.at(-1).message,
    'Could not get through a portal. Trip stopped. No "Đồng ý rời khỏi bản đồ?" prompt at the gate. Not leaving.');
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
  assert.deepEqual(plain(f.states.at(-1)), { phase: 'off', message: 'Stopped. A queued cast may still finish.', progress: 'Quái 40/1200 · Boss 0/8' });
});

const rounds = (stage, round) => ({ killed: null, total: null, stage, round, rounds: 5 });

test('Lưỡng Nghi clears 5 rounds, only then fights its boss, and leaves once the boss is dead', async () => {
  const { dungeonById, phaseSettings, phaseOutcome, runningOutcome, progressText, leaveSettings, BOSS_WAIT_MS } = await loadRoutine;
  const dungeon = dungeonById('luong-nghi');
  assert.deepEqual([dungeon.sceneId, dungeon.level, dungeon.rounds, dungeon.bosses], [20176, 35, 5, 1]);
  assert.deepEqual(phaseSettings(dungeon, 'clear').map, {
    sceneId: 20176, name: 'Lưỡng Nghi Trận', bossNames: ['Chủ Lưỡng Nghi'], normals: true, elites: false, idle: 'sweep', bossesLast: true,
  }, 'clearing never fights the boss back');
  assert.deepEqual(phaseSettings(dungeon, 'bosses').map,
    { sceneId: 20176, name: 'Lưỡng Nghi Trận', bossNames: ['Chủ Lưỡng Nghi'], normals: true, elites: true, idle: 'rally' });
  assert.deepEqual([phaseSettings(dungeon, 'clear').oneShot, phaseSettings(dungeon, 'bosses').oneShot], [false, false]);

  const idle = { emptySweeps: 0, idleMs: 0 };
  const at = (hud, normals = 40, elites = 0) => ({ normals, elites, hud });
  assert.equal(phaseOutcome(dungeon, 'clear', at(rounds('Lượt', 3)), idle), null);
  assert.equal(phaseOutcome(dungeon, 'clear', at(rounds('Lượt', 5)), { ...idle, emptySweeps: 2 }), null,
    'the next round comes once this one dies, so an empty sweep is not the end');
  assert.equal(phaseOutcome(dungeon, 'clear', at(rounds('Lượt', 5), 9999), idle), null, 'no monster count to reach');
  assert.equal(phaseOutcome(dungeon, 'clear', at(rounds('BOSS', 5)), idle), 'done', 'the HUD turns to BOSS');
  assert.equal(phaseOutcome(dungeon, 'clear', at(null), idle), null);
  assert.equal(phaseOutcome(dungeon, 'clear', at(rounds('Lượt', 4)), { ...idle, idleMs: BOSS_WAIT_MS }),
    'No monster in sight for 2 minutes, and the HUD shows Lượt 4/5. Stopped inside the dungeon.');
  assert.equal(phaseOutcome(dungeon, 'clear', at(null), { ...idle, idleMs: BOSS_WAIT_MS }),
    'No monster in sight for 2 minutes, and the HUD is not showing its rounds. Stopped inside the dungeon.');
  assert.equal(phaseOutcome(dungeon, 'bosses', at(rounds('BOSS', 5)), idle), null);
  assert.equal(phaseOutcome(dungeon, 'bosses', at(rounds('BOSS', 5), 40, 1), idle), 'done', 'the boss is dead');
  assert.equal(runningOutcome(dungeon, 'bosses', at(rounds('BOSS', 5), 40, 1), { ...idle, bossDown: true }), null,
    'hit at 0 HP for drops first');
  assert.match(phaseOutcome(dungeon, 'bosses', at(rounds('BOSS', 5)), { ...idle, idleMs: BOSS_WAIT_MS }), /No boss appeared for 2 minutes after 0\/1/);

  assert.equal(progressText(dungeon, at(rounds('Lượt', 3), 57)), 'Lượt 3/5 · Quái 57 · Boss 0/1');
  assert.equal(progressText(dungeon, at(rounds('BOSS', 5), 90, 1)), 'Lượt 5/5 cleared · Quái 90 · Boss 1/1');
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
        { active: true, message: 'Fighting Thủ Vệ Lưỡng Nghi', progress: { normals: 30, elites: 0, emptySweeps: 1, hud: rounds('Lượt', 3) } },
        { active: true, message: 'Searching the map for monsters…', progress: { normals: 75, elites: 0, hud: rounds('BOSS', 5) } },
      ], stop: { active: false, message: 'Stopped.', progress: { normals: 75, elites: 0, hud: rounds('BOSS', 5) } } },
      { statuses: [{ active: true, message: 'Fighting Chủ Lưỡng Nghi', progress: { normals: 0, elites: 0, hud: rounds('BOSS', 5) } },
        { active: true, message: 'Fighting Chủ Lưỡng Nghi', progress: { normals: 0, elites: 1, hud: rounds('BOSS', 5) } }],
      stop: { active: false, message: 'Stopped.', progress: { normals: 0, elites: 1, hud: rounds('BOSS', 5) } } },
    ],
    walks: [{ active: true, message: 'Walking to Tương Dương…' }],
    walkStatuses: [{ active: false, arrived: false, message: 'Could not get through a portal. Trip stopped.' }],
    leaves: [{ active: true, arrived: false, message: 'Leaving for Tương Dương…' }],
    leaveStatuses: [{ active: false, arrived: true, message: 'Left through the gate to Tương Dương.' }],
  });
  const running = createDungeonRun(f).start(dungeonById('luong-nghi'));
  await drive(t, running);
  await running;
  const starts = f.calls.filter(([w, name]) => w === 'fight' && name === 'start').map(([, , settings]) => settings.map);
  assert.deepEqual(starts.map(map => [map.elites, map.bossesLast]), [[false, true], [true, undefined]]);
  assert.ok(f.states.some(state => state.progress === 'Lượt 3/5 · Quái 30 · Boss 0/1'));
  assert.ok(f.states.some(state => state.message === 'Fighting the bosses…'), 'no count to fall short of');
  assert.deepEqual(f.calls.find(([w, name]) => w === 'leave' && name === 'start')[2].bossNames, ['Chủ Lưỡng Nghi']);
  assert.deepEqual(plain(f.states.at(-1)), {
    phase: 'off', message: 'Cleared Lưỡng Nghi. Left through the gate to Tương Dương.', progress: 'Lượt 5/5 cleared · Quái 75 · Boss 1/1',
  });
});

test('a Lưỡng Nghi boss that attacks during the rounds stops the run inside', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const f = runFixture({ sessions: [{ statuses: [{
    active: false, message: 'Chủ Lưỡng Nghi attacked before its turn. Training stopped.', progress: { normals: 12, elites: 0, hud: rounds('Lượt', 2) },
  }] }] });
  const running = createDungeonRun(f).start(dungeonById('luong-nghi'));
  await drive(t, running);
  await running;
  assert.equal(named(f.calls, 'fight').filter(name => name === 'start').length, 1, 'no boss phase');
  assert.deepEqual(named(f.calls, 'walk'), [], 'stays inside');
  assert.equal(f.states.at(-1).message, 'Chủ Lưỡng Nghi attacked before its turn. Training stopped.');
});

test('Thiên Quan waits for the paid popup and resumes after the expected next stage loads', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const dungeon = dungeonById('thien-quan');
  assert.deepEqual(dungeon.floors.map(floor => floor.sceneId), Array.from({ length: 13 }, (_, i) => 20038 + i));
  const hud = { stage: 'Lượt', round: 2, rounds: 13, total: null, killed: null };
  const waiting = { gateOpen: false, hud, emptySweeps: 1 };
  const open = { ...waiting, gateOpen: true, elites: 1 };
  const paid = 'Click Xác nhận yourself to spend 1 Hoa Hồng. Clearing resumes when Thiên Quan 3 loads.';
  const f = runFixture({ scenes: [20039, 20039, 20040], sessions: [{ statuses: [
    { active: true, message: 'Searching for monsters…', progress: waiting },
    { active: true, message: 'Gate opened.', progress: open },
  ], last: open }, { statuses: [{ active: false, message: 'Stopped on the next stage.' }] }],
  crosses: [{ active: true, arrived: false, message: paid }],
  crossStatuses: [{ active: false, arrived: true, message: 'Went through to Thiên Quan 3.' }] });
  const run = createDungeonRun(f);
  const running = run.start(dungeon);
  await drive(t, running);
  await running;
  assert.deepEqual(named(f.calls, 'fight'), ['start', 'status', 'status', 'stop', 'start', 'status'], 'Lượt and an empty sweep are not completion');
  assert.deepEqual(f.calls.find(([w, name]) => w === 'walk' && name === 'start')[2],
    { origin, characterId: 3, sceneId: 20039, sceneName: 'Thiên Quan 2', tx: 16, ty: 15 });
  assert.deepEqual(f.calls.find(([w, name]) => w === 'cross' && name === 'start')[2],
    { sceneId: 20039, mapName: 'Thiên Quan 2', gate: { tx: 16, ty: 15 }, nextSceneId: 20040, nextName: 'Thiên Quan 3', manualGate: true });
  assert.deepEqual(named(f.calls, 'leave'), []);
  assert.ok(f.states.some(state => state.phase === 'gate' && state.message === paid));
  const starts = f.calls.filter(([who, name]) => who === 'fight' && name === 'start');
  assert.equal(starts[1][2].map.sceneId, 20040);
  assert.ok(f.calls.indexOf(starts[1]) > f.calls.findIndex(([who, name]) => who === 'cross' && name === 'status'));
});

test('Thiên Quan stops inside if gate state or the final clear is unverified', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById, FLOOR_WAIT_MS } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  for (const [sceneId, progress, expected] of [
    [20039, { gateOpen: null, idleMs: FLOOR_WAIT_MS, emptySweeps: 2 }, /hasn't said whether the gate/],
    [20050, { emptySweeps: 1 }, /Finished sweeping Thiên Quan 13.*take the exit to Tương Dương yourself/],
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
    leaves: [{ active: false, arrived: true, message: 'Left through the gate to Tương Dương.' }] });
  const running = createDungeonRun(f).start(dungeonById('thien-quan'));
  await drive(t, running);
  await running;
  assert.deepEqual(f.calls.find(([who, name]) => who === 'leave' && name === 'start')[2], {
    sceneId: 20050, mapName: 'Thiên Quan 13', gate: { tx: 16, ty: 15 }, exitSceneId: 20002, exitName: 'Tương Dương',
  });
  assert.equal(f.states.at(-1).message, 'Cleared Thiên Quan. Left through the gate to Tương Dương.');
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
  assert.equal(floorIndex(dungeon, 20111), 3);
  assert.equal(floorIndex(dungeon, 20002), -1);

  const settings = floorSettings(dungeon, 2);
  assert.deepEqual(settings.map,
    { sceneId: 20061, name: 'Doanh Trại 3', bossNames: [], normals: true, elites: true, idle: 'sweep', gate: { tx: 86, ty: 29 } },
    'every monster on the floor, and whether its gate has opened');
  assert.deepEqual([settings.oneShot, settings.revive, settings.loot], [false, false, null]);
  assert.equal(floorSettings(dungeon, 19).map.gate, undefined, 'the last gate is open from the start');

  const idle = { normals: 3, elites: 0, emptySweeps: 0, idleMs: 0, gateOpen: false, hud: null };
  assert.equal(floorOutcome(dungeon, 2, idle), null);
  assert.equal(floorOutcome(dungeon, 2, { ...idle, gateOpen: true }), 'done');
  assert.equal(floorOutcome(dungeon, 2, { ...idle, emptySweeps: 3 }), null, 'only the gate says the floor is cleared');
  assert.equal(floorOutcome(dungeon, 2, { ...idle, hud: { killed: 40, total: 40, round: null } }), null);
  assert.equal(floorOutcome(dungeon, 2, { ...idle, idleMs: FLOOR_WAIT_MS }),
    'No monster in sight for 2 minutes, and the gate to Doanh Trại 4 is still closed. Stopped inside Doanh Trại 3.');
  assert.match(floorOutcome(dungeon, 2, { ...idle, gateOpen: null, idleMs: FLOOR_WAIT_MS }), /hasn't said whether the gate to Doanh Trại 4 is open/);
  assert.equal(floorRunningOutcome(dungeon, 2, { ...idle, gateOpen: true, looting: true }), null, 'picks up the drops first');
  assert.equal(floorRunningOutcome(dungeon, 2, { ...idle, gateOpen: true }), 'done');

  const last = { normals: 0, elites: 0, emptySweeps: 0, idleMs: 0 };
  assert.equal(floorOutcome(dungeon, 19, { ...last, hud: { killed: 39, total: 40, round: null } }), null);
  assert.equal(floorOutcome(dungeon, 19, { ...last, hud: { killed: 40, total: 40, round: null } }), 'done');
  assert.equal(floorOutcome(dungeon, 19, { ...last, hud: null, emptySweeps: 1 }), 'done', 'without the HUD, a sweep that finds nothing');
  assert.equal(floorOutcome(dungeon, 19, { ...last, hud: { killed: 39, total: 40, round: null }, emptySweeps: 1 }), null);
  assert.equal(floorOutcome(dungeon, 19, { ...last, hud: { killed: 39, total: 40, round: null }, idleMs: FLOOR_WAIT_MS }),
    'No monster in sight for 2 minutes, but the HUD shows 39/40 killed. Stopped inside Doanh Trại 20.');

  assert.equal(floorProgressText(dungeon, 2, { normals: 5, elites: 1, hud: null }), 'Tầng 3/20 · Quái 6');
  assert.equal(floorProgressText(dungeon, 2, { normals: 5, elites: 1, hud: { killed: 12, total: 40, round: null } }), 'Tầng 3/20 · Đã hạ 12/40');
  assert.equal(floorProgressText(dungeon, 0, null), 'Tầng 1/20 · Quái 0');
  assert.deepEqual(gateSpot({ origin, characterId: 3 }, dungeon.floors[1]),
    { origin, characterId: 3, sceneId: 20110, sceneName: 'Doanh Trại 2', tx: 79, ty: 46 });
  assert.deepEqual(crossSettings(dungeon.floors[1], dungeon.floors[2]),
    { sceneId: 20110, mapName: 'Doanh Trại 2', gate: { tx: 79, ty: 46 }, nextSceneId: 20061, nextName: 'Doanh Trại 3' });
  assert.deepEqual(leaveSettings(dungeon.floors[19], dungeon.exit),
    { sceneId: 20119, mapName: 'Doanh Trại 20', gate: { tx: 79, ty: 46 }, exitSceneId: 20002, exitName: 'Tương Dương' });
});

test('Doanh Trại runs from the current floor, through each opened gate, and out after floor 20', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const loot = { categories: ['money'], minLevel: 0, minQuality: 0, ownSect: false };
  const f = runFixture({
    scenes: [20069, 20069, 20119],
    sessions: [
      { statuses: [{ active: true, message: 'Fighting Bách Trưởng', progress: { normals: 4, elites: 0, gateOpen: false, hud: { killed: 4, total: 30, round: null } } },
        { active: true, message: 'Fighting…', progress: { normals: 30, elites: 0, gateOpen: true, hud: null } }],
      last: { normals: 30, elites: 0, gateOpen: true } },
      { statuses: [{ active: true, message: 'Fighting…', progress: { normals: 40, elites: 0, hud: { killed: 40, total: 40, round: null } } }],
        last: { normals: 40, elites: 0, hud: { killed: 40, total: 40, round: null } } },
    ],
    walks: [{ active: false, arrived: true, message: 'Arrived at Doanh Trại 19 (86, 29).' }, { active: false, arrived: true, message: 'Arrived.' }],
    crosses: [{ active: true, arrived: false, message: 'Going through the gate to Doanh Trại 20…' }],
    crossStatuses: [{ active: false, arrived: true, message: 'Went through to Doanh Trại 20.' }],
    leaves: [{ active: false, arrived: true, message: 'Already at Tương Dương.' }],
  });
  const running = createDungeonRun(f).start(dungeonById('doanh-trai'), loot);
  await drive(t, running);
  await running;
  const fights = f.calls.filter(([w, name]) => w === 'fight' && name === 'start').map(([, , settings]) => settings);
  assert.deepEqual(fights.map(settings => settings.map.sceneId), [20069, 20119]);
  assert.deepEqual(fights.map(settings => settings.loot), [loot, loot]);
  assert.deepEqual(f.calls.filter(([w, name]) => w === 'walk' && name === 'start').map(([, , spot]) => [spot.sceneId, spot.tx, spot.ty]),
    [[20069, 86, 29], [20119, 79, 46]], 'walks onto each gate');
  assert.deepEqual(f.calls.find(([w, name]) => w === 'cross' && name === 'start')[2],
    { sceneId: 20069, mapName: 'Doanh Trại 19', gate: { tx: 86, ty: 29 }, nextSceneId: 20119, nextName: 'Doanh Trại 20' });
  assert.deepEqual(f.calls.find(([w, name]) => w === 'leave' && name === 'start')[2],
    { sceneId: 20119, mapName: 'Doanh Trại 20', gate: { tx: 79, ty: 46 }, exitSceneId: 20002, exitName: 'Tương Dương' });
  assert.ok(f.states.some(state => state.progress === 'Tầng 19/20 · Đã hạ 4/30'));
  assert.ok(f.states.some(state => state.phase === 'gate'));
  assert.ok(f.states.some(state => state.progress === 'Tầng 19/20 · Đã hạ 4/30' && state.message === 'Fighting…'),
    'a moment without the HUD keeps the last reading');
  assert.deepEqual(plain(f.states.at(-1)),
    { phase: 'off', message: 'Cleared Doanh Trại. Already at Tương Dương.', progress: 'Tầng 20/20 · Đã hạ 40/40' });
});

test('Doanh Trại stops outside the dungeon, at a prompt at the gate, and on a floor whose gate stays shut', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById, FLOOR_WAIT_MS } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const dungeon = dungeonById('doanh-trai');

  const outside = runFixture({ scenes: [20002] });
  await createDungeonRun(outside).start(dungeon);
  assert.equal(outside.states.at(-1).message, 'Enter Doanh Trại first.');
  assert.deepEqual(named(outside.calls, 'fight'), []);

  const asked = runFixture({
    scenes: [20060],
    sessions: [{ statuses: [{ active: true, message: 'Fighting…', progress: { normals: 9, elites: 0, gateOpen: true } }], last: { normals: 9, elites: 0, gateOpen: true } }],
    walks: [{ active: false, arrived: true, message: 'Arrived.' }],
    crosses: [{ active: false, arrived: false, message: 'The gate asked "Vào tầng sau?". Not answering it, so you can decide.' }],
  });
  const asking = createDungeonRun(asked).start(dungeon);
  await drive(t, asking);
  await asking;
  assert.equal(asked.states.at(-1).message, 'The gate asked "Vào tầng sau?". Not answering it, so you can decide.');
  assert.deepEqual(named(asked.calls, 'cross'), ['start'], 'tried once');
  assert.equal(named(asked.calls, 'fight').filter(name => name === 'start').length, 1);

  const shut = runFixture({
    scenes: [20110],
    sessions: [{ statuses: [{ active: true, message: 'Searching the map for monsters…', progress: { normals: 9, elites: 0, gateOpen: false, idleMs: FLOOR_WAIT_MS } }],
      last: { normals: 9, elites: 0, gateOpen: false, idleMs: FLOOR_WAIT_MS } }],
  });
  const waiting = createDungeonRun(shut).start(dungeon);
  await drive(t, waiting);
  await waiting;
  assert.equal(shut.states.at(-1).message,
    'No monster in sight for 2 minutes, and the gate to Doanh Trại 3 is still closed. Stopped inside Doanh Trại 2.');
  assert.deepEqual(named(shut.calls, 'walk'), []);
});

test('a Doanh Trại floor the client already left through its gate goes on to the next one without walking', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { createDungeonRun } = await loadRunner;
  const f = runFixture({
    scenes: [20060, 20110, 20110],
    sessions: [
      { statuses: [{ active: false, message: 'The game or map changed.', progress: { normals: 20, elites: 0, gateOpen: false } }] },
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
  assert.equal(f.states.at(-1).message, 'Stopped. A queued cast may still finish.');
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
  assert.match(probe('read', origin, 4).message, /Enter the game/);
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
