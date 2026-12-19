const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');

const origin = 'https://h5.mongchiton.vn';
const plain = value => JSON.parse(JSON.stringify(value));
const settings = { sceneId: 20032, mapName: 'Khu Liên Trảm', gate: { tx: 133, ty: 17 }, exitSceneId: 20002, exitName: 'Tương Dương' };
const loadPage = import('../../extension/game/leave-page.mjs');

function fixture(leavePage, { at = [133, 17], hud = 'BOSS: 8/8   Đã hạ: 1208/1208', sceneId = 20032, monsters = [], leave = settings } = {}) {
  let time = 1000;
  let tick = null;
  const clicks = [];
  const shown = () => [{}];
  const hudLine = { textContent: hud, getClientRects: shown };
  let dialogs = [];
  // A dialog as H5's alert builds it: the text, then a row of buttons.
  function dialog(text, labels = ['Xác nhận', 'Hủy bỏ'], visible = true) {
    const rects = () => (visible ? [{}] : []);
    const box = { textContent: text + labels.join(''), getClientRects: rects, parentElement: null };
    const row = { textContent: labels.join(''), getClientRects: rects, parentElement: box };
    const buttons = labels.map(label => ({ textContent: label, getClientRects: rects, parentElement: row, click: () => clicks.push(label) }));
    box.querySelectorAll = () => buttons;
    row.querySelectorAll = () => buttons;
    dialogs.push(...buttons);
  }
  const scene = { info: { id: sceneId }, main: { tx: at[0], ty: at[1] }, list: monsters };
  const client = { game: { self: { id: 3 }, loading: false }, scene };
  const document = {
    querySelectorAll: selector => (selector === '.pb-hud-line' ? [hudLine] : selector === 'button, [role="button"]' ? dialogs : []),
  };
  const invoke = runInNewContext(`(${leavePage.toString()})`, {
    window: { vlcm: client }, document, location: { origin, pathname: '/choi/' },
    getComputedStyle: () => ({ visibility: 'visible' }),
    performance: { now: () => time },
    setInterval: fn => { tick = fn; return 1; }, clearInterval: () => { tick = null; },
  });
  return {
    clicks, dialog, scene, client,
    setHud(text) { hudLine.textContent = text; },
    clearDialogs() { dialogs = []; },
    start: () => plain(invoke('start', origin, 3, 'leave', leave)),
    status: () => plain(invoke('status', origin, 3, 'leave')),
    step(ms = 200) { time += ms; tick?.(); },
    play(ms) { for (let spent = 0; spent < ms; spent += 200) { this.step(200); this.status(); } },
  };
}

test('confirms the exact leave prompt once and waits for the next map', async () => {
  const t = fixture((await loadPage).leavePage);
  t.dialog('Đồng ý rời khỏi bản đồ?');
  assert.deepEqual(t.start(), { active: true, message: 'Đang ra Tương Dương…', arrived: false });
  assert.deepEqual(t.clicks, ['Xác nhận']);
  t.clearDialogs();
  t.play(1000);
  t.scene.info.id = 20002;
  t.step();
  assert.deepEqual(t.status(), { active: false, message: 'Đã qua cổng ra Tương Dương.', arrived: true });
  assert.deepEqual(t.clicks, ['Xác nhận']);
});

test('never confirms twice, even if the prompt stays up', async () => {
  const t = fixture((await loadPage).leavePage);
  t.dialog('Đồng ý rời khỏi bản đồ?');
  t.start();
  t.play(15_000);
  assert.match(t.status().message, /Đã xác nhận rời, nhưng sau 15 giây vẫn chưa ở Tương Dương\. Không xác nhận lại\./);
  assert.deepEqual(t.clicks, ['Xác nhận']);
});

test('waits a moment for the prompt, and ignores any other dialog', async () => {
  const { leavePage } = await loadPage;
  for (const [text, labels] of [
    ['Đồng ý rời khỏi bản đồ? Phí 1000 đồng', undefined],
    ['Bạn có muốn mua?', undefined],
    ['Đồng ý rời khỏi bản đồ?', ['Xác nhận', 'Hủy bỏ', 'Mua']],
  ]) {
    const t = fixture(leavePage);
    t.dialog(text, labels);
    assert.equal(t.start().active, true);
    t.play(5000);
    assert.equal(t.status().message, 'Không có hộp thoại “Đồng ý rời khỏi bản đồ?” ở cổng. Không rời.', text);
    assert.deepEqual(t.clicks, [], text);
  }
  const late = fixture(leavePage);
  late.start();
  late.play(1000);
  late.dialog('Đồng ý rời khỏi bản đồ?');
  late.step();
  assert.deepEqual(late.clicks, ['Xác nhận'], 'a prompt that shows after the walk ends');
});

test('leaves only a cleared dungeon, from its gate', async () => {
  const { leavePage } = await loadPage;
  let t = fixture(leavePage, { hud: 'BOSS: 8/8   Đã hạ: 1207/1208' });
  t.dialog('Đồng ý rời khỏi bản đồ?');
  assert.match(t.start().message, /mọi quái trong Khu Liên Trảm đã chết/);
  assert.deepEqual(t.clicks, []);
  t = fixture(leavePage, { at: [120, 30] });
  t.dialog('Đồng ý rời khỏi bản đồ?');
  assert.equal(t.start().message, 'Không ở cổng của Khu Liên Trảm. Không rời.');
  t = fixture(leavePage);
  t.scene.info.id = 20002;
  assert.deepEqual(t.start(), { active: false, message: 'Đã ở Tương Dương rồi.', arrived: true });
  t = fixture(leavePage);
  t.scene.info.id = 20001;
  assert.equal(t.start().message, 'Không ở Khu Liên Trảm. Không có gì để rời.');
  assert.deepEqual(t.clicks, []);
});

test('a gate that lets the character out without asking counts as left', async () => {
  const t = fixture((await loadPage).leavePage);
  assert.equal(t.start().active, true);
  t.play(600);
  t.client.scene = { info: { id: 20002 }, main: { tx: 60, ty: 60 } };
  t.step();
  assert.deepEqual(t.status(), { active: false, message: 'Đã qua cổng ra Tương Dương.', arrived: true });
  assert.deepEqual(t.clicks, []);
});

test('leaves Lưỡng Nghi once its last round is cleared and its boss is dead', async () => {
  const { leavePage } = await loadPage;
  const leave = {
    sceneId: 20176, mapName: 'Lưỡng Nghi Trận', gate: { tx: 45, ty: 111 }, exitSceneId: 20002, exitName: 'Tương Dương',
    rounds: 5, bossNames: ['Chủ Lưỡng Nghi'],
  };
  const boss = overrides => ({ kind: 3, name: 'Chủ Lưỡng Nghi', hp: 2000000, dead: false, ...overrides });
  const notCleared = 'Bảng phó bản chưa cho thấy lượt cuối của Lưỡng Nghi Trận đã xong và boss đã chết. Không rời.';
  for (const [hud, monsters] of [
    ['Lượt: 5/5', []], ['Lượt: 5/5 Đã hạ: 50/50', []], ['BOSS: 5/5 Đã hạ: 50/50', [boss()]], ['BOSS: 4/5', []],
  ]) {
    const t = fixture(leavePage, { at: [45, 111], sceneId: 20176, hud, monsters, leave });
    t.dialog('Đồng ý rời khỏi bản đồ?');
    assert.equal(t.start().message, notCleared, `${hud}, ${monsters.length} alive`);
    assert.deepEqual(t.clicks, []);
  }
  for (const monsters of [[], [boss({ dead: true, hp: 0 })], [boss({ hp: 0 })]]) {
    const t = fixture(leavePage, { at: [45, 111], sceneId: 20176, hud: 'BOSS: 5/5', monsters, leave });
    t.dialog('Đồng ý rời khỏi bản đồ?');
    assert.equal(t.start().message, 'Đang ra Tương Dương…');
    assert.deepEqual(t.clicks, ['Xác nhận']);
  }
  const t = fixture(leavePage, { at: [45, 111], sceneId: 20176, hud: 'BOSS: 5/5', leave: { ...leave, bossNames: [] } });
  assert.equal(t.start().message, 'Cài đặt rời bản đồ không hợp lệ.');
  const counted = fixture(leavePage, { hud: 'BOSS: 8/8' });
  counted.dialog('Đồng ý rời khỏi bản đồ?');
  assert.match(counted.start().message, /mọi quái trong Khu Liên Trảm đã chết/, 'a dungeon with a kill count still needs it');
});

test('rechecks the gate, boss phase, and living boss before clicking a delayed Lưỡng Nghi prompt', async () => {
  const { leavePage } = await loadPage;
  const leave = { ...settings, sceneId: 20176, mapName: 'Lưỡng Nghi Trận', gate: { tx: 45, ty: 111 },
    rounds: 5, bossNames: ['Chủ Lưỡng Nghi'] };
  for (const [change, rejection] of [
    [() => {}, null],
    [t => { t.scene.main.tx = 50; }, /Không ở cổng/],
    [t => t.setHud('Lượt: 5/5'), /chưa cho thấy lượt cuối/],
    [t => { delete t.scene.list; }, /chưa cho thấy lượt cuối/],
    [t => t.scene.list.push({ kind: 3, name: 'Chủ Lưỡng Nghi', hp: 100 }), /chưa cho thấy lượt cuối/],
  ]) {
    const t = fixture(leavePage, { at: [45, 111], sceneId: 20176, hud: 'BOSS: 5/5', leave });
    assert.equal(t.start().active, true);
    change(t);
    t.dialog('Đồng ý rời khỏi bản đồ?');
    t.step();
    assert.match(t.status().message, rejection ?? /Đang ra Tương Dương/);
    assert.deepEqual(t.clicks, rejection ? [] : ['Xác nhận']);
  }
});
