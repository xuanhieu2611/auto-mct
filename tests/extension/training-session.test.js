const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../extension/runner/training-session.mjs');
const origin = 'http://localhost:3100';
const trainingSpot = { sceneId: 20005, sceneName: 'Tuyệt Tình Cốc', tx: 120, ty: 40 };
const settings = { targetMode: 'monsters', range: 20, townOnDeath: true };

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(key) { return key in data ? { [key]: data[key] } : {}; },
    async set(values) { Object.assign(data, values); },
  };
}

// A fake combat page that gains `copper` đồng per status check and reports a death sending the character
// to town on status check `dieAt`.
function combatFixture(name, { copper = 100, dieAt = 0, spot = trainingSpot } = {}) {
  const calls = [];
  const target = { origin, characterId: 3, tabId: 1, documentId: name };
  let checks = 0;
  const reply = (patch = {}) => ({
    active: true, message: `${name} ${checks}`, casts: checks,
    events: Array.from({ length: checks }, (_, i) => ({ at: i, text: `${name} note ${i + 1}`, count: 1 })),
    stats: { ms: checks * 500, copper: checks * copper, exp: checks / 10 }, ...patch,
  });
  return {
    calls,
    prepare: async () => ({ target }),
    async command(_target, _id, command, given) {
      calls.push([command, given]);
      if (command === 'start') { checks = 0; return reply({ spot }); }
      if (command === 'stop') return reply({ active: false, message: 'Đã dừng Tự Đánh.' });
      checks++;
      if (checks === dieAt) return reply({ active: false, sentToTown: true, message: 'Nhân vật đã chết và về thành.' });
      return reply();
    },
  };
}

// Fake travel and teleport pages. `here` is the map the character is on when a trip starts.
function tripFixture({ here = trainingSpot.sceneId } = {}) {
  const calls = [];
  const target = { origin, characterId: 3, tabId: 1, documentId: 'trip' };
  return {
    calls,
    walker: {
      prepare: async () => ({ target }),
      async command(_target, _id, name, given) {
        calls.push([name, given]);
        if (name === 'here') return { active: false, message: '', spot: { sceneId: here, sceneName: '', tx: 1, ty: 1 } };
        return { active: false, arrived: true, message: 'Đã tới.' };
      },
    },
    teleport: {
      async command(_target, _id, name, given) {
        calls.push([name, given]);
        return name === 'quote'
          ? { active: false, message: '', quote: { sceneId: 20219, name: 'Cổ Mộ Mật Thất 3', cost: 1000, levelMin: 50, levelMax: 60, open: true, copper: 5000, level: 55 } }
          : { entered: true, message: 'Đã dịch chuyển tới Cổ Mộ Mật Thất 3.' };
      },
    },
  };
}

async function session({ combat = combatFixture('A'), trip = tripFixture(), storage = memoryStorage(), otherBusy } = {}) {
  const { createTrainingSession } = await load;
  return { combat, trip, storage, session: createTrainingSession({ combat, walker: trip.walker, teleport: trip.teleport, storage, otherBusy }) };
}

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
// Status checks run every 500 ms.
async function checks(t, count) {
  for (let i = 0; i < count; i++) {
    t.mock.timers.tick(500);
    await settle();
  }
}

test('two sessions train independently with no panel attached', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const a = await session({ combat: combatFixture('A', { copper: 100 }) });
  const b = await session({ combat: combatFixture('B', { copper: 7 }) });
  await a.session.start(settings);
  await b.session.start(settings);
  await checks(t, 3);
  assert.equal(a.session.snapshot().training.stats.copper, 300);
  assert.equal(b.session.snapshot().training.stats.copper, 21);

  await a.session.stop();
  await checks(t, 2);
  const stopped = a.session.snapshot().training;
  assert.equal(stopped.phase, 'off');
  assert.equal(stopped.message, 'Đã dừng Tự Đánh.');
  assert.equal(stopped.stats.copper, 300, 'the last metrics stay after Stop');
  assert.equal(b.session.snapshot().training.phase, 'on');
  assert.equal(b.session.snapshot().training.stats.copper, 35);
  assert.equal(b.session.trainingBusy(), true);
  assert.equal(a.session.busy(), false);
  assert.equal(a.combat.calls.filter(([name]) => name === 'status').length, 3);
  assert.equal(b.combat.calls.filter(([name]) => name === 'status').length, 5);
  await b.session.stop();
});

test('a panel attached again sees the latest log, stats, and message', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { session: s } = await session();
  const seen = [];
  const detach = s.subscribe(snap => seen.push(snap));
  await s.start(settings);
  await checks(t, 1);
  detach();
  const heard = seen.length;
  await checks(t, 3);
  assert.equal(seen.length, heard, 'a detached panel hears nothing');

  const { training } = s.snapshot();
  assert.equal(training.phase, 'on');
  assert.equal(training.message, 'A 4');
  assert.deepEqual(training.events.map(event => event.text), ['A note 1', 'A note 2', 'A note 3', 'A note 4']);
  assert.deepEqual(training.stats, { ms: 2000, copper: 400, exp: 0.4 });

  const again = [];
  s.subscribe(snap => again.push(snap));
  await checks(t, 1);
  assert.equal(again.at(-1).training.message, 'A 5');
  await s.stop();
});

test('saved settings load into the session and changes are kept for the next panel', async () => {
  const storage = memoryStorage({ trainingSettings: { targetMode: 'all', range: 35, walkBack: true } });
  const { session: s } = await session({ storage });
  assert.equal(s.snapshot().settings, null);
  await settle();
  assert.equal(s.snapshot().settings.targetMode, 'all');
  assert.equal(s.snapshot().settings.walkBack, true);
  await s.saveSettings({ ...s.snapshot().settings, range: 40, spare: 'both' });
  assert.equal(s.snapshot().settings.range, 40);
  assert.equal(s.snapshot().settings.spare, 'none');
  assert.equal(storage.data.trainingSettings.range, 40);
});

test('a death walks back to where training started and trains again with the same settings', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { session: s, combat, trip } = await session({ combat: combatFixture('A', { dieAt: 2, spot: trainingSpot }) });
  await s.start(settings);
  await checks(t, 2);
  assert.deepEqual(trip.calls.map(([name]) => name), ['start']);
  assert.deepEqual(trip.calls[0][1], { origin, characterId: 3, ...trainingSpot, vipFlight: true });
  const starts = combat.calls.filter(([name]) => name === 'start');
  assert.equal(starts.length, 2);
  assert.deepEqual(starts[1][1], settings);
  assert.equal(s.snapshot().training.phase, 'on');
  assert.equal(s.snapshot().trip.phase, 'off');
  await s.stop();
});

test('Stop ends training without walking back', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { session: s, trip } = await session();
  await s.start(settings);
  await checks(t, 1);
  await s.stop();
  await checks(t, 2);
  assert.equal(s.snapshot().training.phase, 'off');
  assert.deepEqual(trip.calls, []);
});

test('a teleport waiting for approval stays with the session, and approval resumes training', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const floor = { sceneId: 20219, sceneName: 'Cổ Mộ Mật Thất 3', tx: 40, ty: 50 };
  const { session: s, combat, trip } = await session({ combat: combatFixture('A', { dieAt: 1, spot: floor }), trip: tripFixture({ here: 20002 }) });
  const detach = s.subscribe(() => {});
  await s.start(settings);
  detach();
  await checks(t, 1);
  const waiting = s.snapshot();
  assert.equal(waiting.trip.phase, 'approval');
  assert.equal(waiting.trip.quote.cost, 1000);
  assert.equal(waiting.training.message, 'Nhân vật đã chết và về thành. Đang đi về chỗ luyện…');
  assert.equal(s.busy(), true);
  assert.equal(trip.calls.some(([name]) => name === 'enter'), false, 'nothing is sent before approval');

  s.approveTrip();
  await settle();
  assert.deepEqual(trip.calls.map(([name]) => name), ['here', 'start', 'quote', 'enter', 'start']);
  assert.equal(trip.calls[3][1].cost, 1000);
  assert.equal(combat.calls.filter(([name]) => name === 'start').length, 2);
  assert.equal(s.snapshot().training.phase, 'on');
  await s.stop();
});

test('a cancelled trip ends the chain and says so', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const floor = { sceneId: 20219, sceneName: 'Cổ Mộ Mật Thất 3', tx: 40, ty: 50 };
  const { session: s, combat } = await session({ combat: combatFixture('A', { dieAt: 1, spot: floor }), trip: tripFixture({ here: 20002 }) });
  await s.start(settings);
  await checks(t, 1);
  s.stopTrip();
  await settle();
  assert.equal(s.snapshot().trip.phase, 'off');
  assert.equal(s.snapshot().training.message, 'Nhân vật đã chết và về thành. Chưa về được chỗ luyện. Đã hủy. Chưa gửi gì.');
  assert.equal(combat.calls.filter(([name]) => name === 'start').length, 1);
  assert.equal(s.busy(), false);
});

test('another routine controlling the character keeps the walk back from starting', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let other = false;
  const { session: s, trip } = await session({ combat: combatFixture('A', { dieAt: 2 }), otherBusy: () => other });
  await s.start(settings);
  await checks(t, 1);
  other = true;
  await checks(t, 1);
  assert.deepEqual(trip.calls, []);
  assert.equal(s.snapshot().training.message, 'Nhân vật đã chết và về thành. Chưa về được chỗ luyện. Một chức năng khác đang chạy.');
});

test('starting Tự Đánh saves its spot for the account, and a new session reads it back', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const storage = memoryStorage();
  const { session: s } = await session({ storage });
  await settle();
  assert.equal(s.snapshot().spot, null);
  await s.start({ ...settings, townOnDeath: false });
  const saved = { origin, characterId: 3, ...trainingSpot };
  assert.deepEqual(s.snapshot().spot, saved);
  await settle();
  assert.deepEqual(storage.data.trainingSpot, saved);
  await s.stop();
  const { session: again } = await session({ storage });
  await settle();
  assert.deepEqual(again.snapshot().spot, saved);
});

test('Hàng ngày walks back to the saved spot and trains there with the saved settings', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const spot = { origin, characterId: 3, ...trainingSpot };
  const storage = memoryStorage({
    trainingSpot: spot,
    trainingSettings: { targetMode: 'players', range: 10, playerRange: 12, walkBack: true, loot: { enabled: true, categories: ['money', 'drug'], minLevel: 40 } },
  });
  const { session: s, combat, trip } = await session({ storage });
  await settle();
  const result = await s.trainAtSpot();
  assert.deepEqual(result, { trained: true, message: 'Đang Tự Đánh ở Tuyệt Tình Cốc (120, 40).' });
  assert.deepEqual(trip.calls.map(([name]) => name), ['start']);
  assert.deepEqual(trip.calls[0][1], { ...spot, vipFlight: true });
  const [[, started]] = combat.calls.filter(([name]) => name === 'start');
  assert.deepEqual(started, {
    targetMode: 'players', loot: { categories: ['money', 'drug'], minLevel: 0, minQuality: 0, ownSect: false },
    wholeMap: false, range: 10, playerRange: 12, revive: true, townOnDeath: true,
    oneShot: false, elites: true, jumpToPlayers: false, tenthKill: false, spare: 'none',
  });
  assert.equal(s.snapshot().training.phase, 'on');
  await s.stop();
});

test('with no saved spot, or a trip that is stopped, Hàng ngày does not train', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { session: none, trip: noTrip } = await session();
  await settle();
  assert.deepEqual(await none.trainAtSpot(), { trained: false, message: 'Chưa có chỗ luyện. Hãy bắt đầu Tự Đánh ở chỗ luyện một lần.' });
  assert.deepEqual(noTrip.calls, []);

  const floor = { origin, characterId: 3, sceneId: 20219, sceneName: 'Cổ Mộ Mật Thất 3', tx: 40, ty: 50 };
  const { session: s, combat } = await session({ storage: memoryStorage({ trainingSpot: floor }), trip: tripFixture({ here: 20002 }) });
  await settle();
  const walking = s.trainAtSpot();
  await settle();
  assert.equal(s.snapshot().trip.phase, 'approval');
  s.stopTrip();
  assert.deepEqual(await walking, { trained: false, message: 'Chưa về được chỗ luyện. Đã hủy. Chưa gửi gì.' });
  assert.deepEqual(combat.calls, []);
});
