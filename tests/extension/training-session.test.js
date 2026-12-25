const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../extension/runner/training-session.mjs');
const origin = 'http://localhost:3100';
const trainingSpot = { sceneId: 20005, sceneName: 'Tuyệt Tình Cốc', tx: 120, ty: 40 };
const settings = { targetMode: 'monsters', range: 20, townOnDeath: true };
const home = { sceneId: trainingSpot.sceneId, tx: trainingSpot.tx, ty: trainingSpot.ty };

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
function combatFixture(name, { copper = 100, dieAt = 0, spot = trainingSpot, live = () => undefined } = {}) {
  const calls = [];
  const targets = [];
  const target = { origin, characterId: 3, tabId: 1, documentId: name };
  let checks = 0;
  const reply = (patch = {}) => ({
    active: true, message: `${name} ${checks}`, casts: checks, liveInRange: live(),
    events: Array.from({ length: checks }, (_, i) => ({ at: i, text: `${name} note ${i + 1}`, count: 1 })),
    stats: { ms: checks * 500, copper: checks * copper, exp: checks / 10 }, ...patch,
  });
  return {
    calls,
    targets,
    target,
    prepare: async () => ({ target }),
    async command(to, _id, command, given) {
      calls.push([command, given]);
      targets.push([command, to]);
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

// The game can be read, with the character alive and no prompt open.
const calmBoss = { command: async () => ({ done: true, dead: false }) };

async function session({ combat = combatFixture('A'), trip = tripFixture(), storage = memoryStorage(), otherBusy, supplier, boss = calmBoss, channeler } = {}) {
  const { createTrainingSession } = await load;
  const troubles = [];
  const settled = [];
  const onTrouble = (message, { stopped = false } = {}) => troubles.push([stopped ? 'stopped' : 'goes on', message]);
  return { combat, trip, storage, troubles, settled, session: createTrainingSession({ combat, walker: trip.walker, teleport: trip.teleport,
    storage, otherBusy, supplier, boss, channeler, onTrouble, settleSpend: () => settled.push(true) }) };
}

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
// Status checks run every 500 ms.
async function checks(t, count) {
  for (let i = 0; i < count; i++) {
    t.mock.timers.tick(500);
    await settle();
  }
}

for (const scenario of ['confirmed', 'timeout', 'wrong count', 'unreadable', 'unusable', 'prompt', 'empty', 'off']) {
  test(`Tự Đánh x2 pill: ${scenario}`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    let count = scenario === 'empty' ? 0 : 3;
    let buff = false;
    let sent = false;
    const calls = [];
    const { session: s, combat, troubles, settled } = await session({ supplier: {
      async command(target, _id, name, args) {
        assert.equal(target.documentId, 'A');
        calls.push(name);
        if (name === 'exp-off') return {};
        if (name === 'exp-read') return { done: !(sent && scenario === 'unreadable'), count, buff, expBuff: buff, cooldown: 0, ready: true };
        assert.equal(name, 'exp-use');
        assert.deepEqual(args, { count: 3 });
        sent = true;
        if (scenario === 'unusable') return { unavailable: true, message: 'Không dùng được.' };
        if (scenario === 'confirmed') { count--; buff = true; }
        if (scenario === 'wrong count') { count -= 2; buff = true; }
        return { sent: true, prompted: scenario === 'prompt' };
      },
    } });
    await s.start({ ...settings, expPill: scenario !== 'off' });
    await checks(t, 13);
    const { phase, message, casts } = s.snapshot().training;
    const stops = ['unreadable', 'prompt'].includes(scenario);
    const turnedOff = ['timeout', 'wrong count', 'unusable'].includes(scenario);
    assert.equal(phase, stops ? 'off' : 'on');
    if (stops) assert.match(message, scenario === 'prompt' ? /hộp thoại/ : /Chưa xác nhận/);
    else assert.equal(casts, 13, 'combat status continued through the checks');
    assert.equal(combat.calls.filter(([name]) => name === 'stop').length, Number(stops));
    assert.deepEqual(troubles.map(([kind]) => kind), stops ? ['stopped'] : turnedOff ? ['goes on'] : []);
    if (turnedOff) assert.match(troubles[0][1], /Đã tắt Tự dùng Kinh Nghiệm Đơn x2 tới lần Bắt đầu sau\.$/);
    assert.equal(calls.filter(name => name === 'exp-off').length, Number(turnedOff), 'the running page hears the pill is off');
    assert.equal(settled.length, Number(turnedOff), 'an unreadable or prompted use stays unconfirmed');
    assert.equal(calls.filter(name => name === 'exp-use').length, ['empty', 'off'].includes(scenario) ? 0 : 1);
    if (scenario === 'off') assert.deepEqual(calls, []);
    await s.stop();
  });
}

for (const scenario of ['confirmed', 'new break', 'no repair confirmation', 'wrong count', 'prompt', 'empty with repair', 'empty without repair', 'stone off']) {
  test(`Tự Đánh Đá Mài: ${scenario}`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    let count = scenario.startsWith('empty') ? 0 : scenario === 'new break' || scenario === 'wrong count' ? 2 : 1;
    let broken = [{ slot: 1 }];
    let prompted = false;
    const calls = [];
    const { session: s, trip, troubles } = await session({ supplier: {
      async command(target, _id, name, args) {
        assert.equal(target.documentId, 'A');
        calls.push(name);
        if (name === 'stone-off') return {};
        if (name === 'read') return { done: true, broken, repairStoneCount: count };
        if (name === 'stone-read') return { done: true, count, broken, ready: true, prompted };
        if (name === 'start') {
          assert.deepEqual(args, { op: 'repair', cap: 500_000 });
          broken = [];
          return { done: true };
        }
        assert.equal(name, 'stone-use');
        assert.deepEqual(args, { count });
        count -= scenario === 'wrong count' ? 2 : 1;
        if (scenario !== 'no repair confirmation') broken = [];
        if (scenario === 'prompt') prompted = true; // Appears on the next poll, not at the send.
        return { sent: true };
      },
    } });
    await s.start({ ...settings, repairStone: scenario !== 'stone off', repair: scenario !== 'empty without repair' });
    await checks(t, 13);
    if (scenario === 'new break') {
      assert.equal(calls.filter(name => name === 'stone-use').length, 1);
      broken = [{ slot: 3 }];
    }
    await checks(t, 10);
    const { phase, message } = s.snapshot().training;
    const turnedOff = ['no repair confirmation', 'wrong count'].includes(scenario);
    assert.equal(phase, scenario === 'prompt' ? 'off' : 'on');
    if (scenario === 'prompt') assert.match(message, /hộp thoại.*Đá Mài/);
    assert.deepEqual(troubles.map(([kind]) => kind), scenario === 'prompt' ? ['stopped'] : turnedOff ? ['goes on'] : []);
    if (turnedOff) assert.match(troubles[0][1], /Chưa xác nhận.*Đá Mài.*Đã tắt Tự dùng Đá Mài/);
    assert.equal(calls.filter(name => name === 'stone-off').length, Number(turnedOff));
    const uses = scenario === 'new break' ? 2 : Number(!scenario.startsWith('empty') && scenario !== 'stone off');
    assert.equal(calls.filter(name => name === 'stone-use').length, uses);
    if (scenario === 'stone off') assert.equal(calls.includes('stone-read'), false);
    // With no Đá Mài left and gear still broken, Sửa đồ takes over once Đá Mài is off.
    const repairs = ['empty with repair', 'no repair confirmation'].includes(scenario);
    assert.equal(calls.filter(name => name === 'start').length, Number(repairs));
    assert.equal(trip.calls.length, repairs ? 2 : 0);
    await s.stop();
  });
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
  assert.deepEqual(s.snapshot().settings.spare, { guild: false, party: false, spouse: false, names: [] });
  assert.equal(storage.data.trainingSettings.range, 40);
});

test('a death walks back to where training started and trains again with the same settings', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { session: s, combat, trip } = await session({ combat: combatFixture('A', { dieAt: 2, spot: trainingSpot }) });
  await s.start(settings);
  await checks(t, 2);
  assert.deepEqual(trip.calls.map(([name]) => name), ['start']);
  assert.deepEqual(trip.calls[0][1], { origin, characterId: 3, ...trainingSpot, vipFlight: true, handOver: true });
  const starts = combat.calls.filter(([name]) => name === 'start');
  assert.equal(starts.length, 2);
  assert.equal(starts[0][1].home, undefined);
  assert.deepEqual(starts[1][1], { ...settings, home }, 'Tự Đánh walks the last tiles to the spot itself');
  // The restart goes to the game page, not to the saved spot.
  assert.deepEqual(combat.targets.filter(([name]) => name === 'start').map(([, target]) => target), [combat.target, combat.target]);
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
  assert.deepEqual(trip.calls[0][1], { ...spot, vipFlight: true, handOver: true });
  const [[, started]] = combat.calls.filter(([name]) => name === 'start');
  assert.deepEqual(started, {
    home, targetMode: 'players', loot: { categories: ['money', 'drug'], minLevel: 0, minQuality: 0, ownSect: false },
    wholeMap: false, range: 10, playerRange: 12, revive: true, townOnDeath: true,
    oneShot: true, oneShotWalk: 'loop', elites: true, jumpToPlayers: false, pkJumpStyle: 'around', tenthKill: false,
    spare: { guild: false, party: false, spouse: false, names: [] },
    repair: false, repairStone: false, expPill: false, potions: { enabled: false, items: [], cap: 100_000 },
    spotRotation: false, spots: [], bossHunt: { enabled: false, names: [] }, socBau: false,
  });
  assert.equal(s.snapshot().training.phase, 'on');
  await s.stop();
});

test('rotation waits for 30 continuous seconds, travels free and makes the new spot the walk-back home', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const first = { origin, characterId: 3, ...trainingSpot };
  const second = { ...first, sceneId: 20006, sceneName: 'Bãi khác', tx: 50 };
  let live = 1;
  const { session: s, combat, trip, storage } = await session({ combat: combatFixture('A', { live: () => live, dieAt: 85 }) });
  const original = { ...settings, spotRotation: true, spots: [first, second] };
  await s.start(original);
  await checks(t, 20);
  live = 2;
  await checks(t, 1);
  live = 1;
  await checks(t, 60);
  assert.deepEqual(trip.calls, [], 'a repopulated spot reset the timer');
  await checks(t, 1);
  assert.deepEqual(trip.calls, [['start', { ...second, vipFlight: true, handOver: true }]]);
  assert.deepEqual(combat.calls.filter(([name]) => name !== 'status'), [['start', original], ['stop', undefined], ['start', { ...original, home: { sceneId: 20006, tx: 50, ty: 40 } }]]);
  assert.equal(s.snapshot().outing.kind, 'spot');
  assert.equal(s.snapshot().training.phase, 'on');
  assert.deepEqual(s.snapshot().spot, second);
  assert.deepEqual(storage.data.trainingSpot, second);
  live = 2;
  await checks(t, 85);
  assert.deepEqual(trip.calls.at(-1), ['start', { ...second, vipFlight: true, handOver: true }]);
  assert.equal(trip.calls.filter(([name]) => name === 'start').length, 2);
  assert.equal(s.snapshot().training.phase, 'on');
  await s.stop();
});

test('adding a spot reads the current tile without starting a trip', async () => {
  const { session: s, trip } = await session();
  assert.deepEqual(await s.readCurrentSpot(), {
    spot: { origin, characterId: 3, sceneId: trainingSpot.sceneId, sceneName: '', tx: 1, ty: 1 }, message: '',
  });
  assert.deepEqual(trip.calls, [['here', undefined]]);
});

function supplies(facts, outcome) {
  const calls = [];
  return {
    calls,
    async command(target, _id, name, given) {
      assert.equal(target.documentId, 'A', 'supply calls stay pinned to the combat document');
      calls.push([name, given]);
      return name === 'read' ? { done: true, repairStoneCount: 0, ...facts } : outcome;
    },
  };
}

test('repair pauses combat, travels for free, repairs, returns and resumes without walk-back enabled', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const supplier = supplies({ broken: [{ slot: 1 }] }, { done: true, message: 'Đã sửa đồ (100 đồng).' });
  const { session: s, combat, trip } = await session({ supplier });
  const original = { ...settings, repair: true, townOnDeath: false };
  const seen = [];
  s.subscribe(({ outing }) => { if (outing) seen.push(outing); });
  await s.start(original);
  await checks(t, 19);
  assert.deepEqual(supplier.calls, []);
  await checks(t, 1);
  assert.deepEqual(supplier.calls, [['read', { names: [] }], ['start', { op: 'repair', cap: 500_000 }]]);
  assert.deepEqual(trip.calls, [
    ['start', { origin, characterId: 3, sceneId: 20002, sceneName: 'Tương Dương', npcId: 1638, vipFlight: true }],
    ['start', { origin, characterId: 3, ...trainingSpot, vipFlight: true, handOver: true }],
  ]);
  assert.deepEqual(combat.calls.filter(([name]) => name !== 'status'), [['start', original], ['stop', undefined], ['start', { ...original, home }]]);
  assert.ok(seen.some(({ active, message }) => active && message === 'Đang đi sửa đồ…'));
  assert.deepEqual(s.snapshot().outing, { kind: 'repair', active: false, message: 'Đã sửa đồ (100 đồng).' });
  assert.equal(s.snapshot().training.phase, 'on');
  await s.stop();
});

// A trip whose teleport menu lists `floor`, and which reports each walk as arrived.
function floorTrip(floor) {
  const trip = tripFixture({ here: 20002 });
  trip.teleport.command = async (target, _id, name, given) => {
    assert.equal(target.documentId, 'A', 'the return stays pinned to the combat document');
    trip.calls.push([name, given]);
    return name === 'quote'
      ? { active: false, message: '', quote: { sceneId: floor.sceneId, name: floor.sceneName, cost: 500, levelMin: 50, levelMax: 60, open: true, copper: 5000, level: 55 } }
      : { entered: true, message: 'Đã dịch chuyển.' };
  };
  return trip;
}

for (const n of [1, 2]) {
  test(`repair from Cổ Mộ Mật Thất ${n} returns through Truyền Tống and trains again`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const floor = { sceneId: 20216 + n, sceneName: `Cổ Mộ Mật Thất ${n}`, tx: 40, ty: 50 };
    const supplier = supplies({ broken: [{ slot: 1 }] }, { done: true, message: 'Đã sửa đồ (100 đồng).' });
    const { session: s, combat, trip } = await session({ supplier, trip: floorTrip(floor), combat: combatFixture('A', { spot: floor }) });
    await s.start({ ...settings, repair: true });
    await checks(t, 20);
    assert.deepEqual(trip.calls.map(([name, given]) => [name, given?.npcId ?? given?.sceneId]), [
      ['start', 1638], ['here', undefined], ['start', 1656], ['quote', 1656], ['enter', 1656], ['start', floor.sceneId],
    ]);
    assert.equal(trip.calls[4][1].cost, 500);
    assert.equal(combat.calls.filter(([name]) => name === 'start').length, 2);
    assert.equal(s.snapshot().training.phase, 'on');
    assert.deepEqual(s.snapshot().spot, { origin, characterId: 3, ...floor });
    await s.stop();
  });
}

test('a refused teleport home stops the outing, and Stop during the way home sends no teleport', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const floor = { sceneId: 20217, sceneName: 'Cổ Mộ Mật Thất 1', tx: 40, ty: 50 };
  const run = async patch => {
    const supplier = supplies({ broken: [{ slot: 1 }] }, { done: true, message: 'Đã sửa đồ.' });
    const trip = floorTrip(floor);
    patch(trip);
    const made = await session({ supplier, trip, combat: combatFixture('A', { spot: floor }) });
    await made.session.start({ ...settings, repair: true });
    await checks(t, 20);
    return made;
  };
  const refused = await run(trip => {
    const { command } = trip.teleport;
    trip.teleport.command = async (...args) => args[2] === 'enter' ? { entered: false, message: 'Bị từ chối.' } : command(...args);
  });
  assert.equal(refused.session.snapshot().training.message, 'Đã sửa đồ. Chưa về được chỗ luyện. Bị từ chối.');
  assert.equal(refused.session.busy(), false);

  const halted = await run(trip => {
    const { command } = trip.walker;
    trip.walker.command = async (...args) => {
      const result = await command(...args);
      const toGate = args[3]?.npcId === 1656 || args[2] === 'status';
      return toGate ? { active: true, message: 'Đang đi…' } : result;
    };
  });
  assert.equal(halted.session.busy(), true);
  await halted.session.stop();
  await checks(t, 2);
  assert.equal(halted.session.busy(), false);
  assert.equal(halted.trip.calls.at(-1)[0], 'stop');
  assert.ok(!halted.trip.calls.some(([name]) => name === 'quote' || name === 'enter'));
  assert.equal(halted.combat.calls.filter(([name]) => name === 'start').length, 1);
});

test('no repair trip leaves a floor whose teleport back needs approval; training goes on and says why', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const floor = { sceneId: 20219, sceneName: 'Cổ Mộ Mật Thất 3', tx: 40, ty: 50 };
  const supplier = supplies({ broken: [{ slot: 1 }] });
  const { session: s, combat, trip } = await session({ supplier, combat: combatFixture('A', { spot: floor }) });
  const notes = new Set();
  s.subscribe(({ outing }) => { if (outing) notes.add(outing); });
  await s.start({ ...settings, repair: true });
  await checks(t, 60);
  assert.deepEqual(trip.calls, []);
  assert.equal(combat.calls.filter(([name]) => name === 'stop').length, 0);
  assert.equal(s.snapshot().training.phase, 'on');
  assert.deepEqual([...notes], [{ kind: 'repair', active: false,
    message: 'Chưa đi sửa đồ: quay lại Cổ Mộ Mật Thất 3 (40, 50) cần bạn duyệt dịch chuyển. Vẫn luyện tiếp.' }]);
  await s.stop();
});

test('rotation skips a Mật Thất floor it is not on, but moves within its own floor even with repair held', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const here = { origin, characterId: 3, ...trainingSpot };
  const away = { ...here, sceneId: 20217, sceneName: 'Cổ Mộ Mật Thất 1' };
  const field = await session({ combat: combatFixture('A', { live: () => 1 }) });
  await field.session.start({ ...settings, spotRotation: true, spots: [here, away] });
  await checks(t, 80);
  assert.deepEqual(field.trip.calls, []);
  await field.session.stop();

  const floor = { sceneId: 20219, sceneName: 'Cổ Mộ Mật Thất 3', tx: 40, ty: 50 };
  const first = { origin, characterId: 3, ...floor };
  const second = { ...first, tx: 60 };
  const inside = await session({ supplier: supplies({ broken: [{ slot: 1 }] }), combat: combatFixture('A', { spot: floor, live: () => 1 }) });
  await inside.session.start({ ...settings, repair: true, spotRotation: true, spots: [first, second] });
  await checks(t, 80);
  assert.deepEqual(inside.trip.calls[0], ['start', { ...second, vipFlight: true, handOver: true }]);
  assert.equal(inside.session.snapshot().training.phase, 'on');
  await inside.session.stop();
});

test('an unconfirmed buy is never retried, and training goes on at the spot with Mua thuốc off', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const items = [{ name: 'Ninh Hoàn', count: 10 }];
  const supplier = supplies({ counts: { 'Ninh Hoàn': 0 } }, { done: false, uncertain: true, message: 'Chưa xác nhận được kết quả.' });
  const { session: s, trip, combat, troubles } = await session({ supplier });
  await s.start({ ...settings, potions: { enabled: true, items, cap: 120_000 } });
  await checks(t, 80);
  assert.deepEqual(supplier.calls, [['read', { names: ['Ninh Hoàn'] }], ['start', { op: 'buy', items, cap: 120_000 }]]);
  assert.deepEqual(trip.calls.map(([, given]) => given.npcId ?? given.sceneId), [1639, trainingSpot.sceneId]);
  assert.equal(combat.calls.filter(([name]) => name === 'start').length, 2);
  const message = 'Chưa xác nhận được kết quả. Đã tắt Mua thuốc tới lần Bắt đầu sau.';
  assert.deepEqual(troubles, [['goes on', message]]);
  assert.deepEqual(s.snapshot().outing, { kind: 'potions', active: false, message });
  assert.equal(s.snapshot().training.phase, 'on');
  // It stays off after the connection cuts training off, and a new start tries again.
  await s.stop();
  await s.resume();
  await checks(t, 40);
  assert.equal(supplier.calls.length, 2);
  await s.stop();
  await s.start({ ...settings, potions: { enabled: true, items, cap: 120_000 } });
  await checks(t, 20);
  assert.equal(supplier.calls.filter(([name]) => name === 'start').length, 2);
  await s.stop();
});

test('a failed repair turns off only Sửa đồ', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const items = [{ name: 'Ninh Hoàn', count: 10 }];
  const supplier = supplies({ broken: [{ slot: 1 }], counts: { 'Ninh Hoàn': 0 } }, { done: false, message: 'Không đủ đồng.' });
  const { session: s, troubles } = await session({ supplier });
  await s.start({ ...settings, repair: true, potions: { enabled: true, items, cap: 120_000 } });
  await checks(t, 80);
  assert.deepEqual(supplier.calls.filter(([name]) => name === 'start').map(([, { op }]) => op), ['repair', 'buy']);
  assert.deepEqual(troubles, [['goes on', 'Không đủ đồng. Đã tắt Sửa đồ tới lần Bắt đầu sau.'], ['goes on', 'Không đủ đồng. Đã tắt Mua thuốc tới lần Bắt đầu sau.']]);
  assert.equal(s.snapshot().training.phase, 'on');
  await s.stop();
});

for (const [why, reply, here] of [
  ['a prompt after the press', { prompted: true, uncertain: true }, { done: true }],
  ['a prompt open elsewhere', {}, { message: 'Game đang mở một hộp thoại khác.' }],
  ['a lost connection', { uncertain: true }, { message: 'Chưa vào game.' }],
  ['a map loading over an unconfirmed spend', { uncertain: true }, { retry: true, message: 'Hãy chờ bản đồ tải xong.' }],
  ['a dead character', {}, { done: true, dead: true }],
]) {
  test(`a failed errand with ${why} stops training without a walk home`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const supplier = supplies({ broken: [{ slot: 1 }] }, { done: false, message: 'Hỏng.', ...reply });
    const { session: s, trip, combat, troubles } = await session({ supplier, boss: { command: async () => here } });
    await s.start({ ...settings, repair: true });
    await checks(t, 40);
    assert.equal(trip.calls.length, 1, 'no walk settles the spend');
    assert.equal(combat.calls.filter(([name]) => name === 'start').length, 1);
    assert.equal(s.busy(), false);
    assert.equal(troubles.length, 1);
    assert.equal(troubles[0][0], 'stopped');
    assert.match(s.snapshot().training.message, /^Hỏng\. .*Tự Đánh đã dừng\.$/);
  });
}

test('a failed errand with no way home says both, and stops', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const trip = tripFixture();
  trip.walker.command = async (_target, _id, name, given) => {
    trip.calls.push([name, given]);
    return { active: false, arrived: false, message: 'Không có đường.' };
  };
  const { session: s, troubles } = await session({ supplier: supplies({ broken: [{ slot: 1 }] }), trip });
  await s.start({ ...settings, repair: true });
  await checks(t, 20);
  const off = 'Không có đường. Đã tắt Sửa đồ tới lần Bắt đầu sau.';
  assert.deepEqual(troubles, [['goes on', off], ['stopped', `${off} Chưa về được chỗ luyện. Không có đường.`]]);
  assert.equal(s.busy(), false);
});

test('a spot that can\'t be reached is skipped, and training goes back to the last one', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const first = { origin, characterId: 3, ...trainingSpot };
  const blocked = { ...first, sceneId: 20006, sceneName: 'Bãi khác' };
  const third = { ...first, tx: 90 };
  const trip = tripFixture();
  const walk = trip.walker.command;
  trip.walker.command = async (...args) => {
    const result = await walk(...args);
    return args[3]?.sceneId === blocked.sceneId ? { active: false, arrived: false, message: 'Không có đường.' } : result;
  };
  const { session: s, troubles } = await session({ trip, combat: combatFixture('A', { live: () => 1 }) });
  await s.start({ ...settings, spotRotation: true, spots: [first, blocked, third] });
  await checks(t, 62);
  assert.deepEqual(trip.calls.map(([, { sceneId, tx }]) => [sceneId, tx]), [[20006, 120], [20005, 120]]);
  assert.deepEqual(troubles, [['goes on', 'Chưa đến được Bãi khác (120, 40). Không có đường. Bỏ qua chỗ này tới lần Bắt đầu sau.']]);
  assert.deepEqual(s.snapshot().spot, first);
  assert.equal(s.snapshot().training.phase, 'on');
  await checks(t, 130);
  assert.deepEqual(trip.calls.slice(2).map(([, { sceneId, tx }]) => [sceneId, tx]), [[20005, 90], [20005, 120]]);
  assert.equal(troubles.length, 1);
  await s.stop();
});

for (const kind of ['bossHunt', 'socBau']) {
  test(`a failed ${kind} goes back to the training channel and spot, and is turned off`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.parse('2026-12-25T06:05:00Z') });
    let current = 2;
    const changes = [];
    let sceneId = trainingSpot.sceneId;
    // The look around on channel 1 fails; the check with no arguments, whether training can go on, doesn't.
    const boss = { command: async (_target, _id, op, args) => (op === 'inspect'
      ? args && current === 1 ? { message: 'Không đọc được.' } : { done: true, current, sceneId, players: 5, quarry: null }
      : { done: true, readAt: Date.now(), next: '13:00', secs: 0, rows: [{ id: 5, name: 'Boss thử', map: 'Hoa Sơn', sceneId: 20008, x: 1, y: 2, percent: 100 }] }) };
    const channeler = { command: async (_target, _id, _op, args) => {
      if (args.op === 'list') return { done: true, channels: [1, 2], current };
      changes.push(args.channel);
      current = args.channel;
      return { done: true, current };
    } };
    const trip = tripFixture();
    const walk = trip.walker.command;
    trip.walker.command = async (...args) => {
      sceneId = args[3].sceneId;
      return walk(...args);
    };
    const { session: s, troubles } = await session({ trip, boss, channeler });
    await s.start({ ...settings, ...(kind === 'bossHunt' ? { bossHunt: { enabled: true, names: ['Boss thử'] } } : { socBau: true }) });
    await checks(t, 420);
    assert.deepEqual(changes, [1, 2]);
    assert.equal(troubles.length, 1);
    assert.match(troubles[0][1], kind === 'bossHunt' ? /Đã tắt Săn Boss thế giới/ : /Đã tắt Săn Sóc Báu/);
    assert.equal(troubles[0][0], 'goes on');
    assert.equal(trip.calls.at(-1)[1].sceneId, trainingSpot.sceneId);
    assert.equal(s.snapshot().training.phase, 'on');
    await s.stop();
  });
}

test('Stop cancels an active outing walk without opening the shop or restarting combat', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const supplier = supplies({ broken: [{ slot: 1 }] });
  const trip = tripFixture();
  trip.walker.command = async (target, _id, name) => {
    assert.equal(target.documentId, 'A');
    trip.calls.push(name);
    return { active: name !== 'stop' };
  };
  const { session: s, combat } = await session({ supplier, trip });
  await s.start({ ...settings, repair: true });
  await checks(t, 20);
  assert.equal(s.snapshot().training.phase, 'off');
  assert.equal(s.trainingBusy(), true, 'the outing still owns the character');
  await s.stop();
  await settle();
  assert.deepEqual(trip.calls, ['start', 'stop']);
  assert.deepEqual(supplier.calls, [['read', { names: [] }]]);
  assert.equal(combat.calls.filter(([name]) => name === 'start').length, 1);
  assert.equal(s.snapshot().training.message, 'Đã dừng chuyến phụ.');
  assert.equal(s.busy(), false);
});

test('another routine or a dungeon blocks a supply outing', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let other = false;
  const spot = { ...trainingSpot, sceneId: 20175, sceneName: 'Phu Tử Trận' };
  const supplier = supplies({ broken: [{ slot: 1 }], sceneId: 20175 });
  const { session: s, trip } = await session({ supplier, combat: combatFixture('A', { spot }), otherBusy: () => other });
  await s.start({ ...settings, repair: true });
  other = true;
  await checks(t, 20);
  assert.deepEqual(supplier.calls, []);
  other = false;
  await checks(t, 20);
  assert.deepEqual(supplier.calls, [['read', { names: [] }]]);
  assert.deepEqual(trip.calls, []);
  assert.equal(s.snapshot().training.phase, 'on');
  await s.stop();
});

test('boss refresh is idle-only and caches the last list for the next session', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const storage = memoryStorage();
  let other = true;
  let reads = 0;
  const boss = {
    async prepare() { return { target: { origin, characterId: 3, documentId: 'A' } }; },
    async command(_, _id, op) {
      assert.equal(op, 'start');
      reads++;
      return { done: true, rows: [{ name: 'Boss thử', level: 40, map: 'Hoa Sơn' }], message: 'Đã đọc danh sách boss.' };
    },
  };
  const { session: s } = await session({ boss, storage, otherBusy: () => other });
  await s.refreshBosses();
  assert.equal(reads, 0);
  other = false;
  await s.start(settings);
  await s.refreshBosses();
  assert.equal(reads, 0);
  await s.stop();
  await s.refreshBosses();
  await settle();
  assert.equal(reads, 1);
  assert.equal(s.busy(), false);
  assert.equal(s.snapshot().bossMessage, 'Đã đọc danh sách boss.');
  const { session: reloaded } = await session({ storage });
  await settle();
  assert.deepEqual(reloaded.snapshot().bosses, [{ name: 'Boss thử', level: 40, map: 'Hoa Sơn' }]);
});

test('a two-channel boss outing skips a crowd, kills and loots, and resumes at home', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const row = { id: 5, name: 'Boss thử', map: 'Hoa Sơn', level: 40, sceneId: 20008, x: 10, y: 20, percent: 100 };
  const quarry = { id: 99, cfgId: 55, name: row.name };
  const trip = tripFixture();
  const visits = [];
  let current = 2;
  let sceneId = trainingSpot.sceneId;
  let fought = false;
  const walk = trip.walker.command;
  trip.walker.command = async (...args) => {
    sceneId = args[3].sceneId;
    visits.push(['walk', current, sceneId]);
    return walk(...args);
  };
  const boss = {
    async command(target, _, op, args) {
      assert.equal(target.documentId, 'A');
      if (op === 'inspect') return { done: true, current, sceneId, characterName: 'Ta',
        ...(args && { players: current === 2 ? 5 : 0, quarry: fought ? null : quarry }) };
      assert.equal(op, 'start');
      return { done: true, readAt: Date.now(), next: '13:00', secs: fought ? 600 : 0,
        rows: [{ ...row, ...(fought && { percent: 0, killer: 'Ta', killerId: 3 }) }] };
    },
  };
  const channeler = {
    async command(_, _id, op, args) {
      assert.equal(op, 'start');
      if (args.op === 'list') return { done: true, channels: [1, 2], current };
      current = args.channel;
      visits.push(['channel', current]);
      return { done: true, current };
    },
  };
  const combat = combatFixture('A');
  const command = combat.command;
  let fightId;
  let lootChecks = 0;
  combat.command = async (target, id, op, args) => {
    if (op === 'start' && args.quarry) {
      fightId = id;
      visits.push(['fight', current]);
      assert.deepEqual(args.quarry, quarry);
      assert.deepEqual(args.loot, { categories: ['money'] });
      assert.equal(args.revive, false);
      return { active: true };
    }
    if (id !== fightId) return command(target, id, op, args);
    if (op === 'stop') {
      visits.push(['stopped fight', current]);
      return { active: false };
    }
    fought = true;
    lootChecks++;
    return { active: true, quarryDead: true, looting: lootChecks <= 2, lootIdleMs: (lootChecks - 1) * 500 };
  };
  const { session: s, storage } = await session({ combat, trip, boss, channeler });
  const seen = [];
  s.subscribe(({ outing }) => { if (outing) seen.push(outing.message); });
  const original = { ...settings, revive: false, bossHunt: { enabled: true, names: [row.name] }, bossLoot: { categories: ['money'] } };
  await s.start(original);
  await settle();
  assert.ok(seen.includes('Boss thế giới: Boss thử ở Hoa Sơn (kênh 2). Bỏ qua: có ít nhất 5 người chơi ở gần.'));
  await checks(t, 3);
  assert.equal(s.snapshot().outing.active, true, 'keep looting before the quiet period');
  await checks(t, 1);
  assert.deepEqual(visits, [['walk', 2, row.sceneId], ['channel', 1], ['walk', 1, row.sceneId], ['fight', 1],
    ['stopped fight', 1], ['channel', 2], ['walk', 2, trainingSpot.sceneId]]);
  assert.ok(trip.calls.every(([, args]) => args.vipFlight === true));
  assert.deepEqual(combat.calls.filter(([op]) => op === 'start').map(([, args]) => args), [original, { ...original, home }]);
  assert.equal(s.snapshot().training.phase, 'on');
  assert.match(s.snapshot().outing.message, /hạ 1 boss/);
  assert.deepEqual(storage.data.trainingBossCatalog, [{ name: row.name, level: row.level, map: row.map }]);
  await checks(t, 20);
  assert.equal(visits.length, 7, 'does not repeat the same round');
  await s.stop();
});

test('a three-channel Sóc Báu outing skips an empty and a refused channel, kills one, and resumes at home once', async t => {
  // 13:00 in Vietnam on 2026-12-21.
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 11, 21, 6, 0, 0) });
  const quarry = { id: 77, cfgId: 66, name: 'Sóc Báu' };
  const trip = tripFixture();
  const visits = [];
  let current = 2;
  let sceneId = trainingSpot.sceneId;
  let fought = false;
  const walk = trip.walker.command;
  trip.walker.command = async (...args) => {
    sceneId = args[3].sceneId;
    visits.push(['walk', current, sceneId]);
    return walk(...args);
  };
  const boss = {
    async command(target, _, op, args) {
      assert.equal(target.documentId, 'A');
      assert.equal(op, 'inspect');
      if (args) assert.deepEqual(args, { sceneId: 20002, name: 'Sóc Báu', radius: 99 });
      return { done: true, current, sceneId, ...(args && { players: 0, quarry: current === 1 && sceneId === 20002 && !fought ? quarry : null }) };
    },
  };
  const channeler = {
    async command(_, _id, op, args) {
      assert.equal(op, 'start');
      if (args.op === 'list') return { done: true, channels: [1, 2, 3], current };
      if (args.channel === 3) {
        visits.push(['refused', 3]);
        return { done: false, refused: true, message: 'Không đổi được sang kênh 3.' };
      }
      current = args.channel;
      visits.push(['channel', current]);
      return { done: true, current };
    },
  };
  const combat = combatFixture('A');
  const command = combat.command;
  let fightId;
  let lootChecks = 0;
  combat.command = async (target, id, op, args) => {
    if (op === 'start' && args.quarry) {
      fightId = id;
      visits.push(['fight', current]);
      assert.deepEqual(args, { targetMode: 'monsters', wholeMap: false, range: 99, quarry, revive: false, townOnDeath: true,
        loot: { categories: ['money'] } });
      return { active: true };
    }
    if (id !== fightId) return command(target, id, op, args);
    if (op === 'stop') {
      visits.push(['stopped fight', current]);
      return { active: false };
    }
    fought = true;
    lootChecks++;
    return { active: true, quarryDead: true, quarryPresent: true, looting: false, lootIdleMs: lootChecks * 500 };
  };
  const { session: s, storage } = await session({ combat, trip, boss, channeler });
  const seen = [];
  s.subscribe(({ outing }) => { if (outing) seen.push(outing.message); });
  const original = { ...settings, revive: false, socBau: true, bossLoot: { categories: ['money'] } };
  await s.start(original);
  await checks(t, 60);
  assert.deepEqual(visits, [['walk', 2, 20002], ['channel', 1], ['fight', 1], ['stopped fight', 1], ['refused', 3],
    ['channel', 2], ['walk', 2, trainingSpot.sceneId]]);
  assert.deepEqual(trip.calls[0][1], { origin, characterId: 3, sceneId: 20002, sceneName: 'Tương Dương', npcId: 1638, vipFlight: true });
  assert.ok(trip.calls.every(([, args]) => args.vipFlight === true));
  for (const message of ['Sóc Báu: kênh 1/3. Không thấy Sóc Báu.', 'Sóc Báu: kênh 2/3. Đang đánh Sóc Báu…',
    'Sóc Báu: kênh 3/3. Không đổi được sang kênh 3.']) assert.ok(seen.includes(message), message);
  assert.deepEqual(combat.calls.filter(([op]) => op === 'start').map(([, args]) => args), [original, { ...original, home }]);
  assert.equal(s.snapshot().training.phase, 'on');
  assert.deepEqual(s.snapshot().outing, { kind: 'socBau', active: false, message: 'Đã săn Sóc Báu: hạ 1 con, qua 2/3 kênh.' });
  assert.deepEqual(storage.data.trainingSocDone, ['2026-12-21#13']);
  await checks(t, 40);
  assert.equal(visits.length, 7, 'does not repeat the same slot');

  // A restart within the same slot reads the done key back.
  await s.stop();
  const again = await session({ combat: combatFixture('B'), trip: tripFixture(), boss, channeler, storage });
  await settle();
  await again.session.start(original);
  await checks(t, 40);
  assert.equal(again.trip.calls.length, 0);
  assert.equal(again.session.snapshot().outing, null);
  await again.session.stop();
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
