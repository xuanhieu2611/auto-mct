import test from 'node:test';
import assert from 'node:assert/strict';
import { createDailySession, dailySteps } from '../../extension/runner/daily-session.mjs';
import { normalizeDungeonQueue } from '../../extension/routines/dungeon-queue.mjs';

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(key) { return key in data ? { [key]: data[key] } : {}; },
    async set(values) { Object.assign(data, values); },
  };
}

// Stand-ins for the sessions Hàng ngày runs, each writing what it was asked to `log`. A planned end is the snapshot a
// run leaves; 'hold' keeps the run going until its Stop.
function fakes({
  missions = {}, dungeons = [], list = ['lien-tram', 'thien-quan', 'lien-tram'], gifts = { outcome: 'done', message: 'Đã nhận 2 quà: Tích lũy hôm nay, Rương Năng động 40.' },
  trained = { trained: true, message: 'Đang Tự Đánh ở Tuyệt Tình Cốc (120, 40).' },
  escorts = { outcome: 'done', message: 'Đã giao 2 chuyến vận tiêu cá nhân. Đã hết lượt vận tiêu cá nhân hôm nay.' },
  assassins = { outcome: 'done', message: 'Đã xong 2 lượt Thích Khách. Đã hết lượt Thích Khách miễn phí hôm nay.' },
} = {}) {
  const log = [];
  const hold = () => {
    let release;
    const held = new Promise(resolve => { release = resolve; });
    return { held, release: () => release() };
  };
  let missionHold = null;
  let missionSnap = { phase: 'off', message: '', outcome: null };
  const mission = {
    snapshot: () => missionSnap,
    busy: () => missionSnap.phase !== 'off',
    async start(chosen, loot, raise, skip) {
      log.push(['mission', chosen.id, loot, raise, skip]);
      missionSnap = { phase: 'starting', message: '', outcome: null };
      const planned = missions[chosen.id] ?? { outcome: 'done', message: `Đã xong ${chosen.name}.` };
      if (planned === 'hold') {
        missionHold = hold();
        await missionHold.held;
        missionSnap = { phase: 'off', message: 'Đã dừng.', outcome: 'stopped' };
        return;
      }
      await Promise.resolve();
      missionSnap = { phase: 'off', ...planned };
    },
    stop() {
      log.push(['mission-stop']);
      missionHold?.release();
    },
  };
  // The saved queue: the last Liên Trảm with Hết lượt.
  let dungeonSnap = { phase: 'off', message: '', results: [], list: normalizeDungeonQueue(list.map((id, i) => ({ id, untilUsedUp: i === 2 }))) };
  const dungeon = {
    snapshot: () => dungeonSnap,
    busy: () => dungeonSnap.phase !== 'off',
    async startQueue(loot, bossSpacing, revive) {
      const entries = dungeonSnap.list;
      log.push(['dungeons', entries.map(({ id, oneShot, untilUsedUp }) => [id, oneShot, untilUsedUp]), loot, bossSpacing, revive]);
      dungeonSnap = { ...dungeonSnap, phase: 'starting', results: [] };
      await Promise.resolve();
      const results = dungeons.length ? dungeons : entries.map(({ id }) => ({ id, outcome: 'done', message: `${id} xong.` }));
      dungeonSnap = { ...dungeonSnap, phase: 'off', results, message: results.at(-1).message };
    },
    stop: () => log.push(['dungeon-stop']),
  };
  let giftSnap = { phase: 'off', message: '', outcome: null };
  const gift = {
    snapshot: () => giftSnap,
    busy: () => giftSnap.phase !== 'off',
    async start() {
      log.push(['gifts']);
      giftSnap = { phase: 'on', message: '', outcome: null };
      await Promise.resolve();
      giftSnap = { phase: 'off', ...gifts };
    },
    stop: () => log.push(['gift-stop']),
  };
  let escortSnap = { phase: 'off', message: '', outcome: null };
  const escort = {
    snapshot: () => escortSnap,
    busy: () => escortSnap.phase !== 'off',
    async start() {
      log.push(['escort']);
      escortSnap = { phase: 'starting', message: '', outcome: null };
      await Promise.resolve();
      escortSnap = { phase: 'off', ...escorts };
    },
    stop: () => log.push(['escort-stop']),
  };
  let assassinSnap = { phase: 'off', message: '', outcome: null };
  const assassin = {
    snapshot: () => assassinSnap,
    busy: () => assassinSnap.phase !== 'off',
    async start() {
      log.push(['assassin']);
      assassinSnap = { phase: 'starting', message: '', outcome: null };
      await Promise.resolve();
      assassinSnap = { phase: 'off', ...assassins };
    },
    stop: () => log.push(['assassin-stop']),
  };
  let tripping = false;
  const training = {
    tripBusy: () => tripping,
    async trainAtSpot() {
      log.push(['train']);
      tripping = true;
      await Promise.resolve();
      tripping = false;
      return trained;
    },
    stopTrip: () => log.push(['trip-stop']),
    stop: () => log.push(['training-stop']),
  };
  return { log, mission, dungeon, escort, assassin, gift, training };
}

// `raise` and `skip` are the Nhiệm vụ session's saved choices.
async function chain({ on = { daily: true, weekly: true, dungeons: true, train: true }, raise = 'prize', skip = true, otherBusy, storage, ...options } = {}) {
  const sessions = fakes(options);
  const store = storage ?? memoryStorage({ dailySettings: { on } });
  const daily = createDailySession({ steps: dailySteps(sessions), storage: store, missionSettings: () => ({ raise, skip }), otherBusy });
  await settle();
  return { ...sessions, daily, storage: store };
}

const loot = { categories: ['money'], minLevel: 0, minQuality: 0, ownSect: false };

test('the chain runs the missions, then the phó bản list, then claims gifts, then walks back and trains, each with its own choices', async () => {
  const { daily, log } = await chain({ on: { daily: true, weekly: true, dungeons: true, gifts: true, train: true } });
  assert.deepEqual(daily.snapshot().steps.map(({ id }) => id), ['daily', 'weekly', 'dungeons', 'escort', 'assassin', 'gifts', 'train']);
  await daily.start(loot, true, false);
  assert.deepEqual(log, [
    ['mission', 'daily', loot, 'prize', true],
    ['mission', 'weekly', loot, 'off', false],
    ['dungeons', [['lien-tram', true, false], ['thien-quan', false, false], ['lien-tram', true, true]], loot, true, false],
    ['gifts'],
    ['train'],
  ]);
  const snap = daily.snapshot();
  assert.equal(snap.phase, 'off');
  assert.equal(daily.busy(), false);
  assert.deepEqual(snap.results.map(({ id, outcome }) => [id, outcome]), [['daily', 'done'], ['weekly', 'done'], ['dungeons', 'done'], ['gifts', 'done'], ['train', 'done']]);
  assert.equal(snap.message, 'Đã chạy hết Hàng ngày: 5 xong, 0 bỏ qua. Đang Tự Đánh ở Tuyệt Tình Cốc (120, 40).');
});

test('the missions run with the Nhiệm vụ session’s saved choices as they are when the chain starts', async () => {
  const sessions = fakes();
  const saved = { raise: 'off', skip: false };
  const daily = createDailySession({
    steps: dailySteps(sessions), storage: memoryStorage({ dailySettings: { on: { daily: true, weekly: true } } }), missionSettings: () => saved,
  });
  await settle();
  await daily.start(null);
  Object.assign(saved, { raise: 'top', skip: true });
  await daily.start(null);
  assert.deepEqual(sessions.log, [
    ['mission', 'daily', null, 'off', false], ['mission', 'weekly', null, 'off', false],
    ['mission', 'daily', null, 'top', true], ['mission', 'weekly', null, 'off', false],
  ]);
});

test('without switches from the caller, the phó bản step leaves them to the Phó bản session’s saved ones', async () => {
  const { daily, log } = await chain({ on: { dungeons: true } });
  await daily.start(null);
  assert.deepEqual(log[0].slice(3), [undefined, undefined]);
});

test('steps turned off are passed over without starting', async () => {
  const { daily, log } = await chain({ on: { daily: true, train: true } });
  await daily.start(null);
  assert.deepEqual(log.map(([name, id]) => (name === 'mission' ? id : name)), ['daily', 'train']);
  assert.deepEqual(daily.snapshot().queue, ['daily', 'train']);
});

test('a mission round over 15 minutes, a mission the character cannot take, and an empty phó bản queue all move on', async () => {
  const { daily, log } = await chain({
    list: [],
    missions: {
      daily: { outcome: 'skipped', message: 'Lần 3/20 Nhiệm Vụ Ngày đã quá 15 phút chưa xong. Đã dừng, nhiệm vụ vẫn giữ nguyên.' },
      weekly: { outcome: 'skipped', message: 'Nhiệm Vụ Tuần cần cấp 60.' },
    },
  });
  await daily.start(null);
  assert.deepEqual(log.map(([name]) => name), ['mission', 'mission', 'train'], 'an empty queue starts no phó bản');
  const { results, message } = daily.snapshot();
  assert.deepEqual(results.map(({ outcome }) => outcome), ['skipped', 'skipped', 'skipped', 'done']);
  assert.equal(results[2].message, 'Hàng chờ phó bản đang trống.');
  assert.match(message, /^Đã chạy hết Hàng ngày: 1 xong, 3 bỏ qua\./);
});

test('a phó bản queue whose every entry was skipped moves on too', async () => {
  const { daily, log } = await chain({
    on: { dungeons: true, train: true },
    dungeons: [
      { id: 'lien-tram', outcome: 'skipped', message: 'Hết lượt.' }, { id: 'thien-quan', outcome: 'skipped', message: 'Hết lượt.' },
      { id: 'lien-tram', outcome: 'skipped', message: 'Hết lượt.' },
    ],
  });
  await daily.start(null);
  assert.deepEqual(log.map(([name]) => name), ['dungeons', 'train']);
  assert.equal(daily.snapshot().results[0].outcome, 'skipped');
});

test('a step that stops for the player ends the chain with its message', async () => {
  const { daily, log } = await chain({
    dungeons: [
      { id: 'lien-tram', outcome: 'done', message: 'Liên Trảm xong.' },
      { id: 'thien-quan', outcome: 'stopped', message: 'Gặp hộp thoại lạ. Đã dừng.' },
    ],
  });
  await daily.start(null);
  assert.deepEqual(log.map(([name]) => name), ['mission', 'mission', 'dungeons'], 'nothing runs after the stop');
  assert.equal(daily.snapshot().message, 'Phó bản: Gặp hộp thoại lạ. Đã dừng.');
  assert.equal(daily.snapshot().results.at(-1).outcome, 'stopped');
});

test('a mission that stops, such as after a death, ends the chain', async () => {
  const { daily, log } = await chain({ missions: { daily: { outcome: 'stopped', message: 'Nhân vật đã chết. Hãy hồi sinh rồi bắt đầu lại.' } } });
  await daily.start(null);
  assert.deepEqual(log.map(([name]) => name), ['mission']);
  assert.equal(daily.snapshot().message, 'Nhiệm vụ ngày: Nhân vật đã chết. Hãy hồi sinh rồi bắt đầu lại.');
});

test('a walk back that does not arrive ends the chain without training', async () => {
  const { daily } = await chain({ on: { train: true }, trained: { trained: false, message: 'Chưa về được chỗ luyện. Đã hủy. Chưa gửi gì.' } });
  await daily.start(null);
  assert.equal(daily.snapshot().message, 'Về chỗ luyện rồi Tự Đánh: Chưa về được chỗ luyện. Đã hủy. Chưa gửi gì.');
  assert.equal(daily.snapshot().results[0].outcome, 'stopped');
});

test('the chain is busy while a step runs, and Stop stops that step and starts no other', async () => {
  const { daily, log } = await chain({ missions: { daily: 'hold' } });
  const running = daily.start(null);
  await settle();
  assert.equal(daily.busy(), true);
  assert.equal(daily.snapshot().stepId, 'daily');
  daily.stop();
  assert.equal(daily.snapshot().phase, 'stopping');
  await running;
  assert.deepEqual(log.map(([name]) => name), ['mission', 'mission-stop']);
  assert.equal(daily.busy(), false);
  assert.equal(daily.snapshot().message, 'Nhiệm vụ ngày: Đã dừng.');
});

test('Stop during the walk back stops the trip and Tự Đánh', async () => {
  const sessions = fakes();
  let release;
  sessions.training.trainAtSpot = () => {
    sessions.log.push(['train']);
    return new Promise(resolve => { release = () => resolve({ trained: false, message: 'Chưa về được chỗ luyện. Đã dừng.' }); });
  };
  const daily = createDailySession({
    steps: dailySteps(sessions), storage: memoryStorage({ dailySettings: { on: { train: true } } }), missionSettings: () => ({ raise: 'off', skip: false }),
  });
  await settle();
  const running = daily.start(null);
  await settle();
  daily.stop();
  release();
  await running;
  assert.deepEqual(sessions.log, [['train'], ['trip-stop'], ['training-stop']]);
  assert.equal(daily.busy(), false);
});

test('the chain does not start while another routine runs, with no step on, or while Nhặt đồ cannot start', async () => {
  let other = true;
  const { daily, log } = await chain({ otherBusy: () => other });
  daily.start(null);
  assert.equal(daily.snapshot().message, 'Một chức năng khác đang chạy. Hãy dừng nó trước.');
  other = false;
  daily.start(undefined);
  assert.equal(daily.snapshot().message, 'Kiểm tra cài đặt Nhặt đồ trong Tự Đánh trước.');
  await daily.saveSettings({ on: {} });
  daily.start(null);
  assert.equal(daily.snapshot().message, 'Hãy bật ít nhất một bước.');
  assert.deepEqual(log, []);
  assert.equal(daily.busy(), false);
});

test('the choices are saved per account, normalized, and read back, without the Nhiệm vụ choices', async () => {
  const storage = memoryStorage({ dailySettings: { on: { weekly: true, nowhere: true, train: 'yes' }, raise: 'top', skip: true } });
  const { daily } = await chain({ storage });
  assert.deepEqual(daily.snapshot().settings, { on: { daily: false, weekly: true, dungeons: false, escort: false, assassin: false, gifts: false, train: false } });
  await daily.saveSettings({ on: { daily: true, train: true }, raise: 'top', skip: true });
  assert.deepEqual(storage.data.dailySettings, { on: { daily: true, weekly: false, dungeons: false, escort: false, assassin: false, gifts: false, train: true } });
  const again = await chain({ storage });
  assert.deepEqual(again.daily.snapshot().settings, storage.data.dailySettings);
});

test('Nhận quà with nothing to claim moves on, and one that stops ends the chain before the walk back', async () => {
  const empty = await chain({ on: { gifts: true, train: true }, gifts: { outcome: 'skipped', message: 'Không có quà nào để nhận lúc này.' } });
  await empty.daily.start(null);
  assert.deepEqual(empty.log, [['gifts'], ['train']]);
  assert.equal(empty.daily.snapshot().results[0].outcome, 'skipped');

  const stopped = await chain({ on: { gifts: true, train: true }, gifts: { outcome: 'stopped', message: 'Game đang mở một hộp thoại khác. Chưa nhận quà.' } });
  await stopped.daily.start(null);
  assert.deepEqual(stopped.log, [['gifts']]);
  assert.equal(stopped.daily.snapshot().message, 'Nhận quà: Game đang mở một hộp thoại khác. Chưa nhận quà.');
});

test('Vận tiêu runs after the phó bản and before Nhận quà; with nothing to do it moves on, and a stop ends the chain', async () => {
  const done = await chain({ on: { dungeons: true, escort: true, gifts: true, train: true } });
  await done.daily.start(null);
  assert.deepEqual(done.log.map(([name]) => name), ['dungeons', 'escort', 'gifts', 'train']);
  assert.deepEqual(done.daily.snapshot().results.map(({ id, outcome }) => [id, outcome]), [['dungeons', 'done'], ['escort', 'done'], ['gifts', 'done'], ['train', 'done']]);

  const skipped = await chain({ on: { escort: true, train: true }, escorts: { outcome: 'skipped', message: 'Đã hết lượt vận tiêu cá nhân hôm nay.' } });
  await skipped.daily.start(null);
  assert.deepEqual(skipped.log, [['escort'], ['train']]);

  const stopped = await chain({ on: { escort: true, gifts: true, train: true }, escorts: { outcome: 'stopped', message: 'Chuyến tiêu thất bại.' } });
  await stopped.daily.start(null);
  assert.deepEqual(stopped.log, [['escort']]);
  assert.equal(stopped.daily.snapshot().message, 'Vận tiêu: Chuyến tiêu thất bại.');
});

test('Thích Khách runs after Vận tiêu and before Nhận quà; with nothing to do it moves on, and a stop ends the chain', async () => {
  const done = await chain({ on: { escort: true, assassin: true, gifts: true, train: true } });
  await done.daily.start(null);
  assert.deepEqual(done.log.map(([name]) => name), ['escort', 'assassin', 'gifts', 'train']);
  assert.deepEqual(done.daily.snapshot().results.map(({ id, outcome }) => [id, outcome]), [['escort', 'done'], ['assassin', 'done'], ['gifts', 'done'], ['train', 'done']]);

  const skipped = await chain({ on: { assassin: true, train: true }, assassins: { outcome: 'skipped', message: 'Đã hết lượt Thích Khách miễn phí hôm nay.' } });
  await skipped.daily.start(null);
  assert.deepEqual(skipped.log, [['assassin'], ['train']]);

  const stopped = await chain({ on: { assassin: true, gifts: true, train: true }, assassins: { outcome: 'stopped', message: 'Nhân vật đã chết. Hãy hồi sinh rồi bắt đầu lại.' } });
  await stopped.daily.start(null);
  assert.deepEqual(stopped.log, [['assassin']]);
  assert.equal(stopped.daily.snapshot().message, 'Thích Khách: Nhân vật đã chết. Hãy hồi sinh rồi bắt đầu lại.');
});
