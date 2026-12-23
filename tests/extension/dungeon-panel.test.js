const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument } = require('../fake-dom.js');

const load = import('../../extension/side-panel/dungeon-panel.mjs');

// A Phó bản session that keeps what the panel saves and starts.
function fakeSession(list, settings = { bossSpacing: false, revive: true }) {
  const listeners = new Set();
  let snap = { phase: 'off', message: '', progress: '', queue: [], index: 0, pass: 1, count: null, results: [], list, settings, facts: null };
  const session = {
    saved: [], savedSettings: [], started: null,
    snapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    notify(patch) {
      snap = { ...snap, ...patch };
      for (const listener of listeners) listener(snap);
    },
    busy: () => snap.phase !== 'off',
    saveList(next) {
      session.saved.push(next);
      session.notify({ list: next });
      return Promise.resolve();
    },
    saveSettings(next) {
      session.savedSettings.push(next);
      session.notify({ settings: next });
      return Promise.resolve();
    },
    startQueue(loot, bossSpacing, revive) {
      session.started = { queue: snap.list, loot, bossSpacing, revive };
    },
    stop() {},
    check() {},
  };
  return session;
}

async function mount(session) {
  const { mountDungeonPanel } = await load;
  const document = createDocument();
  const byId = id => document.getElementById(id);
  byId('dungeon-revive').checked = true;
  const panel = mountDungeonPanel({
    document, session, loot: () => null, lootLabel: () => 'Tắt', otherBusy: () => other.busy, holder: () => other.name, onChange: () => {},
  });
  const adds = () => Object.fromEntries(byId('dungeon-add').children.map(add => [add.textContent, add]));
  const rows = () => byId('dungeon-list').children.map(row => {
    const [grip, number, name, mark, remove, options] = row.children;
    const [one, repeat] = options.children;
    return { row, grip, number: number.textContent, name: name.textContent, mark, remove, one: one.children[0], oneWrap: one, repeat: repeat.children[0] };
  });
  return { document, byId, adds, rows, panel };
}

// Another routine holding the character, as the panel's holder sees it.
const other = { busy: false, name: null };

const key = (node, name) => {
  let prevented = false;
  node.dispatchEvent({ type: 'keydown', key: name, preventDefault: () => { prevented = true; } });
  return prevented;
};

const tick = input => {
  input.checked = !input.checked;
  input.dispatchEvent({ type: 'change' });
};

test('clicking a card adds it at the end, the same phó bản as often as wanted, each with its own defaults, and every change is saved', async () => {
  const session = fakeSession([]);
  const { document, byId, adds, rows } = await mount(session);
  assert.deepEqual(Object.keys(adds()), ['+Liên Trảm15', '+Thiên Quan20', '+Doanh Trại25', '+Phu Tử Trận30', '+Lưỡng Nghi35', '+Mê Cung40', '+Vạn Thú50']);
  assert.equal(adds()['+Liên Trảm15'].getAttribute('aria-label'), 'Thêm Liên Trảm (cấp 15) vào hàng chờ');
  assert.equal(adds()['+Liên Trảm15'].dataset.id, 'lien-tram', 'a card names its phó bản for a drag');
  assert.equal(byId('dungeon-about').children.length, 7, 'each phó bản keeps its help');
  assert.match(byId('dungeon-about').children[1].textContent, /^Thiên Quan: .*Hoa Hồng/);
  assert.equal(rows().length, 0);
  assert.equal(byId('dungeon-empty').hidden, false);
  assert.equal(byId('dungeon-clear').disabled, true);
  assert.equal(byId('dungeon-start-label').textContent, 'Hàng chờ trống');
  assert.equal(byId('start-dungeon').disabled, true, 'an empty queue has nothing to start');

  for (const name of ['+Liên Trảm15', '+Doanh Trại25', '+Liên Trảm15', '+Mê Cung40']) adds()[name].click();
  assert.deepEqual(session.saved.at(-1), [
    { id: 'lien-tram', oneShot: true, untilUsedUp: false },
    { id: 'doanh-trai', oneShot: false, untilUsedUp: false },
    { id: 'lien-tram', oneShot: true, untilUsedUp: false },
    { id: 'me-cung', oneShot: false, untilUsedUp: false },
  ]);
  assert.deepEqual(rows().map(({ number, name }) => `${number} ${name}`), ['1. Liên Trảm', '2. Doanh Trại', '3. Liên Trảm', '4. Mê Cung']);
  assert.equal(byId('dungeon-count').textContent, '(4)');
  assert.equal(byId('dungeon-empty').hidden, true);
  assert.equal(byId('dungeon-start-label').textContent, 'Bắt đầu 4 phó bản');
  assert.equal(byId('start-dungeon').disabled, false);
  assert.deepEqual(rows().map(({ oneWrap }) => oneWrap.hidden === true), [false, false, false, true], 'Mê Cung fights nothing, so it has no one-shot choice');
  assert.deepEqual(rows().map(({ repeat }) => repeat.checked), [false, false, false, false], 'Hết lượt is off by default');
  assert.equal(rows()[2].grip.getAttribute('aria-label'), 'Kéo để đổi thứ tự Liên Trảm (số 3), hoặc dùng phím mũi tên');
  assert.equal(rows()[2].grip.getAttribute('role'), 'button');
  assert.equal(rows()[2].grip.tabIndex, 0);
  assert.equal(rows()[2].remove.getAttribute('aria-label'), 'Bỏ Liên Trảm (số 3) khỏi hàng chờ');

  tick(rows()[2].repeat);
  tick(rows()[0].one);
  rows()[3].remove.click();
  assert.equal(document.activeElement, rows()[2].remove, 'the focus goes to the entry before the one removed');
  assert.deepEqual(session.saved.at(-1), [
    { id: 'lien-tram', oneShot: false, untilUsedUp: false },
    { id: 'doanh-trai', oneShot: false, untilUsedUp: false },
    { id: 'lien-tram', oneShot: true, untilUsedUp: true },
  ]);
  assert.deepEqual(rows().map(({ repeat }) => repeat.checked), [false, false, true]);

  byId('start-dungeon').click();
  assert.deepEqual(session.started, { queue: session.saved.at(-1), loot: null, bossSpacing: false, revive: true }, 'Bắt đầu runs the saved queue');

  byId('dungeon-clear').click();
  assert.deepEqual(session.saved.at(-1), []);
  assert.equal(rows().length, 0);
  assert.equal(document.activeElement, adds()['+Liên Trảm15']);
});

test('the arrow keys on a grip move its row, and the focus stays on its grip', async () => {
  const list = [
    { id: 'lien-tram', oneShot: true, untilUsedUp: false },
    { id: 'doanh-trai', oneShot: false, untilUsedUp: true },
    { id: 'van-thu', oneShot: false, untilUsedUp: false },
  ];
  const session = fakeSession(list);
  const { document, rows } = await mount(session);
  const names = () => rows().map(({ name }) => name);

  assert.equal(key(rows()[2].grip, 'ArrowUp'), true);
  assert.deepEqual(names(), ['Liên Trảm', 'Vạn Thú', 'Doanh Trại']);
  assert.equal(document.activeElement, rows()[1].grip);
  key(rows()[1].grip, 'ArrowUp');
  assert.deepEqual(names(), ['Vạn Thú', 'Liên Trảm', 'Doanh Trại']);
  assert.equal(document.activeElement, rows()[0].grip);
  key(rows()[0].grip, 'ArrowDown');
  assert.deepEqual(session.saved.at(-1), [list[0], list[2], list[1]], 'each move is saved, entries keep their choices');
  assert.equal(document.activeElement, rows()[1].grip);

  const saves = session.saved.length;
  key(rows()[0].grip, 'ArrowUp');
  key(rows()[2].grip, 'ArrowDown');
  assert.equal(key(rows()[0].grip, 'Enter'), false, 'other keys are left alone');
  assert.equal(session.saved.length, saves, 'nothing moves past either end');
});

test('a locked queue ignores clicks, keys, and removes, and the dock says what holds it', async () => {
  const list = [
    { id: 'lien-tram', oneShot: true, untilUsedUp: false },
    { id: 'doanh-trai', oneShot: false, untilUsedUp: false },
  ];
  const session = fakeSession(list);
  const { byId, adds, rows, panel } = await mount(session);
  other.busy = true;
  other.name = 'Thích Khách';
  try {
    panel.sync();
    assert.equal(byId('dungeon-dock-note').textContent, 'Chờ Thích Khách dừng');
    assert.equal(byId('dungeon-dock-note').hidden, false);
    assert.equal(byId('start-dungeon').disabled, true);
    assert.equal(byId('dungeon-list').getAttribute('data-locked'), '');
    assert.ok(Object.values(adds()).every(add => add.disabled));
    assert.ok(rows().every(({ grip, remove }) => grip.getAttribute('aria-disabled') === 'true' && remove.disabled));

    adds()['+Vạn Thú50'].click();
    key(rows()[1].grip, 'ArrowUp');
    rows()[0].remove.click();
    assert.equal(session.saved.length, 0, 'nothing changes while another routine holds the character');
  } finally {
    other.busy = false;
    other.name = null;
  }
  panel.sync();
  assert.equal(byId('dungeon-dock-note').hidden, true);
  assert.equal(byId('dungeon-list').getAttribute('data-locked'), null);
  key(rows()[1].grip, 'ArrowUp');
  assert.deepEqual(session.saved.at(-1), [list[1], list[0]]);
});

test('while the queue runs, it is locked and each entry shows how it stands', async () => {
  const list = [
    { id: 'lien-tram', oneShot: true, untilUsedUp: false },
    { id: 'doanh-trai', oneShot: false, untilUsedUp: true },
    { id: 'lien-tram', oneShot: true, untilUsedUp: true },
  ];
  const session = fakeSession(list);
  const { byId, adds, rows } = await mount(session);
  session.notify({ phase: 'clear', queue: list, index: 1, pass: 2, count: { used: 1, max: 3 }, dungeonId: 'doanh-trai',
    results: [{ id: 'lien-tram', outcome: 'skipped', message: 'Bỏ qua Liên Trảm.', passes: 0 }] });
  assert.equal(byId('dungeon-queue').textContent, 'Phó bản 2/3: Doanh Trại lần 2 (còn 2 lượt)');
  assert.deepEqual(rows().map(({ mark }) => (mark.hidden ? '' : mark.textContent)), ['Bỏ qua', 'Đang chạy', '']);
  assert.equal(rows()[1].row.getAttribute('aria-current'), 'step');
  assert.ok(rows().every(({ one, repeat, grip, remove }) => one.disabled && repeat.disabled && grip.getAttribute('aria-disabled') === 'true' && remove.disabled),
    'the queue locks while it runs');
  assert.ok(Object.values(adds()).every(add => add.disabled));
  assert.equal(byId('dungeon-clear').disabled, true);
  assert.equal(byId('dungeon-applied-note').textContent, 'Khóa khi đang chạy');
  assert.equal(byId('dungeon-dock-note').hidden, true, 'its own run is no other routine');
  adds()['+Liên Trảm15'].click();
  key(rows()[1].grip, 'ArrowUp');
  assert.equal(session.saved.length, 0, 'nothing is added or moved while it runs');

  session.notify({ index: 2, pass: 1, count: null, dungeonId: 'lien-tram', results: [
    { id: 'lien-tram', outcome: 'skipped', message: 'Bỏ qua Liên Trảm.', passes: 0 },
    { id: 'doanh-trai', outcome: 'done', message: 'Đã chạy Doanh Trại 3 lần.', passes: 3 },
  ] });
  assert.equal(byId('dungeon-queue').textContent, 'Phó bản 3/3: Liên Trảm lần 1');
  assert.deepEqual(rows().map(({ mark }) => (mark.hidden ? '' : mark.textContent)), ['Bỏ qua', 'Xong 3 lần', 'Đang chạy']);

  session.notify({ phase: 'off', message: 'Đã chạy hết hàng chờ: 2 xong, 1 bỏ qua.' });
  assert.equal(byId('dungeon-queue').textContent, '');
  assert.ok(rows().every(({ mark }) => mark.hidden), 'the marks go once it ends');
  assert.equal(rows()[1].remove.disabled, false);
});

test('the boss spacing and revive switches show the saved ones, save each change, and Bắt đầu runs with them', async () => {
  const session = fakeSession([{ id: 'lien-tram', oneShot: true, untilUsedUp: false }], { bossSpacing: true, revive: false });
  const { byId, panel } = await mount(session);
  const spacing = byId('dungeon-boss-spacing');
  const revive = byId('dungeon-revive');
  assert.deepEqual([spacing.checked, revive.checked], [true, false]);
  const applied = () => ['dungeon-revive-line', 'dungeon-boss-line', 'dungeon-loot']
    .map(id => `${byId(id).textContent}${byId(id).getAttribute('data-off') === null ? '' : ' (off)'}`);
  assert.deepEqual(applied(), ['Tắt (off)', 'Giữ khoảng cách', 'Tắt (off)'], 'Đang áp dụng repeats the switches and the loot label');

  tick(revive);
  tick(spacing);
  assert.deepEqual(session.savedSettings, [{ bossSpacing: true, revive: true }, { bossSpacing: false, revive: true }]);
  byId('start-dungeon').click();
  assert.deepEqual([session.started.bossSpacing, session.started.revive], [false, true]);
  assert.deepEqual(applied(), ['Hồi sinh tại chỗ', 'Không giữ khoảng cách (off)', 'Tắt (off)']);

  // While a queue runs, the switches are the ones it started with, and they lock.
  session.notify({ phase: 'clear', queue: session.snapshot().list, index: 0, bossSpacing: true, revive: false });
  assert.deepEqual([spacing.checked, revive.checked, spacing.disabled, revive.disabled], [true, false, true, true]);
  session.notify({ phase: 'off' });
  assert.deepEqual([spacing.checked, revive.checked], [false, true], 'the saved ones show again once it ends');

  // Another account shows its own saved switches.
  panel.show(fakeSession([], { bossSpacing: true, revive: true }));
  assert.deepEqual([spacing.checked, revive.checked], [true, true]);
});
