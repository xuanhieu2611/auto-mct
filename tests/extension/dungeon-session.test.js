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

// Fake pages for a list run from Tương Dương. `entries` says what Truyền Tống's list does for each phó bản by its
// first map: `enter`, `used` (no attempt left), `locked`, or `ask` (an unexpected prompt, which stops). Each phase
// of a one-map phó bản ends at once with the reward notice, and the walk out arrives in Tương Dương.
function listFixture(entries) {
  const target = { origin, characterId: 3, tabId: 1, documentId: 'list' };
  let sceneId = 20002;
  const calls = [];
  const stored = {};
  const skips = {
    used: name => `${name} đã hết lượt (2/2 lần).`,
    locked: name => `${name} không có trong danh sách có thể vào.`,
  };
  return {
    calls, stored,
    storage: {
      get: async key => (key in stored ? { [key]: structuredClone(stored[key]) } : {}),
      set: async items => Object.assign(stored, structuredClone(items)),
    },
    fighter: {
      prepare: async () => ({ target }),
      async command(_target, _id, command, settings) {
        if (command === 'start') calls.push(['fight', settings.map.sceneId, settings.oneShot]);
        return command === 'start' ? { active: true, message: 'Đang đánh…', progress: {} }
          : { active: command === 'status', message: 'Đang đánh…', progress: { rewardedMs: 5000 } };
      },
    },
    walker: {
      async command(_target, _id, command, settings) {
        if (command !== 'start') return { active: false, message: 'Đã dừng.' };
        if (settings.anywhere) sceneId = settings.sceneId;
        calls.push(['walk', settings.npcName ?? settings.sceneName]);
        return { active: false, arrived: true, message: `Đã tới ${settings.npcName ?? settings.sceneName}.` };
      },
    },
    entrant: {
      async command(_target, _id, command, entry) {
        if (command !== 'start') return { active: false, message: 'Đã dừng.' };
        calls.push(['enter', entry.dungeonSceneId]);
        const what = entries[entry.dungeonSceneId];
        if (what === 'enter') {
          sceneId = entry.dungeonSceneId;
          return { active: false, arrived: true, message: `Đã vào ${entry.arrivalName}.` };
        }
        if (skips[what]) return { active: false, arrived: false, skipped: true, message: skips[what](entry.arrivalName) };
        return { active: false, arrived: false, message: 'Game đang hỏi xác nhận. Hãy kiểm tra trong game.' };
      },
    },
    prober: {
      prepare: async () => ({ target }),
      async command() {
        return { active: false, message: 'read', facts: { sceneId, at: [1, 1], monsters: [], hud: [] } };
      },
    },
    leaver: { async command() { throw new Error('not reached'); } },
    crosser: { async command() { throw new Error('not reached'); } },
  };
}

async function listSession(entries) {
  const { createDungeonSession } = await load;
  const f = listFixture(entries);
  return { ...f, session: createDungeonSession(f) };
}

async function runToEnd(t, s) {
  for (let i = 0; i < 50 && s.busy(); i++) await ticks(t, 1);
  assert.equal(s.busy(), false);
}

test('a list skips a phó bản with no attempt left or locked, and runs the others in order', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { session: s, calls } = await listSession({ 20032: 'enter', 20038: 'used', 20060: 'locked', 20176: 'enter' });
  const seen = [];
  s.subscribe(snap => seen.push(snap));
  const ids = ['lien-tram', 'thien-quan', 'doanh-trai', 'luong-nghi'];
  void s.startList(ids.map((id, i) => ({ dungeon: dungeonById(id), oneShot: i === 0 })), null, false, true);
  await settle();
  assert.equal(s.snapshot().dungeonId, 'lien-tram');
  await runToEnd(t, s);
  const snap = s.snapshot();
  assert.equal(snap.phase, 'off');
  assert.equal(snap.message, 'Đã chạy hết danh sách: 2 xong, 2 bỏ qua.');
  assert.deepEqual(snap.results.map(({ id, outcome }) => [id, outcome]),
    [['lien-tram', 'done'], ['thien-quan', 'skipped'], ['doanh-trai', 'skipped'], ['luong-nghi', 'done']]);
  assert.equal(snap.results[1].message, 'Bỏ qua Thiên Quan. Thiên Quan 1 đã hết lượt (2/2 lần).');
  assert.equal(snap.results[2].message, 'Bỏ qua Doanh Trại. Doanh Trại 1 không có trong danh sách có thể vào.');
  assert.deepEqual(calls.filter(([what]) => what !== 'walk'), [
    ['enter', 20032], ['fight', 20032, true],
    ['enter', 20038], ['enter', 20060],
    ['enter', 20176], ['fight', 20176, false],
  ], 'each phó bản gets its own one-shot choice, and the skipped ones are never fought');
  assert.deepEqual(calls.filter(([what]) => what === 'walk').map(([, where]) => where),
    ['Truyền Tống', 'Tương Dương', 'Truyền Tống', 'Truyền Tống', 'Truyền Tống', 'Tương Dương']);
  assert.deepEqual([...new Set(seen.filter(({ phase }) => phase !== 'off').map(({ dungeonId, index }) => `${index}:${dungeonId}`))],
    ['0:lien-tram', '1:thien-quan', '2:doanh-trai', '3:luong-nghi'], 'the snapshot names the phó bản running and its place');
  const from = seen.findIndex(({ phase }) => phase !== 'off');
  assert.ok(seen.slice(from, -1).every(({ phase }) => phase !== 'off'), 'the session stays busy between phó bản');
});

test('a phó bản that stops ends the list, and Stop starts nothing after the one running', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const list = ids => ids.map(id => ({ dungeon: dungeonById(id) }));
  const asked = await listSession({ 20032: 'enter', 20038: 'ask', 20176: 'enter' });
  void asked.session.startList(list(['lien-tram', 'thien-quan', 'luong-nghi']), null);
  await runToEnd(t, asked.session);
  assert.equal(asked.session.snapshot().message, 'Game đang hỏi xác nhận. Hãy kiểm tra trong game.');
  assert.deepEqual(asked.session.snapshot().results.map(({ outcome }) => outcome), ['done', 'stopped']);
  assert.ok(!asked.calls.some(([what, scene]) => what === 'enter' && scene === 20176), 'Lưỡng Nghi is never entered');

  const stopped = await listSession({ 20032: 'enter', 20176: 'enter' });
  void stopped.session.startList(list(['lien-tram', 'luong-nghi']), null);
  await settle();
  assert.equal(stopped.session.snapshot().phase, 'clear');
  stopped.session.stop();
  await runToEnd(t, stopped.session);
  assert.equal(stopped.session.snapshot().message, 'Đã dừng. Chiêu đã xếp hàng có thể vẫn ra.');
  assert.ok(!stopped.calls.some(([what, scene]) => what === 'enter' && scene === 20176), 'nothing after Stop');
});

test('the list is saved per account and restored, with unknown phó bản dropped and missing ones added unticked', async () => {
  const { DUNGEONS, dungeonById } = await loadRoutine;
  const first = await listSession({});
  await settle();
  assert.deepEqual(first.session.snapshot().list, DUNGEONS.map(({ id, oneShot }) => ({ id, on: false, oneShot })), 'nothing ticked at first');
  const order = [
    { id: 'luong-nghi', on: true, oneShot: false },
    { id: 'nowhere', on: true },
    { id: 'lien-tram', on: true, oneShot: false },
    { id: 'luong-nghi', on: false },
    { id: 'thien-quan', on: false, oneShot: 'yes' },
  ];
  await first.session.saveList(order);
  const saved = [
    { id: 'luong-nghi', on: true, oneShot: false },
    { id: 'lien-tram', on: true, oneShot: false },
    { id: 'thien-quan', on: false, oneShot: dungeonById('thien-quan').oneShot },
    { id: 'doanh-trai', on: false, oneShot: dungeonById('doanh-trai').oneShot },
    { id: 'me-cung', on: false, oneShot: dungeonById('me-cung').oneShot },
  ];
  assert.deepEqual(first.session.snapshot().list, saved);
  assert.deepEqual(first.stored.dungeonList, saved);

  // The same account's storage, read by a new session, as after reopening the panel or the app.
  const { createDungeonSession } = await load;
  const again = createDungeonSession({ ...listFixture({}), storage: first.storage });
  await settle();
  assert.deepEqual(again.snapshot().list, saved);

  await again.startList([], null);
  assert.equal(again.snapshot().message, 'Hãy chọn ít nhất một phó bản.');
  assert.equal(again.busy(), false);
});
