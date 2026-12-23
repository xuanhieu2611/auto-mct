const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../extension/runner/dungeon-session.mjs');
const loadRoutine = import('../../extension/routines/dungeon.mjs');
const loadQueue = import('../../extension/routines/dungeon-queue.mjs');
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

test('Phu Tử Trận fights two hinted waves, waits for the reward, and leaves at the live gate', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { createDungeonSession } = await load;
  const { dungeonById } = await loadRoutine;
  const f = fixture('ordered');
  const first = 'Gợi ý lượt này: Hỏa, Thủy';
  const second = 'Gợi ý lượt này: Khôi';
  const gate = { tx: 12, ty: 34 };
  const fight = (hint, orderIndex, orderDone, rewardedMs = null) => ({
    active: true, message: 'Đang đánh…', hint, orderIndex, orderDone, progress: { rewardedMs },
  });
  const waves = [
    [fight(first, 1, false), fight(first, 2, true), fight(second, 2, true)],
    [fight(second, 1, true), fight('', 1, true, 0), fight('', 1, true, 2000)],
  ];
  let statuses;
  let latest;
  f.fighter.command = async (_target, _id, command, settings) => {
    f.calls.push(['fight', command, settings]);
    if (command === 'start') {
      statuses = waves.shift();
      return fight(settings.map.order.length === 2 ? first : second, 0, false);
    }
    if (command === 'status') return latest = statuses.shift();
    return { ...latest, active: false };
  };
  let check = 0;
  f.prober.command = async (_target, _id, command) => {
    f.calls.push(['probe', command]);
    if (command === 'ordered-weapons') return { weapons: 'unknown' };
    if (command === 'ordered-disable') return { weapons: 'on' };
    if (command === 'ordered-check') return { weapons: ++check === 1 ? 'on' : 'off' };
    return { facts: { sceneId: 20175, sceneName: 'Phu Tử Trận', hint: first, exitGate: gate } };
  };
  f.walker.command = async (_target, _id, command, settings) => {
    f.calls.push(['walk', command, settings]);
    return { active: false, arrived: true };
  };
  f.leaver.command = async (_target, _id, command, settings) => {
    f.calls.push(['leave', command, settings]);
    return { active: false, arrived: true, message: 'Đã qua cổng ra Tương Dương.' };
  };
  const s = createDungeonSession(f);
  const running = s.start(dungeonById('phu-tu'), null);
  await settle();
  assert.equal(f.calls.some(([page]) => page === 'fight'), false, 'weapons need confirmation before fighting');
  await ticks(t, 3);
  assert.equal(s.snapshot().progress, 'Đang đánh: thủy (2/2)');
  await ticks(t, 1);
  assert.match(s.snapshot().message, /Đang chờ gợi ý/);
  await ticks(t, 2);
  assert.equal(f.calls.some(([page]) => page === 'leave'), false, 'finishing the order is not a reward notice');
  await ticks(t, 2);
  await running;
  const starts = f.calls.filter(([, command]) => command === 'start');
  assert.deepEqual(starts.slice(0, 2).map(([, , settings]) => [settings.singleTarget, settings.map.order]),
    [[true, ['hỏa', 'thủy']], [true, ['khôi']]]);
  assert.deepEqual(starts.slice(2).map(([page, , settings]) => [page, settings.sceneId, settings.gate ?? { tx: settings.tx, ty: settings.ty }]),
    [['walk', 20175, gate], ['leave', 20175, gate]]);
  assert.match(s.snapshot().message, /Đã xong Phu Tử Trận/);
});

test('Phu Tử Trận stops before casting if the first hint cannot be read', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { createDungeonSession } = await load;
  const { dungeonById } = await loadRoutine;
  const f = fixture('no hint');
  f.prober.command = async (_target, _id, command) => command === 'ordered-weapons' ? { weapons: 'off' }
    : { facts: { sceneId: 20175, hint: '' } };
  const s = createDungeonSession(f);
  const running = s.start(dungeonById('phu-tu'), null);
  await settle();
  t.mock.timers.tick(60_000);
  await running;
  assert.match(s.snapshot().message, /Không đọc được.*60 giây/);
  assert.deepEqual(f.calls, []);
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

// Fake pages for a queue run from Tương Dương. `entries` says what Truyền Tống's list does for each phó bản by its
// first map: `enter`, `used` (no attempt left), `locked`, `unreadable` (no count), or `ask` (an unexpected prompt,
// which stops). `{ used, max }` is the row's count, which an entry raises unless `consumes` is false, and which the
// entry checks as the page does: none left is used up, and with `lastCount` it must have gone up. An array plays its
// items one entry at a time. Each phase of a one-map phó bản ends at once with the reward notice, and the walk out
// arrives in Tương Dương. `stored` is the account's storage.
function listFixture(entries, stored = {}) {
  const target = { origin, characterId: 3, tabId: 1, documentId: 'list' };
  let sceneId = 20002;
  const calls = [];
  const lastCounts = [];
  const skips = {
    used: name => `${name} đã hết lượt (2/2 lần).`,
    locked: name => `${name} không có trong danh sách có thể vào.`,
    unreadable: name => `Không đọc được số lượt ${name}.`,
  };
  const skipped = (message, extra) => ({ active: false, arrived: false, skipped: true, message, ...extra });
  return {
    calls, stored, lastCounts,
    storage: {
      get: async keys => Object.fromEntries([keys].flat().filter(key => key in stored).map(key => [key, structuredClone(stored[key])])),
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
        lastCounts.push(entry.lastCount ?? null);
        const plan = entries[entry.dungeonSceneId];
        const what = Array.isArray(plan) ? plan.shift() : plan;
        const enter = extra => {
          sceneId = entry.dungeonSceneId;
          return { active: false, arrived: true, message: `Đã vào ${entry.arrivalName}.`, ...extra };
        };
        if (what && typeof what === 'object') {
          const count = { used: what.used, max: what.max };
          const last = entry.lastCount;
          if (count.used >= count.max) return skipped(`${entry.arrivalName} đã hết lượt (${count.used}/${count.max} lần).`, { count, usedUp: true });
          if (last && (count.max !== last.max || count.used <= last.used)) {
            return skipped(`Số lượt ${entry.arrivalName} là ${count.used}/${count.max} lần, không tăng so với lần trước.`, { count, unchanged: true });
          }
          if (what.consumes !== false) what.used++;
          return enter({ count });
        }
        if (what === 'enter') return enter();
        if (skips[what]) return skipped(skips[what](entry.arrivalName));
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

async function listSession(entries, stored) {
  const { createDungeonSession } = await load;
  const f = listFixture(entries, stored);
  return { ...f, session: createDungeonSession(f) };
}

async function runToEnd(t, s) {
  for (let i = 0; i < 80 && s.busy(); i++) await ticks(t, 1);
  assert.equal(s.busy(), false);
}

test('a queue skips a phó bản with no attempt left or locked, and runs the others in order', async t => {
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
  assert.equal(snap.message, 'Đã chạy hết hàng chờ: 2 xong, 2 bỏ qua.');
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

test('the same phó bản can be queued more than once and interleaved with another, each entry with its own choice', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { session: s, calls } = await listSession({ 20032: 'enter', 20176: 'enter' });
  const seen = [];
  s.subscribe(snap => seen.push(snap));
  const entry = (id, oneShot) => ({ dungeon: dungeonById(id), oneShot });
  void s.startList([entry('lien-tram', true), entry('luong-nghi', false), entry('lien-tram', false), entry('luong-nghi', true)], null);
  await runToEnd(t, s);
  assert.deepEqual(calls.filter(([what]) => what !== 'walk'), [
    ['enter', 20032], ['fight', 20032, true],
    ['enter', 20176], ['fight', 20176, false],
    ['enter', 20032], ['fight', 20032, false],
    ['enter', 20176], ['fight', 20176, true],
  ]);
  assert.deepEqual(s.snapshot().results.map(({ id, outcome }) => [id, outcome]),
    [['lien-tram', 'done'], ['luong-nghi', 'done'], ['lien-tram', 'done'], ['luong-nghi', 'done']]);
  assert.equal(s.snapshot().message, 'Đã chạy hết hàng chờ: 4 xong, 0 bỏ qua.');
  assert.deepEqual([...new Set(seen.filter(({ phase }) => phase !== 'off').map(({ dungeonId, index }) => `${index}:${dungeonId}`))],
    ['0:lien-tram', '1:luong-nghi', '2:lien-tram', '3:luong-nghi'], 'each entry runs at its own place');
});

test('a Hết lượt entry runs again until Truyền Tống says no attempt is left, then the queue moves on', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const { queueProgress } = await loadQueue;
  const { session: s, calls, lastCounts } = await listSession({ 20032: { used: 0, max: 2 }, 20176: { used: 2, max: 2 } });
  const seen = [];
  s.subscribe(snap => seen.push(snap));
  void s.startList([
    { dungeon: dungeonById('lien-tram'), untilUsedUp: true },
    { dungeon: dungeonById('luong-nghi'), untilUsedUp: true },
    { dungeon: dungeonById('lien-tram') },
  ], null);
  await runToEnd(t, s);
  assert.deepEqual(calls.filter(([what]) => what !== 'walk'), [
    ['enter', 20032], ['fight', 20032, true],
    ['enter', 20032], ['fight', 20032, true],
    ['enter', 20032],
    ['enter', 20176],
    ['enter', 20032],
  ], 'two passes while attempts are left, one entry that reads none left, and a used-up entry never fought');
  assert.deepEqual(lastCounts, [null, { used: 0, max: 2 }, { used: 1, max: 2 }, null, null],
    'each repeat must see the count go up from the one its last pass read');
  const { results, message } = s.snapshot();
  assert.deepEqual(results.map(({ id, outcome, passes }) => [id, outcome, passes]),
    [['lien-tram', 'done', 2], ['luong-nghi', 'skipped', 0], ['lien-tram', 'skipped', 0]]);
  assert.equal(results[0].message, 'Đã chạy Liên Trảm 2 lần. Liên Trảm đã hết lượt (2/2 lần).');
  assert.equal(results[1].message, 'Bỏ qua Lưỡng Nghi. Lưỡng Nghi Trận đã hết lượt (2/2 lần).', 'used up before any pass, it is skipped');
  assert.equal(message, 'Đã chạy hết hàng chờ: 1 xong, 2 bỏ qua.');
  const lines = [...new Set(seen.filter(({ phase }) => phase !== 'off').map(({ queue, index, pass, count }) => queueProgress(queue, index, pass, count)))];
  assert.deepEqual(lines, [
    'Phó bản 1/3: Liên Trảm lần 1', 'Phó bản 1/3: Liên Trảm lần 1 (còn 2 lượt)',
    'Phó bản 1/3: Liên Trảm lần 2', 'Phó bản 1/3: Liên Trảm lần 2 (còn 1 lượt)',
    'Phó bản 1/3: Liên Trảm lần 3', 'Phó bản 1/3: Liên Trảm lần 3 (còn 0 lượt)',
    'Phó bản 2/3: Lưỡng Nghi lần 1', 'Phó bản 2/3: Lưỡng Nghi lần 1 (còn 0 lượt)',
    'Phó bản 3/3: Liên Trảm',
  ]);
});

test('a Hết lượt entry never repeats on a count it cannot read or that does not go up', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { dungeonById } = await loadRoutine;
  const queue = [{ dungeon: dungeonById('lien-tram'), untilUsedUp: true }];

  const unreadable = await listSession({ 20032: [{ used: 0, max: 5 }, 'unreadable', { used: 0, max: 5 }] });
  void unreadable.session.startList(queue, null);
  await runToEnd(t, unreadable.session);
  assert.deepEqual(unreadable.calls.filter(([what]) => what !== 'walk'), [['enter', 20032], ['fight', 20032, true], ['enter', 20032]]);
  assert.deepEqual(unreadable.session.snapshot().results.map(({ outcome, passes, message }) => [outcome, passes, message]),
    [['done', 1, 'Đã chạy Liên Trảm 1 lần. Không đọc được số lượt Liên Trảm.']]);

  const stuck = await listSession({ 20032: { used: 1, max: 5, consumes: false } });
  void stuck.session.startList(queue, null);
  await runToEnd(t, stuck.session);
  assert.deepEqual(stuck.calls.filter(([what]) => what !== 'walk'), [['enter', 20032], ['fight', 20032, true], ['enter', 20032]],
    'the pass the game did not count is not repeated');
  assert.equal(stuck.session.snapshot().results[0].outcome, 'done');
  assert.match(stuck.session.snapshot().results[0].message, /^Đã chạy Liên Trảm 1 lần\. Số lượt Liên Trảm là 1\/5 lần, không tăng/);

  // An entry with no count at all, as from a pass begun inside the phó bản, finishes after that pass.
  const { afterPass } = await loadQueue;
  const lienTram = dungeonById('lien-tram');
  assert.deepEqual(afterPass(lienTram, true, [{ outcome: 'done', message: 'xong', count: null }]), { again: true },
    'a first pass begun inside reads its count on the next entry');
  assert.deepEqual(afterPass(lienTram, true, [{ outcome: 'done', message: 'xong', count: null }, { outcome: 'done', message: 'xong', count: null }]),
    { again: false, outcome: 'done', message: 'Đã chạy Liên Trảm 2 lần. Không đọc được số lượt nên không chạy lại.' });
  assert.deepEqual(afterPass(lienTram, true, [
    { outcome: 'done', message: 'xong', count: { used: 1, max: 3 } }, { outcome: 'done', message: 'xong', count: { used: 1, max: 3 } },
  ]), { again: false, outcome: 'done', message: 'Đã chạy Liên Trảm 2 lần. Số lượt không tăng sau lần trước nên không chạy lại.' });
  assert.deepEqual(afterPass(lienTram, false, [{ outcome: 'done', message: 'xong', count: { used: 0, max: 3 } }]),
    { again: false, outcome: 'done', message: 'xong' }, 'without Hết lượt, one pass is the entry');
});

test('a phó bản that stops ends the queue, and Stop starts nothing after the pass running', async t => {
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

  const repeating = await listSession({ 20032: { used: 0, max: 5 }, 20176: 'enter' });
  void repeating.session.startList([{ dungeon: dungeonById('lien-tram'), untilUsedUp: true }, { dungeon: dungeonById('luong-nghi') }], null);
  await settle();
  assert.equal(repeating.session.snapshot().phase, 'clear');
  repeating.session.stop();
  await runToEnd(t, repeating.session);
  assert.deepEqual(repeating.calls.filter(([what]) => what === 'enter'), [['enter', 20032]], 'a Hết lượt entry starts no other pass after Stop');
  assert.deepEqual(repeating.session.snapshot().results.map(({ outcome }) => outcome), ['stopped']);
});

test('the queue is saved per account and restored, keeping duplicates and dropping unknown phó bản', async () => {
  const { dungeonById } = await loadRoutine;
  const first = await listSession({});
  await settle();
  assert.deepEqual(first.session.snapshot().list, [], 'the queue is empty at first');
  await first.session.saveList([
    { id: 'luong-nghi', oneShot: false, untilUsedUp: true },
    { id: 'nowhere', oneShot: true },
    { id: 'lien-tram', oneShot: false },
    { id: 'luong-nghi', untilUsedUp: 'yes' },
    { id: 'me-cung', oneShot: 'yes' },
  ]);
  const saved = [
    { id: 'luong-nghi', oneShot: false, untilUsedUp: true },
    { id: 'lien-tram', oneShot: false, untilUsedUp: false },
    { id: 'luong-nghi', oneShot: dungeonById('luong-nghi').oneShot, untilUsedUp: false },
    { id: 'me-cung', oneShot: dungeonById('me-cung').oneShot, untilUsedUp: false },
  ];
  assert.deepEqual(first.session.snapshot().list, saved);
  assert.deepEqual(first.stored.dungeonQueue, saved);

  // The same account's storage, read by a new session, as after reopening the panel or the app.
  const { createDungeonSession } = await load;
  const again = createDungeonSession({ ...listFixture({}), storage: first.storage });
  await settle();
  assert.deepEqual(again.snapshot().list, saved);

  const empty = await listSession({});
  await settle();
  await empty.session.startQueue(null);
  assert.equal(empty.session.snapshot().message, 'Hàng chờ đang trống. Hãy thêm ít nhất một phó bản.');
  assert.equal(empty.session.busy(), false);
});

test('an earlier Phó bản list becomes the queue once: each ticked phó bản in its order, with its one-shot choice', async () => {
  const dungeonList = [
    { id: 'doanh-trai', on: true, oneShot: true },
    { id: 'lien-tram', on: false, oneShot: true },
    { id: 'me-cung', on: true, oneShot: false },
    { id: 'thien-quan', on: true, oneShot: false },
    { id: 'luong-nghi', on: false, oneShot: false },
  ];
  const migrated = [
    { id: 'doanh-trai', oneShot: true, untilUsedUp: false },
    { id: 'me-cung', oneShot: false, untilUsedUp: false },
    { id: 'thien-quan', oneShot: false, untilUsedUp: false },
  ];
  const old = await listSession({}, { dungeonList });
  await settle();
  assert.deepEqual(old.session.snapshot().list, migrated);
  assert.deepEqual(old.stored.dungeonQueue, migrated, 'the migrated queue is saved, so it is migrated only once');

  await old.session.saveList([]);
  const { createDungeonSession } = await load;
  const later = createDungeonSession({ ...listFixture({}), storage: old.storage });
  await settle();
  assert.deepEqual(later.snapshot().list, [], 'an emptied queue stays empty; the old list is not read again');

  const { savedQueue } = await loadQueue;
  assert.deepEqual(savedQueue({}), { queue: [], migrated: false });
  assert.deepEqual(savedQueue({ dungeonList: 'broken' }), { queue: [], migrated: false });
  assert.deepEqual(savedQueue({ dungeonList: [{ id: 'lien-tram', on: true }, { id: 'lien-tram', on: true }] }),
    { queue: [{ id: 'lien-tram', oneShot: true, untilUsedUp: false }], migrated: true }, 'the old list had each phó bản once');
});

test('the saved queue starts as the panel and Hàng ngày start it, and cannot change while it runs', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const queue = [{ id: 'lien-tram', oneShot: false, untilUsedUp: false }, { id: 'luong-nghi', oneShot: true, untilUsedUp: false }];
  const { session: s, calls } = await listSession({ 20032: 'enter', 20176: 'enter' }, { dungeonQueue: queue });
  await settle();
  void s.startQueue(null, true, false);
  await settle();
  assert.deepEqual(s.snapshot().queue, queue);
  assert.equal(s.snapshot().bossSpacing, true);
  s.saveList([]);
  assert.deepEqual(s.snapshot().list, queue, 'an edit while running is refused');
  await runToEnd(t, s);
  assert.deepEqual(calls.filter(([what]) => what === 'fight'), [['fight', 20032, false], ['fight', 20176, true]]);
});

test('the queue-wide switches default to no boss spacing and revive on, are saved per account, and read back', async () => {
  const first = await listSession({});
  await settle();
  assert.deepEqual(first.session.snapshot().settings, { bossSpacing: false, revive: true });
  assert.equal(first.stored.dungeonSettings, undefined, 'defaults are not written');
  await first.session.saveSettings({ bossSpacing: true, revive: false, other: 1 });
  assert.deepEqual(first.stored.dungeonSettings, { bossSpacing: true, revive: false });
  await first.session.saveSettings({ bossSpacing: 'yes', revive: 0 });
  assert.deepEqual(first.stored.dungeonSettings, { bossSpacing: false, revive: true }, 'only a real true or false counts');

  const { createDungeonSession } = await load;
  first.stored.dungeonSettings = { bossSpacing: true, revive: false };
  const again = createDungeonSession({ ...listFixture({}), storage: first.storage });
  await settle();
  assert.deepEqual(again.snapshot().settings, { bossSpacing: true, revive: false });
});

test('the saved queue starts with the saved switches unless the caller gives others', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const queue = [{ id: 'lien-tram', oneShot: false, untilUsedUp: false }];
  const saved = await listSession({ 20032: 'enter' }, { dungeonQueue: queue, dungeonSettings: { bossSpacing: true, revive: false } });
  await settle();
  void saved.session.startQueue(null);
  await settle();
  assert.deepEqual([saved.session.snapshot().bossSpacing, saved.session.snapshot().revive], [true, false]);
  await runToEnd(t, saved.session);

  const given = await listSession({ 20032: 'enter' }, { dungeonQueue: queue, dungeonSettings: { bossSpacing: true, revive: false } });
  await settle();
  void given.session.startQueue(null, false, true);
  await settle();
  assert.deepEqual([given.session.snapshot().bossSpacing, given.session.snapshot().revive], [false, true]);
  await runToEnd(t, given.session);
});
