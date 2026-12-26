// The Tự PK controls on a fake DOM: settings load, save on each valid change, lock while running or while another
// routine runs, and the Nhật ký shows the run's notes like Tự Đánh's.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument } = require('../fake-dom.js');

const load = import('../../extension/side-panel/pk-panel.mjs');
const settingsLoad = import('../../extension/side-panel/pk-settings.mjs');

const AT = Date.UTC(2026, 11, 21, 10, 0, 0);
const event = (text, seconds, count = 1) => ({ at: AT + seconds * 1000, text, count });

// A Tự PK session: each update is a fresh copy, as the session host sends.
async function fakeSession(patch = {}) {
  const { normalizePkSettings } = await settingsLoad;
  const listeners = new Set();
  let snap = { phase: 'off', message: '', casts: 0, events: [], stats: null, settings: normalizePkSettings(), ...patch };
  const session = {
    saves: [],
    starts: 0,
    stops: 0,
    snapshot: () => snap,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    reply(change = {}) {
      snap = { ...structuredClone(snap), ...change };
      for (const listener of listeners) listener(snap);
    },
    busy: () => snap.phase !== 'off',
    async saveSettings(settings) {
      session.saves.push(settings);
      session.reply({ settings: normalizePkSettings(settings) });
    },
    async start() {
      session.starts++;
      session.reply({ phase: 'on', message: 'Đang đánh…' });
    },
    async stop() {
      session.stops++;
      session.reply({ phase: 'off', message: 'Đã dừng Tự Đánh.' });
    },
  };
  return session;
}

async function mount(session, { otherBusy = () => false, holder = () => null } = {}) {
  const { mountPkPanel } = await load;
  const document = createDocument();
  const byId = id => document.getElementById(id);
  const options = [['guild', 'Chừa bang hội'], ['party', 'Chừa tổ đội'], ['spouse', 'Chừa phu thê']].map(([value, label]) => {
    const option = document.createElement('input');
    option.value = value;
    option.setAttribute('aria-label', label);
    return option;
  });
  byId('pk-spare').querySelectorAll = () => options;
  const copied = [];
  const panel = mountPkPanel({
    document, session, otherBusy, holder,
    api: { runtime: { getManifest: () => ({ version: '1.2.3' }) } },
    clipboard: { writeText: async (text) => { copied.push(text); } },
    onChange: () => {},
  });
  const change = () => byId('pk-players').dispatchEvent({ type: 'change' });
  // The names in a list, as its chips show them, and typing into its box.
  const names = id => byId(`${id}-list`).children.map(chip => chip.textContent);
  const type = (id, text) => {
    byId(id).value = text;
    byId(id).dispatchEvent({ type: 'change' });
    change();
  };
  const copy = async () => {
    byId('copy-pk-log').click();
    await new Promise(resolve => setImmediate(resolve));
    return copied.at(-1);
  };
  return { panel, byId, options, change, names, type, copy };
}

test('the saved settings load, each change saves them all, and Bắt đầu starts the session', async () => {
  const session = await fakeSession({
    settings: { mouseMove: false, wholeMap: false, range: 12, jumpToPlayers: true, pkJumpStyle: 'retreat', spare: { guild: true, party: false, spouse: false, names: ['Bạn', 'Bè'] }, enemies: { names: ['Địch'], guilds: ['Bang A', 'Bang B'] }, switchTargets: true, tabKey: true },
  });
  const { byId, options, change, names, type } = await mount(session);
  assert.equal(byId('pk-whole-map').checked, false);
  assert.equal(byId('pk-range-stepper').hidden, false);
  assert.equal(byId('pk-range').value, 12);
  assert.equal(byId('pk-jump').value, 'retreat');
  assert.deepEqual(options.map(option => option.checked), [true, false, false]);
  assert.deepEqual(names('pk-spare-names'), ['Bạn', 'Bè']);
  assert.deepEqual(names('pk-enemy-names'), ['Địch']);
  assert.deepEqual(names('pk-enemy-guilds'), ['BangBang A', 'BangBang B'], 'a guild says it is one');
  assert.equal(byId('pk-switch-targets').checked, true);
  assert.equal(byId('pk-tab-key').checked, true);
  assert.equal(byId('pk-start-key').hidden, false, 'the button names the key that presses it');
  assert.equal(byId('start-pk').disabled, false);

  byId('pk-whole-map').checked = true;
  byId('pk-jump').value = 'off';
  options[1].checked = true;
  type('pk-spare-names', ' Ba, Bạn ');
  type('pk-enemy-names', ' Năm,Sáu, Năm ');
  byId('pk-enemy-guilds-list').children[0].click();
  byId('pk-switch-targets').checked = false;
  change();
  assert.deepEqual(session.saves.at(-1), {
    mouseMove: false, wholeMap: true, range: 12, jumpToPlayers: false, pkJumpStyle: 'retreat', spare: { guild: true, party: true, spouse: false, names: ['Bạn', 'Bè', 'Ba'] },
    enemies: { names: ['Địch', 'Năm', 'Sáu'], guilds: ['Bang B'] }, switchTargets: false, tabKey: true,
  });
  assert.equal(byId('pk-range-stepper').hidden, true);

  // A number still being typed isn't saved.
  const saved = session.saves.length;
  byId('pk-range').validity = { valid: false };
  byId('pk-quick').dispatchEvent({ type: 'input' });
  assert.equal(session.saves.length, saved);
  byId('pk-range').validity = { valid: true };

  byId('start-pk').click();
  assert.equal(session.starts, 1);
});

test('Di chuyển bằng chuột hides the area, keeps its saved choices, and starts past an unfinished range', async () => {
  const session = await fakeSession({
    settings: { mouseMove: false, wholeMap: false, range: 12, jumpToPlayers: true, pkJumpStyle: 'retreat', spare: { guild: false, party: true, spouse: false, names: [] }, enemies: { names: [], guilds: [] }, switchTargets: false },
  });
  const { panel, byId, copy } = await mount(session);
  const range = byId('pk-range');
  Object.defineProperty(range, 'validity', { get: () => ({ valid: Number(range.value) >= 1 && Number(range.value) <= 100 }) });
  range.value = '';
  byId('pk-quick').dispatchEvent({ type: 'input' });
  byId('start-pk').click();
  assert.equal(session.starts, 0, 'an unfinished range in sight still holds Bắt đầu');

  byId('pk-mouse-move').checked = true;
  byId('pk-quick').dispatchEvent({ type: 'change' });
  assert.equal(byId('pk-area-row').hidden, true);
  assert.equal(byId('pk-jump').value, 'retreat', 'Liên Đấu 3vs3 and Thích Khách still use the jump settings');
  const { mouseMove, wholeMap, range: savedRange, jumpToPlayers } = session.saves.at(-1);
  assert.deepEqual({ mouseMove, wholeMap, savedRange, jumpToPlayers }, { mouseMove: true, wholeMap: false, savedRange: 12, jumpToPlayers: true });
  session.reply({ events: [event('Đánh Kẻ Thù', 3)] });
  assert.match(await copy(), /Phạm vi: Di chuyển bằng chuột\nNgười chơi: Chừa tổ đội\n/);
  byId('start-pk').click();
  assert.equal(session.starts, 1);
  await session.stop();

  byId('pk-mouse-move').checked = false;
  byId('pk-quick').dispatchEvent({ type: 'change' });
  assert.equal(byId('pk-area-row').hidden, false);
  assert.equal(byId('pk-range-stepper').hidden, false);
  assert.equal(range.value, 12);

  byId('pk-mouse-move').checked = true;
  panel.show(await fakeSession({ settings: null }));
  assert.equal(byId('pk-mouse-move').checked, false, 'nothing carries over to another account');
});

test('the settings lock while Tự PK runs, Dừng stops it, and the status line says what it does', async () => {
  const session = await fakeSession();
  const { byId, options } = await mount(session);
  const controls = () => [byId('pk-mouse-move'), byId('pk-whole-map'), byId('pk-range'), byId('pk-jump'), byId('pk-enemy-names'), byId('pk-enemy-guilds'), byId('pk-spare-names'), byId('pk-switch-targets'), ...options];
  assert.ok(controls().every(control => !control.disabled));
  assert.equal(byId('stop-pk').hidden, true);
  assert.equal(byId('pk-dock-note').hidden, true);
  byId('start-pk').click();
  assert.ok(controls().every(control => control.disabled));
  assert.equal(byId('pk-quick').hidden, true, 'the quick choices hide while Tự PK runs');
  assert.equal(byId('pk-players').hidden, true);
  assert.equal(byId('pk-live').getAttribute('data-running'), '');
  assert.equal(byId('pk-dock-note').hidden, true);
  assert.equal(byId('start-pk').hidden, true);
  assert.equal(byId('stop-pk').hidden, false);
  assert.equal(byId('pk-status').hidden, false);
  assert.equal(byId('pk-status').textContent, 'Đang đánh…');
  session.reply({ message: 'Đang quét bản đồ tìm người chơi…' });
  assert.equal(byId('pk-status').textContent, 'Đang quét bản đồ tìm người chơi…');
  session.reply({ phase: 'stopping', message: 'Đang dừng…' });
  assert.equal(byId('stop-pk').disabled, true);
  assert.equal(byId('pk-state').hidden, false);
  session.reply({ phase: 'on', message: 'Đang đánh…' });
  byId('stop-pk').click();
  assert.equal(session.stops, 1);
  assert.ok(controls().every(control => !control.disabled));
  assert.equal(byId('pk-quick').hidden, false);
  assert.equal(byId('pk-players').hidden, false);
  assert.equal(byId('pk-live').getAttribute('data-running'), null);
  assert.equal(byId('pk-status').hidden, false);
  assert.equal(byId('pk-status').textContent, 'Đã dừng Tự Đánh.');
});

test('another running routine locks Tự PK and is named; settings unread keep Bắt đầu off', async () => {
  const session = await fakeSession({ settings: null });
  let other = false;
  const { panel, byId } = await mount(session, { otherBusy: () => other, holder: () => (other ? 'Tự Đánh' : null) });
  assert.equal(byId('start-pk').disabled, true);
  session.reply({ settings: { wholeMap: true, range: 20, jumpToPlayers: false, pkJumpStyle: 'around', spare: { guild: false, party: true, spouse: false, names: [] }, enemies: { names: [], guilds: [] }, switchTargets: false } });
  assert.equal(byId('start-pk').disabled, false);
  other = true;
  panel.sync();
  assert.equal(byId('start-pk').disabled, true);
  assert.equal(byId('pk-whole-map').disabled, true);
  assert.equal(byId('pk-dock-note').hidden, false);
  assert.equal(byId('pk-dock-note').textContent, 'Chờ Tự Đánh dừng');
  byId('start-pk').click();
  assert.equal(session.starts, 0);
  other = false;
  panel.sync();
  assert.equal(byId('pk-dock-note').hidden, true);
});

test('the Nhật ký shows the run\'s notes, copies them with the settings, and starts over for another account', async () => {
  const session = await fakeSession({ phase: 'on', events: [{ ...event('Bắt đầu', 0), session: true }] });
  const { panel, byId, copy } = await mount(session);
  assert.equal(byId('pk-log').hidden, true, 'nothing noted besides the start');
  session.reply({ events: [{ ...event('Bắt đầu', 0), session: true }, event('Đánh Kẻ Thù', 3, 2)] });
  assert.equal(byId('pk-log').hidden, false);
  assert.equal(byId('pk-latest').textContent, 'Đánh Kẻ Thù (×2)');
  assert.equal(byId('pk-note-count').textContent, '1');
  const report = await copy();
  assert.match(report, /^Auto MCT 1\.2\.3 · tiện ích Chrome/);
  assert.match(report, /Phạm vi: Toàn bản đồ\nNgười chơi: Chừa tổ đội/);
  assert.match(report, /Đánh Kẻ Thù \(×2\)$/);
  assert.equal(byId('copy-pk-status').textContent, 'Đã sao chép.');
  byId('pk-log').open = true;
  byId('pk-log').dispatchEvent({ type: 'toggle' });
  assert.equal(byId('pk-events').children.length, 2);

  const other = await fakeSession({ events: [event('Tài khoản B', 9)] });
  panel.show(other);
  session.reply({ events: [event('Muộn', 10)] });
  assert.equal(byId('pk-log').open, false);
  assert.equal(byId('copy-pk-status').textContent, '');
  assert.equal(byId('pk-latest').textContent, 'Tài khoản B');
  assert.doesNotMatch(await copy(), /Kẻ Thù|Muộn/);
});

test('the copied log says when enemies are listed, without their names, and the lists don’t carry over to another account', async () => {
  const session = await fakeSession({ events: [event('Bắt đầu đánh', 3)] });
  const { panel, names, type, byId, copy } = await mount(session);
  assert.match(await copy(), /\nNgười chơi: Chừa tổ đội\n/);
  for (const id of ['pk-enemy-names', 'pk-enemy-guilds']) {
    type(id, 'Bí Mật');
    const report = await copy();
    assert.match(report, /\nNgười chơi: Kẻ thù, Chừa tổ đội\n/, id);
    assert.doesNotMatch(report, /Bí Mật/, id);
    byId(`${id}-list`).children[0].click();
  }
  type('pk-enemy-names', 'Bí Mật');
  type('pk-enemy-guilds', 'Bí Mật');
  byId('pk-enemy-names').value = 'Đang gõ';
  panel.show(await fakeSession({ settings: null }));
  assert.deepEqual([names('pk-enemy-names'), names('pk-enemy-guilds')], [[], []]);
  assert.equal(byId('pk-enemy-names').value, '');
});

test('the copied log says when Đổi mục tiêu liên tục is on, and it doesn’t carry over to another account', async () => {
  const session = await fakeSession({ events: [event('Bắt đầu đánh', 3)] });
  const { panel, byId, change, copy } = await mount(session);
  byId('pk-switch-targets').checked = true;
  change();
  assert.match(await copy(), /\nNgười chơi: Chừa tổ đội, Đổi mục tiêu\n/);
  assert.equal(session.saves.at(-1).switchTargets, true);
  panel.show(await fakeSession({ settings: null }));
  assert.equal(byId('pk-switch-targets').checked, false);
});

test('the plain stopped message goes after a few seconds, and any other stays', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const session = await fakeSession({ phase: 'on', message: 'Đang đánh…' });
  const { byId, copy } = await mount(session);
  const status = byId('pk-status');
  byId('stop-pk').focus();
  session.reply({ phase: 'off', message: 'Đã dừng. Chiêu đã xếp hàng có thể vẫn ra.', events: [event('Đánh Kẻ Thù', 3)] });
  assert.equal(status.hidden, false);
  assert.equal(status.ownerDocument.activeElement, status);
  t.mock.timers.tick(8_000);
  assert.equal(status.hidden, true);
  assert.equal(status.ownerDocument.activeElement, byId('start-pk'), 'the focus goes on to Bắt đầu');
  session.reply();
  assert.equal(status.hidden, true, 'a later update does not bring it back');
  assert.match(await copy(), /Trạng thái: Đã dừng\./);
  session.reply({ phase: 'on', message: 'Đang đánh…' });
  assert.equal(status.hidden, false);
  session.reply({ phase: 'off', message: 'Nhân vật đã chết.' });
  t.mock.timers.tick(60_000);
  assert.equal(status.hidden, false);
});

test('Nhảy khi PK turned off and saved keeps the style picked before', async () => {
  const session = await fakeSession();
  const { byId, change } = await mount(session);
  assert.equal(byId('pk-jump').value, 'off');
  const picks = ['retreat', 'off'].map((value) => {
    byId('pk-jump').value = value;
    change();
    const { jumpToPlayers, pkJumpStyle } = session.saves.at(-1);
    return [jumpToPlayers, pkJumpStyle];
  });
  assert.deepEqual(picks, [[true, 'retreat'], [false, 'retreat']]);
});
