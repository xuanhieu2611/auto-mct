const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');

const origin = 'http://localhost:3100';
const plain = value => JSON.parse(JSON.stringify(value));
const loadRoutine = import('../../extension/routines/dungeon.mjs');
const loadRunner = import('../../extension/runner/dungeon-run.mjs');

test('Liên Trảm clears 1200 monsters, then 8 bosses, then walks out to Tương Dương', async () => {
  const { dungeonById, phaseSettings, phaseOutcome, progressText, exitSpot, BOSS_WAIT_MS } = await loadRoutine;
  const dungeon = dungeonById('lien-tram');
  assert.equal(dungeon.sceneId, 20032);
  assert.deepEqual(phaseSettings(dungeon, 'clear').map,
    { sceneId: 20032, name: 'Khu Liên Trảm', bossNames: ['Quan Liên Trảm'], normals: true, elites: false, idle: 'sweep' });
  assert.deepEqual(phaseSettings(dungeon, 'bosses').map,
    { sceneId: 20032, name: 'Khu Liên Trảm', bossNames: ['Quan Liên Trảm'], normals: false, elites: true, idle: 'rally' });
  assert.equal(phaseSettings(dungeon, 'clear').loot, null, 'picks nothing up and never revives with items');

  const idle = { emptySweeps: 0, idleMs: 0 };
  assert.equal(phaseOutcome(dungeon, 'clear', { normals: 1199, elites: 0 }, idle), null);
  assert.equal(phaseOutcome(dungeon, 'clear', { normals: 1200, elites: 0 }, idle), 'done');
  assert.equal(phaseOutcome(dungeon, 'clear', { normals: 900, elites: 0 }, { ...idle, emptySweeps: 1 }), 'done', 'nothing left on the map');
  assert.equal(phaseOutcome(dungeon, 'bosses', { normals: 1200, elites: 7 }, { ...idle, idleMs: BOSS_WAIT_MS - 1 }), null);
  assert.equal(phaseOutcome(dungeon, 'bosses', { normals: 1200, elites: 8 }, idle), 'done');
  assert.match(phaseOutcome(dungeon, 'bosses', { normals: 1200, elites: 3 }, { ...idle, idleMs: BOSS_WAIT_MS }),
    /No boss appeared for 2 minutes after 3\/8\. Stopped inside/);
  assert.equal(progressText(dungeon, { normals: 1300, elites: 2 }), 'Quái 1200/1200 · Boss 2/8');
  assert.deepEqual(exitSpot({ origin, characterId: 3 }, dungeon),
    { origin, characterId: 3, anywhere: true, sceneId: 20002, sceneName: 'Tương Dương' });
});

// Fake page adapters. Each combat session answers its start, then its statuses in order, then its stop.
function runFixture({ sessions = [], walks = [], walkStatuses = [] } = {}) {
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
  return { fighter, walker, calls, states, onState: state => states.push(structuredClone(state)) };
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
  assert.deepEqual([starts[0].normals, starts[0].elites, starts[1].normals, starts[1].elites], [true, false, false, true]);
  assert.deepEqual(f.calls.find(([w, name]) => w === 'walk' && name === 'start')[2],
    { origin, characterId: 3, anywhere: true, sceneId: 20002, sceneName: 'Tương Dương' });
  assert.ok(f.states.some(state => state.progress === 'Quái 600/1200 · Boss 0/8'));
  assert.deepEqual(plain(f.states.at(-1)),
    { phase: 'off', message: 'Cleared Liên Trảm. Arrived at Tương Dương.', progress: 'Quái 1200/1200 · Boss 8/8' });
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
    { statuses: [{ active: false, message: 'The game or map changed.', progress: { normals: 0, elites: 8 } }] },
  ] });
  const running = createDungeonRun(f).start(dungeonById('lien-tram'));
  await drive(t, running);
  await running;
  assert.equal(f.states.at(-1).message, 'Cleared Liên Trảm. Already at Tương Dương.');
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
    { kind: 3, name: 'Quan Liên Trảm', mobType: 2, tx: 79, ty: 54 },
    { kind: 1, name: 'Someone', tx: 80, ty: 60 },
  ];
  const window = { vlcm: { game: { self: { id: 3 }, sceneId: 20032 }, scene: {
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
      { name: 'Quan Liên Trảm', mobType: 2, alive: 1, dead: 0, farthest: 6 },
    ],
    hud: ['Đã hạ: 2/1208', 'BOSS: 1/8'],
  });
  assert.match(probe('read', origin, 4).message, /Enter the game/);
});
