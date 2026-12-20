const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../extension/runner/dungeon-session.mjs');
const loadRoutine = import('../../extension/routines/dungeon.mjs');
const origin = 'http://localhost:3100';

// Fake pages for one account's Liên Trảm. Clearing reports 600 kills, then 1200, and the boss phase 8 bosses.
// The walk out arrives on its first status check.
function fixture(name) {
  const calls = [];
  const target = { origin, characterId: 3, tabId: 1, documentId: name };
  const phases = [
    [{ active: true, message: `${name} clearing`, progress: { normals: 600, elites: 0 } }, { active: true, message: `${name} clearing`, progress: { normals: 1200, elites: 0 } }],
    [{ active: true, message: `${name} bosses`, progress: { normals: 0, elites: 8 } }],
  ];
  let statuses = [];
  let last = {};
  return {
    calls,
    fighter: {
      prepare: async () => ({ target }),
      async command(_target, _id, command, settings) {
        calls.push(['fight', command, settings]);
        if (command === 'start') {
          statuses = phases.shift();
          return { active: true, message: `${name} starting`, progress: {} };
        }
        if (command === 'status') {
          const reply = statuses.shift() ?? { active: true, message: `${name} fighting`, progress: last };
          last = reply.progress;
          return reply;
        }
        return { active: false, message: 'Stopped.', progress: last };
      },
    },
    walker: {
      async command(_target, _id, command) {
        calls.push(['walk', command]);
        if (command === 'start') return { active: true, message: 'Đang đi tới Tương Dương…' };
        return { active: false, arrived: true, message: 'Đã tới Tương Dương.' };
      },
    },
    leaver: { async command() { throw new Error('not reached'); } },
    prober: {
      prepare: async () => ({ target }),
      async command(_target, _id, command) {
        calls.push(['probe', command]);
        return { active: false, message: `${name} map read`, facts: { sceneId: 20032, sceneName: 'Khu Liên Trảm', at: [1, 1], monsters: [], hud: [] } };
      },
    },
    crosser: { async command() { throw new Error('not reached'); } },
  };
}

async function session(name) {
  const { createDungeonSession } = await load;
  const f = fixture(name);
  return { ...f, session: createDungeonSession(f) };
}

const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)); };
async function ticks(t, count) {
  for (let i = 0; i < count; i++) {
    t.mock.timers.tick(500);
    await settle();
  }
}

test('a phó bản moves from clearing to bosses to the exit with no panel attached', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const loot = { categories: ['money'], minLevel: 0, minQuality: 0, ownSect: false };
  const { session: s, calls } = await session('A');
  const running = s.start(dungeonById('lien-tram'), loot, false, true, true);
  await settle();
  assert.equal(s.snapshot().phase, 'clear');
  assert.equal(s.snapshot().dungeonId, 'lien-tram');
  assert.equal(s.snapshot().loot, loot);
  assert.equal(s.snapshot().oneShot, false);
  assert.equal(s.snapshot().bossSpacing, true);
  assert.equal(s.snapshot().revive, true);
  assert.equal(s.busy(), true);
  await ticks(t, 2);
  assert.equal(s.snapshot().phase, 'bosses');
  await ticks(t, 3);
  await running;
  const snap = s.snapshot();
  assert.equal(snap.phase, 'off');
  assert.equal(snap.message, 'Đã xong Liên Trảm. Đã tới Tương Dương.');
  assert.equal(snap.progress, 'Quái 1200/1200 · Boss 8/8');
  assert.equal(s.busy(), false);
  const starts = calls.filter(([who, command]) => who === 'fight' && command === 'start').map(([, , settings]) => settings);
  assert.deepEqual(starts.map(settings => settings.oneShot), [false, false], 'explicitly off overrides the Liên Trảm default');
  assert.ok(starts.every(settings => settings.bossSpacing), 'spacing is forwarded to both phases, including for a boss that attacks during clearing');
  assert.ok(starts.every(settings => settings.revive), 'Hoa Hồng revive is forwarded to both phases');
  assert.ok(starts.every(settings => settings.loot === loot), 'each phase picks up with the filter the run started with');
});

test('two accounts run phó bản independently, and detaching a panel stops nothing', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const a = await session('A');
  const b = await session('B');
  const seen = [];
  const detach = a.session.subscribe(snap => seen.push(snap));
  void a.session.start(dungeonById('lien-tram'), null);
  await settle();
  detach();
  const heard = seen.length;
  await ticks(t, 2);
  assert.equal(seen.length, heard, 'a detached panel hears nothing');
  assert.equal(a.session.snapshot().phase, 'bosses');
  assert.equal(a.session.snapshot().bossSpacing, false, 'spacing is off by default');
  assert.equal(a.session.snapshot().revive, false, 'Hoa Hồng revive is off by default');
  assert.equal(b.session.snapshot().phase, 'off');
  assert.equal(b.session.busy(), false);
  assert.equal(b.calls.length, 0);

  void b.session.start(dungeonById('lien-tram'), null);
  await settle();
  assert.equal(b.session.snapshot().phase, 'clear');
  assert.equal(a.session.snapshot().phase, 'bosses');
  a.session.stop();
  await ticks(t, 1);
  assert.equal(a.session.snapshot().phase, 'off');
  assert.equal(b.session.snapshot().phase, 'clear', 'stopping one account leaves the other running');
  b.session.stop();
  await ticks(t, 1);
});

test('a phó bản needs usable Nhặt đồ settings, and the map check keeps its facts in the session', async () => {
  const { dungeonById } = await loadRoutine;
  const { session: s, calls } = await session('A');
  await s.start(dungeonById('lien-tram'), undefined);
  assert.equal(s.snapshot().phase, 'off');
  assert.equal(s.snapshot().message, 'Kiểm tra cài đặt Nhặt đồ trong Tự Đánh trước.');
  assert.equal(calls.length, 0, 'nothing is sent');

  const checking = s.check();
  assert.equal(s.snapshot().checking, true);
  assert.equal(s.busy(), true);
  await checking;
  assert.equal(s.snapshot().checking, false);
  assert.equal(s.snapshot().message, 'A map read');
  assert.equal(s.snapshot().facts.sceneId, 20032);
  assert.deepEqual(calls, [['probe', 'read']]);
});
