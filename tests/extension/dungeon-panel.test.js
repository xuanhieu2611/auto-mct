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
  byId('dungeon-lock').closest = () => document.createElement('section');
  byId('dungeon-loot').nextElementSibling = document.createElement('button');
  byId('dungeon-revive').checked = true;
  const panel = mountDungeonPanel({ document, session, loot: () => null, lootLabel: () => '', otherBusy: () => false, holder: () => null, onChange: () => {} });
  const adds = () => Object.fromEntries(byId('dungeon-add').children.map(item => {
    const [add, help] = item.children;
    return [add.textContent, { add, help }];
  }));
  const rows = () => byId('dungeon-list').children.map(row => {
    const [number, name, mark, moves, options] = row.children;
    const [up, down, remove] = moves.children;
    const [one, repeat] = options.children;
    return { row, number: number.textContent, name: name.textContent, mark, up, down, remove, one: one.children[0], oneWrap: one, repeat: repeat.children[0] };
  });
  return { document, byId, adds, rows, panel };
}

const tick = input => {
  input.checked = !input.checked;
  input.dispatchEvent({ type: 'change' });
};

test('the + buttons add entries, the same phó bản as often as wanted, each with its own defaults, and every change is saved', async () => {
  const session = fakeSession([]);
  const { document, byId, adds, rows } = await mount(session);
  assert.deepEqual(Object.keys(adds()), ['+Liên Trảm15', '+Thiên Quan20', '+Doanh Trại25', '+Phu Tử Trận30', '+Lưỡng Nghi35', '+Mê Cung40', '+Vạn Thú50']);
  assert.equal(adds()['+Liên Trảm15'].add.getAttribute('aria-label'), 'Thêm Liên Trảm (cấp 15) vào hàng chờ');
  assert.equal(adds()['+Liên Trảm15'].help.getAttribute('aria-controls'), 'dungeon-about-lien-tram', 'each phó bản keeps its help');
  assert.deepEqual(byId('dungeon-about').children.map(({ id, hidden }) => [id, hidden]).slice(0, 2),
    [['dungeon-about-lien-tram', true], ['dungeon-about-thien-quan', true]]);
  assert.equal(rows().length, 0);
  assert.equal(byId('dungeon-empty').hidden, false);
  assert.equal(byId('dungeon-clear').disabled, true);

  for (const name of ['+Liên Trảm15', '+Doanh Trại25', '+Liên Trảm15', '+Mê Cung40']) adds()[name].add.click();
  assert.deepEqual(session.saved.at(-1), [
    { id: 'lien-tram', oneShot: true, untilUsedUp: false },
    { id: 'doanh-trai', oneShot: false, untilUsedUp: false },
    { id: 'lien-tram', oneShot: true, untilUsedUp: false },
    { id: 'me-cung', oneShot: false, untilUsedUp: false },
  ]);
  assert.deepEqual(rows().map(({ number, name }) => `${number} ${name}`), ['1. Liên Trảm', '2. Doanh Trại', '3. Liên Trảm', '4. Mê Cung']);
  assert.equal(byId('dungeon-count').textContent, '(4)');
  assert.equal(byId('dungeon-empty').hidden, true);
  assert.deepEqual(rows().map(({ oneWrap }) => oneWrap.hidden === true), [false, false, false, true], 'Mê Cung fights nothing, so it has no one-shot choice');
  assert.deepEqual(rows().map(({ repeat }) => repeat.checked), [false, false, false, false], 'Hết lượt is off by default');
  assert.equal(rows()[0].up.disabled, true);
  assert.equal(rows()[3].down.disabled, true);
  assert.equal(rows()[2].remove.getAttribute('aria-label'), 'Bỏ Liên Trảm (số 3) khỏi hàng chờ');

  tick(rows()[2].repeat);
  tick(rows()[0].one);
  rows()[2].up.click();
  assert.equal(document.activeElement, rows()[1].up, 'the moved entry keeps the focus');
  rows()[3].remove.click();
  assert.equal(document.activeElement, rows()[2].remove, 'the focus goes to the entry before the one removed');
  assert.deepEqual(session.saved.at(-1), [
    { id: 'lien-tram', oneShot: false, untilUsedUp: false },
    { id: 'lien-tram', oneShot: true, untilUsedUp: true },
    { id: 'doanh-trai', oneShot: false, untilUsedUp: false },
  ]);
  assert.deepEqual(rows().map(({ repeat }) => repeat.checked), [false, true, false]);

  byId('start-dungeon').click();
  assert.deepEqual(session.started, { queue: session.saved.at(-1), loot: null, bossSpacing: false, revive: true }, 'Bắt đầu runs the saved queue');

  byId('dungeon-clear').click();
  assert.deepEqual(session.saved.at(-1), []);
  assert.equal(rows().length, 0);
  assert.equal(document.activeElement, adds()['+Liên Trảm15'].add);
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
  assert.ok(rows().every(({ one, repeat, up, down, remove }) => one.disabled && repeat.disabled && up.disabled && down.disabled && remove.disabled),
    'the queue locks while it runs');
  assert.ok(Object.values(adds()).every(({ add }) => add.disabled));
  assert.equal(byId('dungeon-clear').disabled, true);
  adds()['+Liên Trảm15'].add.click();
  assert.equal(session.saved.length, 0, 'nothing is added while it runs');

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

  tick(revive);
  tick(spacing);
  assert.deepEqual(session.savedSettings, [{ bossSpacing: true, revive: true }, { bossSpacing: false, revive: true }]);
  byId('start-dungeon').click();
  assert.deepEqual([session.started.bossSpacing, session.started.revive], [false, true]);

  // While a queue runs, the switches are the ones it started with, and they lock.
  session.notify({ phase: 'clear', queue: session.snapshot().list, index: 0, bossSpacing: true, revive: false });
  assert.deepEqual([spacing.checked, revive.checked, spacing.disabled, revive.disabled], [true, false, true, true]);
  session.notify({ phase: 'off' });
  assert.deepEqual([spacing.checked, revive.checked], [false, true], 'the saved ones show again once it ends');

  // Another account shows its own saved switches.
  panel.show(fakeSession([], { bossSpacing: true, revive: true }));
  assert.deepEqual([spacing.checked, revive.checked], [true, true]);
});
