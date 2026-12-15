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
function runFixture({ sessions = [], walks = [], walkStatuses = [], leaves = [], leaveStatuses = [] } = {}) {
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
  return { fighter, walker, leaver, calls, states, onState: state => states.push(structuredClone(state)) };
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

test('the dungeon HUD count wins over the routine count, and only an empty map ends the boss phase', async () => {
  const { dungeonById, kills, phaseOutcome, progressText, BOSS_WAIT_MS } = await loadRoutine;
  const dungeon = dungeonById('lien-tram');
  const idle = { emptySweeps: 0, idleMs: 0 };
  const at = (killed, round = null, elites = 0) => ({ normals: 4, elites, hud: { killed, total: 1208, round } });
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
