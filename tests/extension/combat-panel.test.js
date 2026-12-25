// The Tự Đánh controls on a fake DOM: status updates change only what changed on screen, and the log, collapsed
// or open, always holds the shown account's latest entries.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument } = require('../fake-dom.js');

const load = import('../../extension/side-panel/combat-panel.mjs');
const settingsLoad = import('../../extension/side-panel/training-settings.mjs');

const AT = Date.UTC(2026, 11, 18, 10, 0, 0);
const event = (text, seconds, count = 1) => ({ at: AT + seconds * 1000, text, count });

async function snapshotWith(training) {
  const { normalizeTrainingSettings } = await settingsLoad;
  return {
    settings: normalizeTrainingSettings(),
    training: { phase: 'on', message: '', casts: 0, events: [], stats: { ms: 5_000, copper: 120, exp: 0.5 }, ...training },
    trip: { phase: 'off', message: '', quote: null },
  };
}

// A training session that hears status replies: each update is a fresh copy, as the session host sends.
function fakeSession(initial) {
  const listeners = new Set();
  let snap = initial;
  return {
    snapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reply(change = {}, outing = null) {
      snap = structuredClone(snap);
      Object.assign(snap.training, change);
      snap.outing = outing;
      for (const listener of listeners) listener(snap);
    },
    busy: () => snap.training.phase !== 'off' || snap.outing?.active,
    trainingBusy: () => snap.training.phase !== 'off' || snap.outing?.active,
    saveSettings: async () => {},
    start: async () => {},
    stop: async () => {},
  };
}

async function mount(session, prepare = () => {}, { otherBusy = () => false, holder = () => null } = {}) {
  const { mountCombatPanel } = await load;
  const document = createDocument();
  // The item type chips, all checked, as index.html has them.
  const lootChips = ['money', 'equip', 'task', 'drug', 'material', 'other'].map((value) => {
    const option = document.createElement('input');
    Object.assign(option, { value, nextElementSibling: { textContent: value } });
    return option;
  });
  document.getElementById('training-loot-filters').querySelectorAll = () => lootChips;
  prepare(document);
  const copied = [];
  const panel = mountCombatPanel({
    document, session,
    api: { runtime: { getManifest: () => ({ version: '1.2.3' }) }, host: {} },
    clipboard: { writeText: async (text) => { copied.push(text); } },
    otherBusy, holder,
    onChange: () => {},
  });
  const byId = id => document.getElementById(id);
  const rows = () => byId('training-events').children.map(row => ({
    at: row.children[0].dateTime, text: row.children[1].textContent,
  }));
  const openLog = () => {
    byId('training-log').open = true;
    byId('training-log').dispatchEvent({ type: 'toggle' });
  };
  const copy = () => {
    byId('copy-training-log').click();
    return copied.at(-1);
  };
  return { panel, byId, rows, openLog, copy };
}

test('repeated status updates keep unchanged stats and log rows, and change only what changed', async () => {
  const session = fakeSession(await snapshotWith({ events: [event('Gặp Tinh Anh', 1)] }));
  const { byId, openLog } = await mount(session);
  openLog();
  const time = byId('training-stat-time');
  const copper = byId('training-stat-copper');
  const exp = byId('training-stat-exp');
  const list = byId('training-events');
  const nodes = () => [...time.childNodes, ...copper.childNodes, ...exp.childNodes, ...list.childNodes];
  const before = nodes();
  const texts = () => [time.textContent, copper.textContent, exp.textContent, byId('training-latest').textContent];
  const shown = texts();
  assert.equal(shown[0], '0:05');
  assert.equal(list.children.length, 1);

  for (let round = 0; round < 3; round++) session.reply();
  assert.ok(nodes().every((node, index) => node === before[index]), 'nothing replaced');
  assert.deepEqual(texts(), shown);

  // A minute later: the time and rates change in their own nodes; the log rows stay.
  session.reply({ stats: { ms: 65_000, copper: 120, exp: 0.5 } });
  assert.ok(nodes().every((node, index) => node === before[index]));
  assert.equal(time.textContent, '1:05');
  assert.match(copper.childNodes[1].textContent, /\/giờ$/);

  // A new entry rebuilds the rows, newest first.
  session.reply({ events: [event('Gặp Tinh Anh', 1), event('Nhặt đồ', 2)] });
  assert.equal(list.children.length, 2);
  assert.equal(list.children[0].children[1].textContent, 'Nhặt đồ');
  assert.equal(copper.childNodes[0], before[1], 'the stats still kept their nodes');
});

test('player spare controls restore, save, and start together and lock while training', async () => {
  const snap = await snapshotWith({ phase: 'off' });
  snap.settings.targetMode = 'all';
  snap.settings.spare = { guild: true, party: false, spouse: true, names: ['Tên Một'] };
  const session = fakeSession(snap);
  const saves = [], starts = [];
  session.saveSettings = async settings => saves.push(settings.spare);
  session.start = async settings => starts.push(settings.spare);
  const options = [];
  const { byId, copy } = await mount(session, document => {
    for (const [value, textContent] of [['guild', 'Chừa bang hội'], ['party', 'Chừa tổ đội'], ['spouse', 'Chừa phu thê']]) {
      const option = document.createElement('input');
      Object.assign(option, { value, nextElementSibling: { textContent } });
      options.push(option);
    }
    document.getElementById('training-spare').querySelectorAll = () => options;
  });
  const names = byId('training-spare-names');
  const row = byId('training-spare-row');
  const players = byId('training-players');
  const target = byId('training-target-mode');
  assert.equal(row.hidden, false);
  assert.deepEqual(options.map(option => option.checked), [true, false, true]);
  assert.equal(names.value, 'Tên Một');
  target.value = 'monsters';
  byId('training-quick').dispatchEvent({ type: 'change' });
  assert.equal(row.hidden, true);
  target.value = 'all';
  options[1].checked = true;
  names.value = '  Tên Một, Tên Hai, Tên Ba ';
  players.dispatchEvent({ type: 'input' });
  byId('start-training').click();
  const expected = { guild: true, party: true, spouse: true, names: ['Tên Một', 'Tên Hai', 'Tên Ba'] };
  assert.deepEqual(saves.at(-1), expected);
  assert.deepEqual(starts, [expected]);
  assert.match(copy(), /Người chơi: Chừa bang hội, Chừa tổ đội, Chừa phu thê, Chừa theo tên/);
  session.reply({ phase: 'on' });
  assert.ok([...options, names].every(input => input.disabled));
  assert.equal(players.hidden, true, 'the Người chơi box hides while Tự Đánh runs');
});

test('the named intercept control loads a single name and saves multiple names in monster mode', async () => {
  const snap = await snapshotWith({ phase: 'off' });
  Object.assign(snap.settings, { targetMode: 'monsters', interceptName: 'Đối Thủ' });
  const session = fakeSession(snap);
  const saves = [], starts = [];
  session.saveSettings = async settings => saves.push(settings.interceptName);
  session.start = async settings => starts.push(settings.interceptName);
  const { byId, copy } = await mount(session);
  const name = byId('training-intercept-name');
  const row = byId('training-intercept-row');
  assert.equal(row.hidden, false);
  assert.equal(name.value, 'Đối Thủ');
  name.value = 'Tên Mới,Tên Khác';
  byId('training-players').dispatchEvent({ type: 'input' });
  byId('start-training').click();
  assert.equal(saves.at(-1), 'Tên Mới,Tên Khác');
  assert.deepEqual(starts, ['Tên Mới, Tên Khác']);
  assert.match(copy(), /Người chơi: Chặn Tên Mới, Tên Khác/);
  session.reply({ phase: 'on' });
  assert.equal(name.disabled, true);
});

test('PK jump style is only shown with jumping on and saves the choice for the next fight', async () => {
  const snap = await snapshotWith({ phase: 'off' });
  snap.settings.targetMode = 'all';
  const session = fakeSession(snap);
  const saves = [], starts = [];
  session.saveSettings = async settings => saves.push(settings.pkJumpStyle);
  session.start = async settings => starts.push(settings.pkJumpStyle);
  const { byId, copy } = await mount(session);
  const style = byId('training-pk-jump-style');
  const row = byId('training-pk-jump-style-row');
  const toggle = byId('training-jump');
  const settings = byId('training-players');
  assert.equal(style.value, 'around');
  assert.equal(row.hidden, true);
  toggle.checked = true;
  settings.dispatchEvent({ type: 'change' });
  assert.equal(row.hidden, false);
  style.value = 'retreat';
  settings.dispatchEvent({ type: 'change' });
  assert.equal(saves.at(-1), 'retreat');
  assert.match(copy(), /Người chơi: Lùi giữ tầm/);
  byId('start-training').click();
  assert.deepEqual(starts, ['retreat']);
  session.reply({ phase: 'on' });
  assert.equal(style.disabled, true);
});

test('the walk between shots offers three choices, saves and starts the chosen one, and needs one-shot farming in an area', async () => {
  const snap = await snapshotWith({ phase: 'off' });
  const session = fakeSession(snap);
  const saves = [], starts = [];
  session.saveSettings = async settings => saves.push(settings.oneShotWalk);
  session.start = async settings => starts.push(settings.oneShotWalk);
  const { byId, copy } = await mount(session);
  const walk = byId('training-one-shot-walk');
  const settings = byId('training-players');
  const change = () => settings.dispatchEvent({ type: 'change' });
  assert.equal(walk.value, 'loop');
  assert.doesNotMatch(copy(), /Cách đánh:[^\n]*Tới quái/);
  walk.value = 'nearest';
  change();
  assert.equal(saves.at(-1), 'nearest');
  assert.ok(byId('set-fight-sum').children[0].children.some(part => part.textContent === 'Tới quái gần nhất'));
  walk.value = 'nearestArea';
  change();
  assert.equal(saves.at(-1), 'nearestArea');
  assert.ok(byId('set-fight-sum').children[0].children.some(part => part.textContent === 'Diện rộng trước'));
  byId('training-one-shot').checked = false;
  change();
  assert.equal(walk.disabled, true);
  byId('training-one-shot').checked = true;
  byId('training-whole-map').checked = true;
  change();
  assert.equal(walk.disabled, true);
  byId('training-whole-map').checked = false;
  change();
  assert.equal(walk.disabled, false);
  byId('start-training').click();
  assert.deepEqual(starts, ['nearestArea']);
  session.reply({ phase: 'on' });
  assert.equal(walk.disabled, true);
});

test('each Cài đặt section header names what inside it is on, marks spending, and says Tắt otherwise', async () => {
  const snap = await snapshotWith({ phase: 'off' });
  Object.assign(snap.settings, { revive: true, walkBack: false, repair: true, expPill: false, repairStone: false });
  snap.settings.bossHunt = { enabled: true, names: [] };
  const session = fakeSession(snap);
  const { byId, copy } = await mount(session);
  const parts = section => byId(`set-${section}-sum`).children[0]?.children.map(part => [part.textContent, part.className === 'strong']);
  // Săn Boss thế giới with no boss chosen does nothing, so it doesn't count as on, and its checklist shows.
  assert.deepEqual(parts('outings'), [['Sửa đồ', true]]);
  assert.equal(byId('set-outings-ico').getAttribute('data-on'), '');
  assert.equal(byId('training-boss-picker').hidden, false);
  assert.equal(byId('set-items-sum').textContent, 'Tắt');
  assert.equal(byId('set-items-sum').getAttribute('data-off'), '');
  assert.equal(byId('set-items-ico').getAttribute('data-on'), null);
  assert.deepEqual(parts('loot'), [['Mọi loại vật phẩm', false]]);

  // A change in a Cài đặt section is heard there, as one on Luyện is heard on Luyện.
  byId('training-exp-pill').checked = true;
  byId('training-boss-hunt').checked = false;
  byId('settings-train').dispatchEvent({ type: 'change' });
  assert.deepEqual(parts('items'), [['Kinh Nghiệm Đơn x2', true]]);
  assert.equal(byId('set-items-sum').getAttribute('data-off'), null);
  assert.equal(byId('set-items-ico').getAttribute('data-on'), '');
  assert.equal(byId('training-boss-picker').hidden, true);
  // The copied log lists the same groups by name, Khi chết included.
  assert.match(copy(), /Khi chết: Hồi sinh\nDùng đồ: Kinh Nghiệm Đơn x2\nChuyến phụ: Sửa đồ/);
});

test('the Luyện sections of Cài đặt say they are locked only while Tự Đánh runs', async () => {
  const session = fakeSession(await snapshotWith({ phase: 'off' }));
  const { byId } = await mount(session);
  assert.equal(byId('settings-train').getAttribute('data-locked'), null);
  session.reply({ phase: 'on' });
  assert.equal(byId('settings-train').getAttribute('data-locked'), '');
  assert.equal(byId('training-exp-pill').disabled, true);
  session.reply({ phase: 'off' });
  assert.equal(byId('settings-train').getAttribute('data-locked'), null);
});

test('Đang áp dụng repeats each section summary on Luyện and says it is locked while Tự Đánh runs', async () => {
  const snap = await snapshotWith({ phase: 'off' });
  Object.assign(snap.settings, { repair: true });
  const session = fakeSession(snap);
  const lines = {};
  const { byId } = await mount(session, document => {
    for (const id of ['fight', 'loot', 'items', 'outings']) lines[id] = document.createElement('span');
    document.querySelectorAll = selector => {
      const id = /^\[data-sum="set-(\w+)-sum"\]$/.exec(selector)?.[1];
      return lines[id] ? [lines[id]] : [];
    };
  });
  assert.equal(lines.outings.textContent, 'Sửa đồ');
  assert.equal(lines.outings.getAttribute('data-off'), null);
  assert.equal(lines.items.textContent, 'Tắt');
  assert.equal(lines.items.getAttribute('data-off'), '');
  byId('training-exp-pill').checked = true;
  byId('settings-train').dispatchEvent({ type: 'change' });
  assert.equal(lines.items.textContent, 'Kinh Nghiệm Đơn x2');
  assert.equal(byId('set-items-sum').textContent, 'Kinh Nghiệm Đơn x2');

  assert.equal(byId('training-applied-note').textContent, 'Bấm một dòng để đổi');
  session.reply({ phase: 'on' });
  assert.equal(byId('training-applied-note').textContent, 'Khóa khi đang chạy');
});

test('while Tự Đánh runs, Đang áp dụng shows the hidden Mục tiêu, Phạm vi, and Người chơi', async () => {
  const snap = await snapshotWith({ phase: 'off' });
  Object.assign(snap.settings, { targetMode: 'players', range: 12, playerRange: 30 });
  const session = fakeSession(snap);
  const labels = { monsters: 'Chỉ đánh quái', players: 'Ưu tiên người chơi' };
  const { byId } = await mount(session, document => {
    const target = document.getElementById('training-target-mode');
    Object.defineProperty(target, 'selectedOptions', { get: () => [{ textContent: labels[target.value], dataset: {} }] });
  });
  const lines = ['target', 'range', 'players'].map(id => byId(`training-applied-${id}`));
  const lineHidden = () => lines.map(line => line.hidden);
  assert.deepEqual(lineHidden(), [true, true, true], 'the quick choices show them while stopped');
  session.reply({ phase: 'on' });
  assert.deepEqual(lineHidden(), [false, false, true], 'Người chơi shows only when something in it is on');
  assert.equal(byId('training-target-sum').textContent, 'Ưu tiên người chơi');
  assert.equal(byId('training-target-sum').children[0].children[0].className, 'strong', 'hitting players stands out');
  assert.equal(byId('training-range-sum').textContent, '12 ôngười chơi 30 ô');
  session.reply({ phase: 'off' });
  byId('training-target-mode').value = 'monsters';
  byId('training-intercept-name').value = 'Tên Một';
  byId('training-quick').dispatchEvent({ type: 'change' });
  session.reply({ phase: 'on' });
  assert.deepEqual(lineHidden(), [false, false, false]);
  assert.equal(byId('training-target-sum').textContent, 'Chỉ đánh quái');
  assert.equal(byId('training-range-sum').textContent, '12 ô');
  assert.equal(byId('training-players-sum').textContent, 'Chặn Tên Một');
  session.reply({ phase: 'off' });
  assert.deepEqual(lineHidden(), [true, true, true]);
});

test('while Tự Đánh runs, Luyện hides its quick choices and Người chơi and shows the live box with the status', async () => {
  const session = fakeSession(await snapshotWith({ phase: 'off' }));
  const { byId } = await mount(session);
  assert.equal(byId('training-quick').hidden, false);
  assert.equal(byId('training-players').hidden, false);
  assert.equal(byId('training-live').getAttribute('data-running'), null);
  assert.equal(byId('training-dock-note').textContent, 'Tắt Tự Đánh của game trước khi bắt đầu.');
  session.reply({ phase: 'on', message: 'Đang tìm quái…' });
  assert.equal(byId('training-quick').hidden, true);
  assert.equal(byId('training-players').hidden, true);
  assert.equal(byId('training-live').getAttribute('data-running'), '');
  assert.equal(byId('training-status').hidden, false);
  assert.equal(byId('training-status').textContent, 'Đang tìm quái…');
  assert.equal(byId('training-dock-note').hidden, true);
  session.reply({ phase: 'off', message: 'Đã dừng.' });
  assert.equal(byId('training-quick').hidden, false);
  assert.equal(byId('training-live').getAttribute('data-running'), null);
  assert.equal(byId('training-dock-note').hidden, false);
});

test('another routine holding the character disables Bắt đầu and is named under it', async () => {
  const session = fakeSession(await snapshotWith({ phase: 'off' }));
  let other = false;
  const { panel, byId } = await mount(session, () => {}, { otherBusy: () => other, holder: () => (other ? 'Thích Khách' : null) });
  assert.equal(byId('start-training').disabled, false);
  other = true;
  panel.sync();
  assert.equal(byId('start-training').disabled, true);
  assert.equal(byId('training-dock-note').textContent, 'Chờ Thích Khách dừng');
  other = false;
  panel.sync();
  assert.equal(byId('training-dock-note').textContent, 'Tắt Tự Đánh của game trước khi bắt đầu.');
});

test('an outing keeps Stop visible while combat is paused and reports its result', async () => {
  const session = fakeSession(await snapshotWith({}));
  const { byId } = await mount(session);
  assert.equal(byId('training-potion-editor').hidden, true);
  session.reply({ phase: 'off' }, { active: true, message: 'Đang đi sửa đồ…' });
  assert.equal(byId('training-status').hidden, false);
  assert.equal(byId('training-status').textContent, 'Chuyến phụ: Đang đi sửa đồ…');
  assert.equal(byId('stop-training').hidden, false);
  assert.equal(byId('start-training').hidden, true);
  assert.equal(byId('training-repair').disabled, true);
  assert.equal(byId('training-repair-stone').disabled, true);

  session.reply({ phase: 'on' }, { active: false, message: 'Đã sửa đồ (100 đồng).' });
  assert.equal(byId('training-status').textContent, 'Chuyến phụ: Đã sửa đồ (100 đồng).');
});

test('adding and removing saved spots updates the list and unlocks rotation only with two spots', async () => {
  const session = fakeSession(await snapshotWith({ phase: 'off' }));
  const first = { origin: 'http://localhost:3100', characterId: 3, sceneId: 1, sceneName: 'Bãi 1', tx: 11, ty: 12 };
  const second = { ...first, sceneId: 2, sceneName: 'Bãi 2' };
  const spots = [first, first, second];
  const saves = [];
  session.readCurrentSpot = async () => ({ spot: spots.shift() });
  session.saveSettings = async settings => { saves.push(settings); };
  const { byId } = await mount(session);
  const toggle = byId('training-spot-rotation');
  const list = byId('training-spots');
  const add = async () => {
    byId('training-add-spot').click();
    await new Promise(resolve => setImmediate(resolve));
  };
  assert.equal(toggle.disabled, true);
  await add();
  assert.equal(toggle.disabled, true);
  assert.equal(list.children[0].children[0].textContent.trim(), 'Bãi 1 (11, 12)');
  await add();
  assert.equal(list.children.length, 1, 'a duplicate tile is not saved');
  await add();
  assert.equal(toggle.disabled, false);
  assert.deepEqual(saves.at(-1).spots, [first, second]);
  toggle.checked = true;
  list.children[0].children[1].click();
  assert.equal(toggle.disabled, true);
  assert.equal(toggle.checked, false);
  assert.deepEqual(saves.at(-1).spots, [second]);
});

test('a collapsed log keeps the latest entries, so it copies and opens with them, for the account shown', async () => {
  const session = fakeSession(await snapshotWith({ events: [event('Bắt đầu', 0)] }));
  const { panel, byId, rows, openLog, copy } = await mount(session);
  assert.equal(byId('training-log').hidden, false);
  for (let count = 1; count <= 3; count++) session.reply({ events: [event('Bắt đầu', 0), event('Hết máu', 4, count)] });
  assert.equal(byId('training-events').children.length, 0, 'no rows built while collapsed');
  assert.equal(byId('training-latest').textContent, 'Hết máu (×3)');
  assert.equal(byId('training-note-count').textContent, '2 ghi chú');
  assert.match(copy(), /Bắt đầu\n.*Hết máu \(×3\)$/);

  openLog();
  assert.deepEqual(rows(), [
    { at: new Date(AT + 4000).toISOString(), text: 'Hết máu (×3)' },
    { at: new Date(AT).toISOString(), text: 'Bắt đầu' },
  ]);

  // Another account: its own entries, collapsed, and nothing of the first one, even from a late update.
  const other = fakeSession(await snapshotWith({ events: [event('Tài khoản B', 9)] }));
  panel.show(other);
  session.reply({ events: [event('Muộn', 10)] });
  assert.equal(byId('training-log').open, false);
  assert.equal(byId('training-latest').textContent, 'Tài khoản B');
  assert.equal(byId('training-note-count').textContent, '1 ghi chú');
  const report = copy();
  assert.match(report, /Tài khoản B$/);
  assert.doesNotMatch(report, /Hết máu|Muộn/);
  other.reply({ events: [event('Tài khoản B', 9), event('Mới', 11)] });
  openLog();
  assert.deepEqual(rows().map(({ text }) => text), ['Mới', 'Tài khoản B']);
});
