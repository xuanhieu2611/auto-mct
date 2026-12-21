import test from 'node:test';
import assert from 'node:assert/strict';
import { dungeonEntryPage } from '../../extension/game/dungeon-entry-page.mjs';
import { townDungeonEntry } from '../../extension/routines/dungeon-entry.mjs';

test('town entry is limited to the configured dungeons, mode Thường and difficulty Sơ', () => {
  for (const [id, scene, level] of [['lien-tram', 20032, 15], ['thien-quan', 20038, 20], ['doanh-trai', 20060, 25], ['luong-nghi', 20176, 35], ['me-cung', 20033, 40], ['van-thu', 20195, 50]]) {
    const entry = townDungeonEntry(id, 20002);
    assert.deepEqual([entry.npcId, entry.dungeonSceneId, entry.level, entry.mode, entry.difficulty], [1656, scene, level, 1, 0]);
    assert.equal(townDungeonEntry(id, scene), null);
  }
  assert.equal(townDungeonEntry('unknown', 20002), null);
  const ordered = townDungeonEntry('phu-tu', 20002);
  assert.deepEqual([ordered.rowName, ordered.dungeonSceneId, ordered.level, ordered.group, ordered.arrivalName],
    ['Phu Tử Trận', 20175, 30, 'Hỗn hợp', 'Phu Tử Trận']);
  assert.equal(townDungeonEntry('phu-tu', 20175), null);
});

// `count` is the row's attempts, `locked` leaves the row out once the list shows only what can be entered, `level` is
// the character's, and `lastCount` the count an earlier pass of the same queue entry read.
function pageFixture(t, id = 'doanh-trai', { count = '0/2lần', locked = false, level = 89, lastCount,
  rowLevel, rowGroup, cost = false, duplicate = false } = {}) {
  const entry = { ...townDungeonEntry(id, 20002), ...(lastCount !== undefined && { lastCount }) };
  const origin = 'https://h5.mongchiton.vn';
  const node = (textContent = '', { button = false, click = () => {} } = {}) => {
    const classes = new Set();
    const queries = new Map();
    return { textContent, tagName: button ? 'BUTTON' : 'DIV', click, classes, queries,
      getClientRects: () => [1], classList: { contains: name => classes.has(name) },
      querySelectorAll: selector => queries.get(selector) ?? [], querySelector: selector => queries.get(selector)?.[0] };
  };
  const doc = Object.assign(node(), {
    documentElement: node(), visibilityState: 'visible',
  });
  const panel = node();
  const row = node('', { button: true, click: () => row.classes.add('is-selected') });
  const add = (root, selector, child) => root.queries.set(selector, [child]);
  add(row, '.pb-col-name', { firstChild: node(entry.rowName ?? 'Tên do máy chủ gửi') });
  add(row, '.pb-col-level', node(`${rowLevel ?? entry.level}cấp`));
  add(row, '.pb-col-team', node(rowGroup ?? entry.group ?? 'Đơn'));
  add(row, '.pb-col-count', node(count));
  row.children = [...row.queries.values()].flat();
  if (cost) row.children.push(node('1 Hoa Hồng'));
  panel.queries.set('.pb-row', duplicate ? [row, row] : [row]);
  add(panel, '.pb-check', node('', { button: true, click: () => {
    add(panel, '.pb-check.is-on', node());
    if (locked) panel.queries.set('.pb-row', []);
  } }));
  add(panel, '.pb-close', node('', { button: true, click: () => doc.queries.delete('.pb-list-win') }));
  const mode = node('Thường');
  add(panel, '.pb-mode-value:not(.pb-muc-value)', mode);
  const difficulty = node('Khó');
  add(panel, '.pb-muc-value', difficulty);
  add(panel, '.pb-muc-btn', node('', { button: true, click: () => {
    add(panel, '.pb-muc-menu', node());
    add(panel, '.pb-muc-item[data-muc="0"]', node('Sơ', { button: true, click: () => {
      difficulty.textContent = 'Sơ';
      panel.queries.delete('.pb-muc-menu');
    } }));
  } }));
  let submissions = 0;
  add(panel, '.pb-enter-btn', node('Vào', { button: true, click: () => submissions++ }));
  const npc = { kind: 2, cfgId: 1656, tx: 4, ty: 5 };
  const scene = { main: { tx: 6, ty: 6 }, info: { id: 20002 }, chars: new Map([[0xc0000000 + 1656, npc]]) };
  const listeners = new Map();
  const bus = { on: (name, fn) => listeners.set(name, fn), off: name => listeners.delete(name), emit(name, event) {
    if (name === 'npc:function') {
      assert.equal(event.func, 16);
      event.handled = true;
      add(doc, '.pb-list-win', panel);
    } else listeners.get(name)?.(event);
  } };
  const game = { self: { id: 42 }, canAct: true, attr: { level }, interact(actor) {
    assert.equal(actor, npc);
    bus.emit('npc:menu-open', { npcId: 1656, menu: { funcs: [{ id: 16, name: 'Phó bản' }] } });
  } };
  const globals = { window: { vlcm: { game, scene, bus, socket: { open: true } } }, location: { origin, pathname: '/choi/' },
    document: doc, getComputedStyle: () => ({ visibility: 'visible' }) };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const command = name => dungeonEntryPage(name, origin, 42, 'fixture', entry);
  t.after(() => {
    command('stop');
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return {
    command, mode, scene, showPartyPrompt: () => add(doc, '.pb-ask', node()), submissions: () => submissions,
    showPrompt: () => add(doc, '.pb-alert, .pb-ask, .pb-lenh', node('Một hộp thoại không mong đợi')),
    listOpen: () => doc.queries.has('.pb-list-win'),
  };
}

test('native list entry without a build check selects Sơ, clicks Vào once, and verifies floor 1', t => {
  const { command, scene, submissions } = pageFixture(t);
  for (const name of ['start', 'status', 'status', 'status', 'status']) assert.equal(command(name).active, true);
  assert.equal(submissions(), 1);
  scene.info.id = 20060;
  assert.equal(command('status').arrived, true);
});

test('Phu Tử Trận enters through its matched row and verifies scene 20175', t => {
  const { command, scene, submissions } = pageFixture(t, 'phu-tu');
  for (const name of ['start', 'status', 'status', 'status', 'status']) assert.equal(command(name).active, true);
  assert.equal(submissions(), 1);
  scene.info.id = 20175;
  assert.equal(command('status').arrived, true);
});

test('Vạn Thú matches the unique level-50 row by level and verifies arrival', t => {
  const { command, scene, submissions } = pageFixture(t, 'van-thu');
  for (const name of ['start', 'status', 'status', 'status']) assert.equal(command(name).active, true);
  assert.equal(submissions(), 1);
  scene.info.id = 20195;
  assert.equal(command('status').arrived, true);
});

test('Vạn Thú stops for a party row, a cost field, a missing row, or an ambiguous match', async t => {
  for (const [label, options] of Object.entries({ party: { rowGroup: 'Tổ đội' }, cost: { cost: true },
    missing: { rowLevel: 60 }, duplicate: { duplicate: true } })) await t.test(label, fixture => {
    fixture.mock.timers.enable({ apis: ['Date'] });
    const { command, submissions } = pageFixture(fixture, 'van-thu', options);
    assert.equal(command('start').active, true);
    assert.equal(command('status').active, true);
    let status = command('status');
    if (status.active) {
      fixture.mock.timers.tick(6000);
      status = command('status');
    }
    assert.equal(status.active, false);
    assert.equal(status.skipped, undefined);
    assert.equal(submissions(), 0);
  });
});

test('Vạn Thú never answers an unexpected entry prompt', t => {
  const { command, showPrompt, submissions, scene } = pageFixture(t, 'van-thu');
  for (const name of ['start', 'status', 'status', 'status']) assert.equal(command(name).active, true);
  showPrompt();
  scene.info.id = 20195;
  assert.match(command('status').message, /đang hỏi xác nhận/);
  assert.equal(submissions(), 1);
});

test('Lưỡng Nghi waits for the party and verifies only the expected arrival', t => {
  const { command, scene, showPartyPrompt, submissions } = pageFixture(t, 'luong-nghi');
  for (const name of ['start', 'status', 'status', 'status']) assert.equal(command(name).active, true);
  showPartyPrompt();
  assert.match(command('status').message, /tổ đội tự xác nhận/);
  assert.equal(submissions(), 1);
  scene.info.id = 20176;
  assert.equal(command('status').arrived, true);
});

test('Liên Trảm submits the normal entry and rejects an unexpected arrival', t => {
  const { command, scene, submissions } = pageFixture(t, 'lien-tram');
  for (const name of ['start', 'status', 'status', 'status']) assert.equal(command(name).active, true);
  scene.info.id = 20060;
  assert.equal(command('status').arrived, false);
  assert.equal(submissions(), 1);
});

test('Thiên Quan submits the normal entry and verifies stage 1', t => {
  const { command, scene, submissions } = pageFixture(t, 'thien-quan');
  for (const name of ['start', 'status', 'status', 'status']) assert.equal(command(name).active, true);
  assert.equal(submissions(), 1);
  scene.info.id = 20038;
  assert.deepEqual(command('status'), { active: false, arrived: true, message: 'Đã vào Thiên Quan 1.', count: { used: 0, max: 2 } },
    'the arrival reports the count read before Vào');
});

test('native list entry does not submit after Stop or a change to ticket mode', async t => {
  for (const action of ['stop', 'mode']) await t.test(action, fixture => {
    const { command, mode, submissions } = pageFixture(fixture);
    for (const name of ['start', 'status', 'status']) assert.equal(command(name).active, true);
    if (action === 'stop') command('stop');
    else mode.textContent = 'PBản Lệnh';
    assert.equal(command('status').active, false);
    assert.equal(submissions(), 0);
  });
});

test('a phó bản with no attempt left, locked, or unreadable is skipped with the list closed and nothing submitted', async t => {
  for (const [name, options, message, extra = {}] of [
    ['used up', { count: '2/2lần' }, 'Doanh Trại 1 đã hết lượt (2/2 lần).', { count: { used: 2, max: 2 }, usedUp: true }],
    ['unreadable count', { count: '2 lần' }, 'Không đọc được số lượt Doanh Trại 1.'],
    ['locked', { locked: true }, 'Doanh Trại 1 không có trong danh sách có thể vào.'],
    ['a repeat whose count did not go up', { count: '1/3lần', lastCount: { used: 1, max: 3 } },
      'Số lượt Doanh Trại 1 là 1/3 lần, không tăng so với lần trước (1/3 lần). Không vào lại.', { count: { used: 1, max: 3 }, unchanged: true }],
    ['a repeat whose limit changed', { count: '2/4lần', lastCount: { used: 1, max: 3 } },
      'Số lượt Doanh Trại 1 là 2/4 lần, không tăng so với lần trước (1/3 lần). Không vào lại.', { count: { used: 2, max: 4 }, unchanged: true }],
  ]) await t.test(name, fixture => {
    const { command, listOpen, submissions } = pageFixture(fixture, 'doanh-trai', options);
    for (const step of ['start', 'status']) assert.equal(command(step).active, true);
    assert.equal(listOpen(), true);
    assert.deepEqual(command('status'), { active: false, arrived: false, skipped: true, message, ...extra });
    assert.equal(listOpen(), false, 'the list window is closed with its own close button');
    assert.equal(submissions(), 0);
  });
});

test('a character below the level is skipped before talking to Truyền Tống', t => {
  const { command, listOpen, submissions } = pageFixture(t, 'doanh-trai', { level: 24 });
  assert.deepEqual(command('start'), { active: false, arrived: false, skipped: true, message: 'Nhân vật chưa đủ cấp 25 để vào Doanh Trại 1.' });
  assert.equal(listOpen(), false);
  assert.equal(submissions(), 0);
});

test('a repeat enters once the count went up since the last pass', t => {
  const { command, scene, submissions } = pageFixture(t, 'doanh-trai', { count: '2/3lần', lastCount: { used: 1, max: 3 } });
  for (const name of ['start', 'status', 'status', 'status', 'status']) assert.equal(command(name).active, true);
  assert.equal(submissions(), 1);
  scene.info.id = 20060;
  assert.deepEqual(command('status').count, { used: 2, max: 3 });
});

test('a malformed last count is refused before talking to Truyền Tống', async t => {
  for (const lastCount of [{ used: 3, max: 3 }, { used: -1, max: 3 }, { used: '1', max: 3 }, 'yes']) await t.test(JSON.stringify(lastCount), fixture => {
    const { command, listOpen, submissions } = pageFixture(fixture, 'doanh-trai', { lastCount });
    assert.deepEqual(command('start'), { active: false, arrived: false, message: 'Yêu cầu vào phó bản không hợp lệ.' });
    assert.equal(listOpen(), false);
    assert.equal(submissions(), 0);
  });
});
