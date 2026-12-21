const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');

const origin = 'https://h5.mongchiton.vn';
const plain = value => JSON.parse(JSON.stringify(value));
const settings = { sceneId: 20032, mapName: 'Khu Liên Trảm', gate: { tx: 133, ty: 17 }, exitSceneId: 20002, exitName: 'Tương Dương' };
const loadPage = import('../../extension/game/leave-page.mjs');

function fixture(leavePage, { at = [133, 17], hud = 'BOSS: 8/8   Đã hạ: 1208/1208', sceneId = 20032, monsters = [], leave = settings, reward } = {}) {
  let time = 1000;
  let tick = null;
  const clicks = [];
  const shown = () => [{}];
  const hudLine = { textContent: hud, getClientRects: shown };
  let dialogs = [];
  let nativePrompts = [];
  // A dialog as H5's alert builds it: the text, then a row of buttons.
  function dialog(text, labels = ['Xác nhận', 'Hủy bỏ'], visible = true, native = false) {
    const rects = () => (visible ? [{}] : []);
    const box = { textContent: text + labels.join(''), getClientRects: rects, parentElement: null };
    const row = { textContent: labels.join(''), getClientRects: rects, parentElement: box };
    const buttons = labels.map(label => ({ textContent: label, getClientRects: rects, parentElement: row, click: () => clicks.push(label) }));
    box.querySelectorAll = () => buttons;
    row.querySelectorAll = () => buttons;
    dialogs.push(...buttons);
    if (native) nativePrompts.push(Object.assign(box, { contains: button => buttons.includes(button) }));
  }
  const scene = { info: { id: sceneId }, main: { tx: at[0], ty: at[1] }, list: monsters };
  const client = { game: { self: { id: 3 }, loading: false }, scene };
  const document = {
    querySelectorAll: selector => selector === '.pb-hud-line' ? [hudLine] : selector === 'button, [role="button"]' ? dialogs
      : selector.startsWith('.pb-alert,') ? nativePrompts : [],
  };
  const invoke = runInNewContext(`(${leavePage.toString()})`, {
    window: { vlcm: client, [Symbol.for('auto-mct.dungeon-reward')]: reward }, document, location: { origin, pathname: '/choi/' },
    getComputedStyle: () => ({ visibility: 'visible' }),
    performance: { now: () => time },
    setInterval: fn => { tick = fn; return 1; }, clearInterval: () => { tick = null; },
  });
  return {
    clicks, dialog, scene, client,
    setHud(text) { hudLine.textContent = text; },
    clearDialogs() { dialogs = []; nativePrompts = []; },
    start: () => plain(invoke('start', origin, 3, 'leave', leave)),
    status: () => plain(invoke('status', origin, 3, 'leave')),
    step(ms = 200) { time += ms; tick?.(); },
    play(ms) { for (let spent = 0; spent < ms; spent += 200) { this.step(200); this.status(); } },
  };
}

test('Phu Tử Trận requires its runtime town gate and the same-run reward', async () => {
  const { leavePage } = await loadPage;
  const at = [12, 34];
  const leave = { ...settings, sceneId: 20175, mapName: 'Phu Tử Trận', gate: { tx: at[0], ty: at[1] } };
  const gate = { x: at[0], y: at[1], target: 20002 };
  for (const [trans, reward, allowed] of [
    [[{ ...gate, target: 20001 }], { runId: 'leave', sceneId: 20175 }, false],
    [[gate], { runId: 'earlier', sceneId: 20175 }, false],
    [[gate], { runId: 'leave', sceneId: 20050 }, false],
    [[gate], { runId: 'leave', sceneId: 20175 }, true],
  ]) {
    const f = fixture(leavePage, { at, sceneId: 20175, leave, reward });
    f.scene.info.trans = trans;
    f.dialog('Đồng ý rời khỏi bản đồ?');
    assert.equal(f.start().active, allowed);
    f.step();
    assert.deepEqual(f.clicks, allowed ? ['Xác nhận'] : []);
  }
});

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

test('Vạn Thú confirms once on the exact gate and never accepts other prompts or a stale empty map', async () => {
  const { leavePage } = await loadPage;
  const leave = { ...settings, sceneId: 20195, mapName: 'Vạn thú tập kích', gate: { tx: 42, ty: 30 }, searchedEmpty: true };
  for (const [at, question, labels, allowed] of [
    [[42, 30], 'Đồng ý rời khỏi bản đồ?', undefined, true],
    [[42, 31], 'Đồng ý rời khỏi bản đồ?', undefined, false],
    [[42, 30], 'Đồng ý rời khỏi bản đồ? Phí 1 Hoa Hồng', undefined, false],
    [[42, 30], 'Đồng ý rời khỏi bản đồ?', ['Xác nhận', 'Hủy bỏ', 'Mua'], false],
  ]) {
    const f = fixture(leavePage, { at, sceneId: 20195, leave, hud: 'Đã hạ: 1/2' });
    f.dialog(question, labels, true, true);
    f.start();
    if (at[1] === 30 && !allowed) assert.match(f.status().message, /hộp thoại không mong đợi/);
    f.play(16_000);
    assert.equal(f.status().active, false);
    assert.deepEqual(f.clicks, allowed ? ['Xác nhận'] : []);
  }
  const f = fixture(leavePage, { at: [42, 30], sceneId: 20195, leave, hud: '' });
  assert.equal(f.start().active, true);
  f.scene.list.push({ kind: 3, hp: 1 });
  f.dialog('Đồng ý rời khỏi bản đồ?');
  f.step();
  assert.equal(f.status().active, false);
  assert.deepEqual(f.clicks, []);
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

test('leaves a dungeon without a kill count once this run saw the reward notice on that map', async () => {
  const { leavePage } = await loadPage;
  const leave = { sceneId: 20050, mapName: 'Thiên Quan 13', gate: { tx: 16, ty: 15 }, exitSceneId: 20002, exitName: 'Tương Dương' };
  const final = { at: [16, 15], sceneId: 20050, hud: 'Lượt: 13/13', leave };
  for (const reward of [undefined, { runId: 'earlier', sceneId: 20050 }, { runId: 'leave', sceneId: 20049 }]) {
    const t = fixture(leavePage, { ...final, reward });
    t.dialog('Đồng ý rời khỏi bản đồ?');
    assert.match(t.start().message, /mọi quái trong Thiên Quan 13 đã chết.*Hãy tự kiểm tra/, JSON.stringify(reward));
    assert.deepEqual(t.clicks, []);
  }
  const t = fixture(leavePage, { ...final, reward: { runId: 'leave', sceneId: 20050 } });
  t.dialog('Đồng ý rời khỏi bản đồ?');
  assert.equal(t.start().message, 'Đang ra Tương Dương…');
  assert.deepEqual(t.clicks, ['Xác nhận']);
  const counted = fixture(leavePage, { hud: 'BOSS: 8/8   Đã hạ: 1207/1208', reward: { runId: 'leave', sceneId: 20032 } });
  counted.dialog('Đồng ý rời khỏi bản đồ?');
  assert.equal(counted.start().message, 'Đang ra Tương Dương…', 'the reward wins over a short kill count');
});

test('leaves the last floor of a chain without a kill count only with no monster alive in sight', async () => {
  const { leavePage } = await loadPage;
  const leave = { sceneId: 20050, mapName: 'Thiên Quan 13', gate: { tx: 16, ty: 15 }, exitSceneId: 20002, exitName: 'Tương Dương', emptyMap: true };
  const final = { at: [16, 15], sceneId: 20050, hud: 'Lượt: 13/13', leave };
  const monster = overrides => ({ kind: 3, name: 'Kim Luân Pháp Vương', hp: 500, dead: false, ...overrides });
  for (const monsters of [[], [monster({ dead: true })], [monster({ hp: 0 })], [{ kind: 1, name: 'Player', hp: 100 }]]) {
    const t = fixture(leavePage, { ...final, monsters });
    t.dialog('Đồng ý rời khỏi bản đồ?');
    assert.equal(t.start().message, 'Đang ra Tương Dương…', JSON.stringify(monsters));
    assert.deepEqual(t.clicks, ['Xác nhận']);
  }
  const busy = fixture(leavePage, { ...final, monsters: [monster()] });
  busy.dialog('Đồng ý rời khỏi bản đồ?');
  assert.equal(busy.start().message, 'Vẫn thấy quái còn sống trong Thiên Quan 13. Không rời. Hãy tự kiểm tra rồi bấm Xác nhận nếu muốn rời.');
  assert.deepEqual(busy.clicks, []);
  const late = fixture(leavePage, { ...final });
  assert.equal(late.start().active, true);
  late.scene.list.push(monster());
  late.dialog('Đồng ý rời khỏi bản đồ?');
  late.step();
  assert.equal(late.status().message, 'Vẫn thấy quái còn sống trong Thiên Quan 13. Không rời.', 'rechecked before the click');
  assert.deepEqual(late.clicks, []);
  const counted = fixture(leavePage, { ...final, hud: 'Lượt: 13/13 Đã hạ: 11/12' });
  counted.dialog('Đồng ý rời khỏi bản đồ?');
  assert.match(counted.start().message, /mọi quái trong Thiên Quan 13 đã chết/, 'a kill count still wins');
  const plainFinal = fixture(leavePage, { ...final, leave: { ...leave, emptyMap: false } });
  plainFinal.dialog('Đồng ý rời khỏi bản đồ?');
  assert.match(plainFinal.start().message, /mọi quái trong Thiên Quan 13 đã chết/, 'only when the runner asks for it');
  assert.equal(fixture(leavePage, { ...final, leave: { ...leave, emptyMap: 'yes' } }).start().message, 'Cài đặt rời bản đồ không hợp lệ.');
});

test('Mê Cung confirms the exact leave prompt once on floor 16, with nothing to clear, and only at its gate', async () => {
  const { leavePage } = await loadPage;
  const leave = { sceneId: 20191, mapName: 'Mê Cung 16', gate: { tx: 78, ty: 80 }, exitSceneId: 20002, exitName: 'Tương Dương', reached: true };
  const floor16 = { at: [78, 80], sceneId: 20191, hud: '', leave, monsters: [{ kind: 3, name: 'Chuột', hp: 50, dead: false }] };
  const t = fixture(leavePage, floor16);
  assert.equal(t.start().message, 'Đang chờ hộp thoại rời bản đồ ở cổng…');
  t.dialog('Đồng ý rời khỏi bản đồ?');
  t.step();
  assert.deepEqual(t.clicks, ['Xác nhận']);
  t.play(5000);
  assert.deepEqual(t.clicks, ['Xác nhận'], 'never twice, even with the prompt still up');
  t.scene.info.id = 20002;
  t.step();
  assert.deepEqual(t.status(), { active: false, message: 'Đã qua cổng ra Tương Dương.', arrived: true });

  const other = fixture(leavePage, floor16);
  other.dialog('Đồng ý rời khỏi Mê Cung?');
  other.start();
  other.play(5000);
  assert.deepEqual(other.clicks, [], 'any other prompt is left alone');
  const away = fixture(leavePage, { ...floor16, at: [60, 60] });
  away.dialog('Đồng ý rời khỏi bản đồ?');
  assert.equal(away.start().message, 'Không ở cổng của Mê Cung 16. Không rời.');
  assert.deepEqual(away.clicks, []);
  const floor15 = fixture(leavePage, { ...floor16, sceneId: 20190 });
  assert.equal(floor15.start().message, 'Không ở Mê Cung 16. Không có gì để rời.');
  assert.equal(fixture(leavePage, { ...floor16, leave: { ...leave, emptyMap: true } }).start().message, 'Cài đặt rời bản đồ không hợp lệ.');
});
