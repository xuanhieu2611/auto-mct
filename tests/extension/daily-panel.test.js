const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument } = require('../fake-dom.js');

const loadDailyPanel = import('../../extension/side-panel/daily-panel.mjs');
const loadMissionSession = import('../../extension/runner/mission-session.mjs');
const loadDailySession = import('../../extension/runner/daily-session.mjs');

const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(resolve => setImmediate(resolve)); };

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    async get(keys) { return Object.fromEntries([keys].flat().filter(key => key in data).map(key => [key, data[key]])); },
    async set(values) { Object.assign(data, values); },
  };
}

// A routine's session that records what starts it and runs until stopped.
function fakeSession(snap = {}) {
  const listeners = new Set();
  const session = {
    started: [], stopped: 0,
    snap: { phase: 'off', message: '', settings: {}, ...snap },
    snapshot: () => session.snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify(patch) {
      session.snap = { ...session.snap, ...patch };
      for (const listener of listeners) listener(session.snap);
    },
    busy: () => session.snap.phase !== 'off',
    start(...args) {
      session.started.push(args);
      session.notify({ phase: 'on', message: 'Đang chạy…' });
    },
    startQueue(...args) {
      session.start(...args);
    },
    stop() {
      session.stopped++;
      session.notify({ phase: 'off', message: 'Đã dừng.' });
    },
    saveSettings(settings) {
      session.notify({ settings });
    },
  };
  return session;
}

const STEPS = [
  ['daily', 'Nhiệm vụ ngày'], ['weekly', 'Nhiệm vụ tuần'], ['dungeons', 'Phó bản'], ['escort', 'Vận tiêu'],
  ['assassin', 'Thích Khách'], ['gifts', 'Nhận quà'], ['train', 'Về chỗ luyện rồi Tự Đánh'],
].map(([id, label]) => ({ id, label }));

// One account's sessions as panel.mjs holds them, the Hàng ngày chain a fake too.
function accountSessions({ daily = fakeSession({ steps: STEPS, settings: { on: {} }, queue: [], index: 0, stepId: null, results: [] }), mission } = {}) {
  return {
    daily,
    mission: mission ?? fakeSession({ missionId: null, progress: '', settings: { raise: 'off', skip: false } }),
    dungeon: fakeSession({ list: [], settings: { bossSpacing: false, revive: true } }),
    escort: fakeSession({ settings: { mode: 'personal', cart: 'Tiêu Xa Hắc Mã', destination: 'Hoa Sơn', reward: '', peaceOnly: false } }),
    assassin: fakeSession({ settings: { rerollMap: false, rerollDeaths: false, extras: false, extraCount: 1 } }),
    arena: fakeSession({ settings: { lead: false, matchPower: true, matchLevel: true, preferBoss: false, charms: true, drops: true, claim: true, loot: false, sort: false, stopAtLimit: true }, available: false }),
    gift: fakeSession(),
    training: fakeSession({ spot: null }),
  };
}

const NAMES = { daily: 'Hàng ngày', dungeon: 'Phó bản', mission: 'Nhiệm vụ', escort: 'Vận tiêu', assassin: 'Thích Khách', arena: 'Liên Đấu 3vs3' };

// Mounts the panel as panel.mjs does: a routine other than `self` holds the character while it runs, and a change of
// a session with a panel of its own, such as Vận tiêu's, syncs the rows through that panel.
async function mount(all, document = createDocument()) {
  const { mountDailyPanel } = await loadDailyPanel;
  const holder = self => NAMES[Object.keys(NAMES).find(name => name !== self && all[name].busy())] ?? null;
  let panel = null;
  panel = mountDailyPanel({
    document, session: all.daily, sessions: () => all, loot: () => null,
    otherBusy: self => Object.keys(NAMES).some(name => name !== self && all[name].busy()),
    holder, onChange: () => panel?.sync(),
  });
  for (const name of ['dungeon', 'escort', 'assassin', 'arena', 'training']) all[name].subscribe(() => panel.sync());
  const byId = id => document.getElementById(id);
  const rows = () => Object.fromEntries(byId('daily-steps').children.filter(row => !row.hidden).map(row => {
    const [input, name, sum, run, stop, live] = row.children;
    return [row.dataset.id, { row, input, name: name.textContent, sum, run, stop, live }];
  }));
  return { document, byId, rows, panel };
}

const choose = (node, change) => {
  Object.assign(node, change);
  node.dispatchEvent({ type: 'change' });
};

// A real Nhiệm vụ session on `storage`, whose runs are only recorded in `started`.
async function missionSession(storage) {
  const { createMissionSession } = await loadMissionSession;
  const session = createMissionSession({ fighter: {}, walker: {}, missioner: {}, storage });
  const started = [];
  session.start = (mission, loot, raise, skip) => started.push([mission.id, loot, raise, skip]);
  await settle();
  return { session, started };
}

test('the Nhiệm vụ choices are saved from Cài đặt, and a row’s Chạy and the Hàng ngày chain send those to the mission', async () => {
  const storage = memoryStorage();
  const { session: mission, started } = await missionSession(storage);
  const all = accountSessions({ mission });
  const { byId, rows } = await mount(all);
  assert.deepEqual([byId('mission-raise').value, byId('mission-skip').checked], ['off', false]);
  assert.equal(rows().daily.sum.textContent, 'Tới hết lượt hôm nay');

  choose(byId('mission-raise'), { value: 'prize' });
  choose(byId('mission-skip'), { checked: true });
  await settle();
  assert.deepEqual(storage.data.missionSettings, { raise: 'prize', skip: true });
  assert.equal(rows().daily.sum.textContent, 'Chỉ làm lần 10, 20Tăng tới Chân Long', 'the row sums up the choices');
  assert.match(byId('mission-raise-about').textContent, /Chân Long Đồng Nhân/);

  rows().daily.run.click();
  rows().weekly.run.click();
  assert.deepEqual(started, [['daily', null, 'prize', true], ['weekly', null, 'off', false]], 'only a daily raises and skips');

  const { createDailySession, dailySteps } = await loadDailySession;
  const daily = createDailySession({
    steps: dailySteps({ mission }), storage: memoryStorage({ dailySettings: { on: { daily: true } } }),
    missionSettings: () => mission.snapshot().settings,
  });
  await settle();
  await daily.start(null);
  assert.deepEqual(started.at(-1), ['daily', null, 'prize', true], 'Hàng ngày runs Nhiệm vụ ngày with the same choices');
});

test('an account with only Hàng ngày’s earlier Tăng phần thưởng shows it in Cài đặt › Nhiệm vụ', async () => {
  const { session: mission } = await missionSession(memoryStorage({ dailySettings: { on: {}, raise: 'prize' } }));
  assert.equal(mission.snapshot().settings.raise, 'prize');
  const { byId } = await mount(accountSessions({ mission }));
  assert.equal(byId('mission-raise').value, 'prize');
});

test('one row per step in the chain’s order, each ticked as saved, with a line summing up its choices', async () => {
  const all = accountSessions();
  all.daily.snap.settings = { on: { dungeons: true, gifts: true } };
  all.dungeon.snap.list = [{ id: 'lien-tram', oneShot: false, untilUsedUp: true }];
  all.training.snap.spot = { sceneId: 1, sceneName: 'Rừng Trúc', tx: 120, ty: 88 };
  const { byId, rows } = await mount(all);
  const shown = rows();
  assert.deepEqual(Object.keys(shown), STEPS.map(({ id }) => id), 'Liên Đấu 3vs3 shows only where the chain has it');
  assert.deepEqual(Object.values(shown).map(({ name }) => name), STEPS.map(({ label }) => label));
  assert.deepEqual(Object.entries(shown).filter(([, { input }]) => input.checked).map(([id]) => id), ['dungeons', 'gifts']);
  assert.equal(shown.dungeons.sum.textContent, 'Liên Trảm (hết lượt)');
  assert.deepEqual([shown.dungeons.sum.dataset.goto, shown.dungeons.sum.dataset.focus], ['dungeon', 'dungeon-list-label'], 'Phó bản opens its tab');
  assert.equal(shown.escort.sum.textContent, 'Cá nhânTiêu Xa Hắc MãHoa Sơn');
  assert.deepEqual([shown.escort.sum.dataset.goto, shown.escort.sum.dataset.focus], ['settings', 'set-escort-head']);
  assert.equal(shown.assassin.sum.textContent, 'Lượt miễn phí, không tốn TPoint');
  assert.equal(shown.gifts.sum.textContent, 'Điểm danh, Hoạt động, rương Năng động');
  assert.equal(shown.gifts.sum.tagName, 'SPAN', 'Nhận quà has no choices to open');
  assert.equal(shown.train.sum.textContent, 'Chỗ luyện: Rừng Trúc (120, 88)');
  assert.equal(shown.train.sum.dataset.goto, 'train');
  assert.equal(shown.train.run, undefined, 'the last row runs only in the chain');
  assert.equal(byId('daily-start-label').textContent, 'Bắt đầu 2 việc');

  choose(shown.escort.input, { checked: true });
  assert.deepEqual(all.daily.snap.settings.on, { dungeons: true, gifts: true, escort: true });
  assert.equal(byId('daily-start-label').textContent, 'Bắt đầu 3 việc');

  all.assassin.saveSettings({ rerollMap: true, rerollDeaths: false, extras: true, extraCount: 3 });
  assert.equal(shown.assassin.sum.textContent, 'Đổi mục tiêu (5 TPoint)Thêm 3 mật lệnh', 'a choice that spends shows instead');
});

test('Chạy runs only that task, ticked or not, with its saved choices', async () => {
  const all = accountSessions();
  all.dungeon.snap.list = [{ id: 'lien-tram', oneShot: false, untilUsedUp: false }];
  all.dungeon.snap.settings = { bossSpacing: true, revive: false };
  const { rows } = await mount(all);
  assert.equal(rows().assassin.input.checked, false);
  rows().assassin.run.click();
  assert.deepEqual(all.assassin.started, [[]]);
  for (const name of ['mission', 'dungeon', 'escort', 'arena', 'gift', 'daily']) assert.deepEqual(all[name].started, [], `${name} doesn't start`);
  all.assassin.stop();

  rows().dungeons.run.click();
  assert.deepEqual(all.dungeon.started, [[null, true, false]], 'the saved queue with the saved Phó bản switches');
  all.dungeon.stop();
  rows().escort.run.click();
  rows().escort.run.dispatchEvent({ type: 'click', detail: 2 });
  assert.equal(all.escort.started.length, 1, 'a double click starts it once');
});

test('while a task runs alone, its row shows its status and Dừng, and the other rows and the dock wait for it', async () => {
  const all = accountSessions();
  all.daily.snap.settings = { on: { daily: true, assassin: false } };
  all.dungeon.snap.list = [{ id: 'lien-tram', oneShot: false, untilUsedUp: false }];
  const { byId, rows } = await mount(all);
  rows().assassin.run.click();
  all.assassin.notify({ message: 'Lượt 1/2 · Đang tới Hoa Sơn' });

  const { assassin, escort, daily, gifts } = rows();
  assert.equal(assassin.row.getAttribute('data-live'), '');
  assert.equal(assassin.run.hidden, true);
  assert.equal(assassin.stop.hidden, false);
  assert.equal(assassin.stop.id, 'stop-assassin', 'the running bar stands in for it');
  assert.equal(assassin.live.id, 'assassin-status');
  assert.equal(assassin.live.hidden, false);
  assert.equal(assassin.live.textContent, 'Lượt 1/2 · Đang tới Hoa Sơn');
  for (const id of ['daily', 'weekly', 'dungeons', 'escort']) {
    assert.equal(rows()[id].run.disabled, true, `${id} waits`);
    assert.equal(rows()[id].sum.textContent, 'Chờ Thích Khách dừng');
  }
  assert.equal(escort.row.getAttribute('data-live'), null);
  assert.equal(gifts.run.disabled, false, 'claiming gifts moves nothing, so it never waits');
  assert.equal(daily.input.disabled, true, 'the chain’s choices lock too');
  assert.equal(byId('start-daily').disabled, true);
  assert.equal(byId('daily-dock-note').textContent, 'Chờ Thích Khách dừng');
  assert.equal(byId('daily-dock-note').hidden, false);

  assassin.stop.click();
  assert.equal(all.assassin.stopped, 1);
  assert.equal(assassin.row.getAttribute('data-live'), null);
  assert.equal(assassin.run.hidden, false);
  assert.equal(assassin.stop.hidden, true);
  assert.equal(assassin.live.textContent, 'Đã dừng.', 'how it ended stays');
  assert.equal(escort.run.disabled, false);
  assert.equal(escort.sum.textContent, 'Cá nhânTiêu Xa Hắc MãHoa Sơn');
  assert.equal(byId('start-daily').disabled, false);
  assert.equal(byId('daily-dock-note').hidden, true);
});

test('a Nhiệm vụ run shows in its own row with its progress, and the other Nhiệm vụ waits for it', async () => {
  const all = accountSessions();
  const { rows } = await mount(all);
  all.mission.notify({ phase: 'hunt', missionId: 'weekly', progress: 'Lần 3/200', message: 'Đang đánh Sói Xám' });
  const { daily, weekly } = rows();
  assert.equal(weekly.row.getAttribute('data-live'), '');
  assert.equal(weekly.stop.id, 'stop-mission-weekly');
  assert.equal(weekly.live.textContent, 'Lần 3/200 · Đang đánh Sói Xám');
  assert.equal(daily.row.getAttribute('data-live'), null);
  assert.equal(daily.live.hidden, true);
  assert.equal(daily.run.disabled, true);
  assert.equal(daily.sum.textContent, 'Chờ Nhiệm vụ tuần dừng');
  weekly.stop.click();
  assert.equal(all.mission.stopped, 1);
});

test('while the chain runs, its step’s row is marked and every Chạy waits without a note', async () => {
  const all = accountSessions();
  all.daily.snap.settings = { on: { escort: true, gifts: true } };
  const { byId, rows } = await mount(all);
  all.escort.notify({ phase: 'on', message: 'Đang tới Hàn Nã Sơn' });
  all.daily.notify({ phase: 'on', queue: ['escort', 'gifts'], index: 0, stepId: 'escort', message: 'Đang chạy Vận tiêu…' });
  const { escort, assassin } = rows();
  assert.equal(escort.row.getAttribute('aria-current'), 'step');
  assert.equal(escort.live.textContent, 'Đang tới Hàn Nã Sơn');
  assert.equal(assassin.run.disabled, true);
  assert.equal(assassin.sum.textContent, 'Lượt miễn phí, không tốn TPoint');
  assert.equal(byId('daily-progress').textContent, 'Bước 1/2: Vận tiêu');
  assert.equal(byId('stop-daily').hidden, false);
  assert.equal(byId('daily-dock-note').hidden, true);
});

test('the dock starts the chain with the saved Phó bản switches, and waits while nothing is ticked', async () => {
  const all = accountSessions();
  all.dungeon.snap.settings = { bossSpacing: true, revive: false };
  const { byId, rows } = await mount(all);
  assert.equal(byId('start-daily').disabled, true);
  assert.equal(byId('daily-start-label').textContent, 'Bắt đầu 0 việc');
  choose(rows().gifts.input, { checked: true });
  assert.equal(byId('start-daily').disabled, false);
  byId('start-daily').click();
  assert.deepEqual(all.daily.started, [[null, true, false]]);
});

test('Phó bản’s Chạy waits for a queue', async () => {
  const all = accountSessions();
  const { rows } = await mount(all);
  assert.equal(rows().dungeons.sum.textContent, 'Hàng chờ trống');
  assert.equal(rows().dungeons.run.disabled, true);
});

test('another account’s sessions show in the same rows', async () => {
  const first = accountSessions();
  const { rows, panel } = await mount(first);
  const second = accountSessions();
  second.daily.snap.settings = { on: { weekly: true } };
  second.escort.snap.settings = { mode: 'guild', cart: '', destination: '', reward: '', peaceOnly: false };
  second.gift.snap.message = 'Đã nhận 3 quà.';
  Object.assign(first, second);
  panel.show(second.daily);
  assert.equal(rows().weekly.input.checked, true);
  assert.equal(rows().escort.sum.textContent, 'Bang hội');
  assert.equal(rows().gifts.live.textContent, 'Đã nhận 3 quà.');
  rows().gifts.run.click();
  assert.equal(second.gift.started.length, 1);
});
