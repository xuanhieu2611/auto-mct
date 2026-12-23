import test from 'node:test';
import assert from 'node:assert/strict';
import { createMissionSession } from '../../extension/runner/mission-session.mjs';
import { missionById } from '../../extension/routines/mission.mjs';

const origin = 'https://h5.mongchiton.vn';
const elder = { id: 1724, name: 'Trưởng Lão', sceneId: 20002, sceneName: 'Tương Dương', x: 92, y: 68 };
const assassin = { kind: 1, id: 1830, need: 20, name: 'Thích Khách Tầm Thù', sceneId: 20015, sceneName: 'Hoa Sơn', x: 100, y: 41 };

// A stand-in game for the three pages: the mission page reads and changes the store, the travel page moves the
// character, and Tự Đánh kills `perStatus` of the objective monster per status check, or one every `killEveryMs`.
function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(keys) { return Object.fromEntries([keys].flat().filter(key => key in data).map(key => [key, data[key]])); },
    async set(values) { Object.assign(data, values); },
  };
}

function fixture({ max = 2, round = 0, perStatus = 5, killEveryMs = 0, talk = null, objective = assassin, storage = memoryStorage() } = {}) {
  const target = { origin, characterId: 42, tabId: 1, documentId: 'doc' };
  const game = { sceneId: 20002, tx: 88, ty: 72, panel: 0, items: 65, state: 0, counts: [], round, max, bonus: 0 };
  const calls = [];
  const facts = () => ({
    sceneId: game.sceneId, sceneName: '', tx: game.tx, ty: game.ty, level: 90, dead: false, panel: game.panel, items: game.items,
    stable: { count: 2, max: 5 },
    mission: {
      taskId: 3002, type: 3, name: 'Nhiệm Vụ Ngày', minLevel: 20, maxLevel: 150, state: game.state, counts: [...game.counts],
      objectives: game.state === 0 ? [] : [objective], acceptNpc: elder, endNpc: elder,
      round: game.round, max: game.max, bonus: game.bonus, active: game.state !== 0, canAbandon: true,
      pickItem: objective.kind === 3 && game.state !== 0 ? objective.id : 0, pickMount: objective.kind === 8 && game.state !== 0 ? 7 : 0,
    },
  });
  let pending = null;
  const missioner = {
    prepare: async () => ({ target }),
    async command(_target, _id, command, settings) {
      if (command === 'read') return { active: false, message: '', facts: facts() };
      if (command === 'close') {
        calls.push(['close', settings]);
        return { active: false, message: '', closed: [] };
      }
      if (command === 'start') {
        calls.push([settings.op, settings]);
        pending = settings;
        return { active: true, message: 'Đang nói chuyện…' };
      }
      if (command === 'stop') {
        calls.push(['page-stop']);
        return { active: false, message: 'Đã dừng.' };
      }
      const op = pending.op;
      if (talk) return talk(op, game);
      if (op === 'catch') {
        Object.assign(game, { state: 2, counts: [pending.need] });
        return { active: false, done: true, caught: [55], message: 'catch ok' };
      }
      if (op === 'accept') Object.assign(game, { state: 1, counts: [0], bonus: 1, panel: 3002 });
      if (op === 'reward') Object.assign(game, { panel: 0, bonus: pending.raise ? 10 : game.bonus, items: game.items - (pending.raise ? 5 : 0) });
      if (op === 'buy') Object.assign(game, { state: 2, counts: [pending.count] });
      if (op === 'handin') Object.assign(game, { state: 0, counts: [], round: game.round + 1, bonus: 0 });
      if (op === 'abandon') Object.assign(game, { state: 0, counts: [], round: game.round + 1, bonus: 0 });
      return { active: false, done: true, message: `${op} ok` };
    },
  };
  let destination = null;
  const walker = {
    async command(_target, _id, command, settings) {
      if (command === 'start') {
        calls.push(['walk', settings]);
        destination = settings;
        return { active: true, message: 'Đang đi…' };
      }
      const to = destination.npcId ? elder : { sceneId: destination.sceneId, x: destination.tx, y: destination.ty };
      Object.assign(game, { sceneId: to.sceneId, tx: to.x, ty: to.y });
      return { active: false, arrived: true, message: 'Đã tới.' };
    },
  };
  let killedAt = 0;
  const fighter = {
    async command(_target, _id, command, settings) {
      if (command === 'start') {
        calls.push(['fight', settings]);
        killedAt = Date.now();
        return { active: true, message: 'Đang tìm Thích Khách Tầm Thù…' };
      }
      if (command === 'stop') {
        calls.push(['fight-stop']);
        return { active: false, message: 'Đã dừng.' };
      }
      let kills = perStatus;
      if (killEveryMs) {
        kills = Math.floor((Date.now() - killedAt) / killEveryMs);
        killedAt += kills * killEveryMs;
      }
      game.counts = [Math.min(assassin.need, game.counts[0] + kills)];
      if (game.counts[0] >= assassin.need) game.state = 2;
      return { active: true, message: 'Đang đánh…' };
    },
  };
  return { session: createMissionSession({ fighter, walker, missioner, storage }), calls, game };
}

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };
async function until(t, done, limit = 2000) {
  for (let i = 0; i < limit && !done(); i++) {
    t.mock.timers.tick(500);
    await settle();
  }
}

test('a daily goes round after round: accept, raise to 10, hunt only the objective, hand in, until done', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { session, calls, game } = fixture();
  void session.start(missionById('daily'), null, 'top');
  await until(t, () => session.snapshot().phase === 'off');
  assert.equal(session.snapshot().message, 'Đã trả 2 lần. Đã xong 2/2 Nhiệm Vụ Ngày hôm nay.');
  assert.equal(session.snapshot().outcome, 'done', 'Hàng ngày moves on');
  assert.equal(game.round, 2);
  assert.deepEqual(calls.map(([kind]) => kind), ['walk', 'accept', 'reward', 'walk', 'fight', 'fight-stop', 'walk', 'handin', 'walk', 'accept', 'reward', 'walk', 'fight', 'fight-stop', 'walk', 'handin']);
  const [, reward] = calls.find(([kind]) => kind === 'reward');
  assert.equal(reward.raise, true);
  const [, fight] = calls.find(([kind]) => kind === 'fight');
  assert.deepEqual(fight.quarry, { cfgId: 1830, name: 'Thích Khách Tầm Thù' });
  const [, walk] = calls.find(([kind]) => kind === 'walk');
  assert.equal(walk.vipFlight, true);
  assert.equal(walk.npcId, 1724);
});

test('Chỉ làm lần 10, 20 abandons every other daily round right after accepting it, and plays the 10th for the prize', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { session, calls, game } = fixture({ max: 11, round: 7 });
  void session.start(missionById('daily'), null, 'prize', true);
  assert.equal(session.snapshot().skip, true);
  await until(t, () => session.snapshot().phase === 'off');
  assert.equal(session.snapshot().message, 'Đã trả 1 lần, hủy 3 lần. Đã xong 11/11 Nhiệm Vụ Ngày hôm nay.');
  assert.equal(game.round, 11);
  assert.deepEqual(calls.map(([kind]) => kind), [
    'walk', 'accept', 'reward', 'abandon',
    'walk', 'accept', 'reward', 'abandon',
    'walk', 'accept', 'reward', 'walk', 'fight', 'fight-stop', 'walk', 'handin',
    'walk', 'accept', 'reward', 'abandon',
  ]);
  const rewards = calls.filter(([kind]) => kind === 'reward').map(([, settings]) => [settings.raise, settings.prize?.id ?? null]);
  assert.deepEqual(rewards, [[false, null], [false, null], [true, 1215], [false, null]]);
});

test('an abandon that doesn’t go through ends the run, and the weekly never skips', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const talk = (op, game) => {
    if (op === 'accept') Object.assign(game, { state: 1, counts: [0], bonus: 1, panel: 3002 });
    if (op === 'reward') Object.assign(game, { panel: 0 });
    if (op === 'abandon') return { active: false, uncertain: true, message: 'Game đã hủy Nhiệm Vụ Ngày lần 1/20 nhưng không tính lần này. Đã dừng để không hủy thêm.' };
    return { active: false, done: true, message: `${op} ok` };
  };
  const { session, calls } = fixture({ max: 20, talk });
  void session.start(missionById('daily'), null, 'off', true);
  await until(t, () => session.snapshot().phase === 'off');
  assert.match(session.snapshot().message, /không tính lần này/);
  assert.equal(session.snapshot().outcome, 'stopped');
  assert.equal(calls.filter(([kind]) => kind === 'abandon').length, 1);
  const weekly = fixture({ max: 1 }).session;
  void weekly.start(missionById('weekly'), null, 'off', true);
  assert.equal(weekly.snapshot().skip, false);
});

test('the weekly never raises its reward level, even if asked', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { session, calls } = fixture({ max: 1 });
  // The fixture's store is the daily's, so the weekly stops on the first read; the session already dropped raise.
  void session.start(missionById('weekly'), null, 'top');
  assert.equal(session.snapshot().raise, 'off');
  await until(t, () => session.snapshot().phase === 'off');
  assert.match(session.snapshot().message, /Không đọc được Nhiệm Vụ Tuần/);
  assert.deepEqual(calls, []);
});

test('raising for the prize happens on the 10th round only', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { session, calls } = fixture({ max: 11, round: 9 });
  void session.start(missionById('daily'), null, 'prize');
  assert.equal(session.snapshot().raise, 'prize');
  await until(t, () => session.snapshot().phase === 'off');
  assert.equal(session.snapshot().message, 'Đã trả 2 lần. Đã xong 11/11 Nhiệm Vụ Ngày hôm nay.');
  const rewards = calls.filter(([kind]) => kind === 'reward').map(([, settings]) => [settings.raise, settings.prize?.id ?? null]);
  assert.deepEqual(rewards, [[true, 1215], [false, null]]);
});

test('a Thu thập round walks to the objective’s tile, buys the item there, and hands it in through Nộp', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const ring = { kind: 3, id: 110201, need: 1, name: 'Yết Chi Khấu', sceneId: 20002, sceneName: 'Tương Dương', x: 146, y: 107 };
  const { session, calls } = fixture({ max: 1, objective: ring });
  void session.start(missionById('daily'), null, 'off');
  await until(t, () => session.snapshot().phase === 'off');
  assert.equal(session.snapshot().message, 'Đã trả 1 lần. Đã xong 1/1 Nhiệm Vụ Ngày hôm nay.');
  assert.deepEqual(calls.map(([kind]) => kind), ['walk', 'accept', 'reward', 'walk', 'buy', 'walk', 'handin']);
  const [, walk] = calls[3];
  assert.deepEqual([walk.sceneId, walk.tx, walk.ty], [20002, 146, 107]);
  const [, buy] = calls[4];
  assert.deepEqual([buy.itemId, buy.count, buy.limit], [110201, 1, 20_000]);
  assert.equal(calls[6][1].submit, 110201);
});

test('a pick the game doesn’t confirm stops the run and is not tried again', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { session, calls } = fixture({ talk: () => ({ active: false, uncertain: true, message: 'Đã chọn Nhiệm Vụ Ngày nhưng chưa xác nhận được.' }) });
  void session.start(missionById('daily'), null, 'off');
  await until(t, () => session.snapshot().phase === 'off');
  assert.match(session.snapshot().message, /chưa xác nhận được/);
  assert.equal(session.snapshot().outcome, 'stopped', 'Hàng ngày stops');
  assert.equal(calls.filter(([kind]) => kind === 'accept').length, 1);
});

test('a hunt with no kills for 3 minutes stops Tự Đánh and the run', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { session, calls } = fixture({ perStatus: 0 });
  void session.start(missionById('daily'), null, 'off');
  await until(t, () => session.snapshot().phase === 'off');
  assert.match(session.snapshot().message, /Không hạ thêm được Thích Khách Tầm Thù trong 3 phút/);
  assert.equal(calls.filter(([kind]) => kind === 'fight').length, 1);
  assert.equal(calls.at(-1)[0], 'fight-stop');
});

test('a round past 15 minutes ends the run, though kills kept coming, and closes panels without confirming', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  // One kill a minute: 20 would take 20 minutes, and no 3-minute stall ever comes.
  const { session, calls, game } = fixture({ killEveryMs: 60_000 });
  void session.start(missionById('daily'), null, 'off');
  await until(t, () => session.snapshot().phase === 'off', 2400);
  assert.equal(session.snapshot().message, 'Lần 1/2 Nhiệm Vụ Ngày đã quá 15 phút chưa xong. Đã dừng, nhiệm vụ vẫn giữ nguyên.');
  assert.equal(session.snapshot().outcome, 'skipped', 'Hàng ngày moves on');
  assert.ok(game.counts[0] >= 14 && game.counts[0] < 20, `counted ${game.counts[0]}`);
  assert.equal(game.state, 1);
  assert.deepEqual(calls.map(([kind]) => kind), ['walk', 'accept', 'reward', 'walk', 'fight', 'fight-stop', 'close']);
  assert.deepEqual(calls.at(-1)[1], { taskId: 3002 });
  assert.equal(session.busy(), false);
});

test('each round gets its own 15 minutes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  // One kill every 40 s: each round takes over 13 minutes, the two together over 26.
  const { session, calls } = fixture({ killEveryMs: 40_000 });
  void session.start(missionById('daily'), null, 'off');
  await until(t, () => session.snapshot().phase === 'off', 4000);
  assert.equal(session.snapshot().message, 'Đã trả 2 lần. Đã xong 2/2 Nhiệm Vụ Ngày hôm nay.');
  assert.equal(calls.filter(([kind]) => kind === 'close').length, 0);
});

test('a mission page step runs to its end, then a round over its budget ends the run', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { session, calls } = fixture({ talk: (op, game) => {
    if (op === 'reward' && Date.now() < 16 * 60_000) return { active: true, message: 'Đang xem bảng nhiệm vụ…' };
    if (op === 'accept') Object.assign(game, { state: 1, counts: [0], bonus: 1, panel: 3002 });
    if (op === 'reward') game.panel = 0;
    return { active: false, done: true, message: `${op} ok` };
  } });
  void session.start(missionById('daily'), null, 'off');
  await until(t, () => session.snapshot().phase === 'off', 2400);
  assert.match(session.snapshot().message, /^Lần 1\/2 Nhiệm Vụ Ngày đã quá 15 phút/);
  assert.deepEqual(calls.map(([kind]) => kind), ['walk', 'accept', 'reward', 'close']);
});

test('Stop during a hunt halts Tự Đánh and ends the run', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { session, calls } = fixture({ perStatus: 1 });
  void session.start(missionById('daily'), null, 'off');
  await until(t, () => session.snapshot().phase === 'hunt');
  session.stop();
  await until(t, () => session.snapshot().phase === 'off');
  assert.match(session.snapshot().message, /Đã dừng/);
  assert.equal(session.snapshot().outcome, 'stopped');
  assert.equal(calls.at(-1)[0], 'fight-stop');
  assert.equal(session.busy(), false);
});

test('a run needs the Tự Đánh loot setting to be readable', () => {
  const { session, calls } = fixture();
  session.start(missionById('daily'), undefined, 'top');
  assert.equal(session.busy(), false);
  assert.match(session.snapshot().message, /Nhặt đồ/);
  assert.deepEqual(calls, []);
});

// A Bắt round: one Ngựa Hoang caught around its tile, then handed in as template 7.
const mare = { kind: 8, id: 0, need: 1, name: 'Ngựa Hoang', sceneId: 20015, sceneName: 'Hoa Sơn', x: 60, y: 80 };

test('a Bắt round walks to the objective’s tile, catches there, and hands in the mount it caught', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { session, calls } = fixture({ max: 1, objective: mare });
  void session.start(missionById('daily'), null, 'off');
  await until(t, () => session.snapshot().phase === 'off');
  assert.equal(session.snapshot().message, 'Đã trả 1 lần. Đã xong 1/1 Nhiệm Vụ Ngày hôm nay.');
  assert.deepEqual(calls.map(([kind]) => kind), ['walk', 'accept', 'reward', 'walk', 'catch', 'walk', 'handin']);
  assert.deepEqual([calls[3][1].sceneId, calls[3][1].tx, calls[3][1].ty], [20015, 60, 80]);
  assert.deepEqual([calls[4][1].name, calls[4][1].need, calls[4][1].sceneId], ['Ngựa Hoang', 1, 20015]);
  assert.deepEqual([calls[6][1].mount, calls[6][1].caught], [7, [55]]);
});

test('a Bắt step still catching when the round runs out of time is halted, and panels close without confirming', async t => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const { session, calls } = fixture({ objective: mare, talk: (op, game) => {
    if (op === 'catch') return { active: true, message: 'Đang bắt Ngựa Hoang (0/1)…' };
    if (op === 'accept') Object.assign(game, { state: 1, counts: [0], bonus: 1, panel: 3002 });
    if (op === 'reward') game.panel = 0;
    return { active: false, done: true, message: `${op} ok` };
  } });
  void session.start(missionById('daily'), null, 'off');
  await until(t, () => session.snapshot().phase === 'off', 2400);
  assert.match(session.snapshot().message, /^Lần 1\/2 Nhiệm Vụ Ngày đã quá 15 phút/);
  assert.deepEqual(calls.map(([kind]) => kind), ['walk', 'accept', 'reward', 'walk', 'catch', 'page-stop', 'close']);
});

test('the Nhiệm vụ choices start off, are saved per account, normalized, and read back', async () => {
  const storage = memoryStorage();
  const { session } = fixture({ storage });
  await settle();
  assert.deepEqual(session.snapshot().settings, { raise: 'off', skip: false });
  assert.deepEqual(storage.data, {}, 'defaults are not written');
  await session.saveSettings({ raise: 'top', skip: true, other: 1 });
  assert.deepEqual(storage.data.missionSettings, { raise: 'top', skip: true });
  await session.saveSettings({ raise: 'all', skip: 'yes' });
  assert.deepEqual(storage.data.missionSettings, { raise: 'off', skip: false });
  storage.data.missionSettings = { raise: 'prize', skip: true };
  const again = fixture({ storage }).session;
  await settle();
  assert.deepEqual(again.snapshot().settings, { raise: 'prize', skip: true });
});

test('an account with only Hàng ngày’s earlier choices starts with them, saved once as its own', async () => {
  const storage = memoryStorage({ dailySettings: { on: { daily: true }, raise: 'prize' } });
  const { session } = fixture({ storage });
  await settle();
  assert.equal(session.snapshot().settings.raise, 'prize');
  assert.deepEqual(storage.data.missionSettings, { raise: 'prize', skip: false });
  assert.deepEqual(storage.data.dailySettings, { on: { daily: true }, raise: 'prize' }, 'the old choices stay as they were');

  // Once saved, the account's own choices win over the old ones.
  storage.data.missionSettings = { raise: 'top', skip: true };
  const again = fixture({ storage }).session;
  await settle();
  assert.deepEqual(again.snapshot().settings, { raise: 'top', skip: true });
});

test('choices saved before the stored ones are read win', async () => {
  const storage = memoryStorage({ missionSettings: { raise: 'prize', skip: true } });
  const { session } = fixture({ storage });
  void session.saveSettings({ raise: 'top', skip: false });
  await settle();
  assert.deepEqual(session.snapshot().settings, { raise: 'top', skip: false });
});
