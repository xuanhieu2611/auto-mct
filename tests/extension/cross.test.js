const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');

const origin = 'https://h5.mongchiton.vn';
const plain = value => JSON.parse(JSON.stringify(value));
const settings = { sceneId: 20060, mapName: 'Doanh Trại 1', gate: { tx: 86, ty: 29 }, nextSceneId: 20110, nextName: 'Doanh Trại 2' };
const loadPage = import('../../extension/game/cross-page.mjs');

// The gate list as H5 keeps it on the scene after the server's gate packet.
function fixture(crossPage, { gateSettings = settings, at = [gateSettings.gate.tx, gateSettings.gate.ty], closed = false } = {}) {
  let time = 1000;
  let tick = null;
  const clicks = [];
  let dialogs = [];
  function dialog(text, labels = ['Xác nhận', 'Hủy bỏ']) {
    const rects = () => [{}];
    const box = { textContent: text + labels.join(''), getClientRects: rects, parentElement: null };
    const row = { textContent: labels.join(''), getClientRects: rects, parentElement: box };
    const buttons = labels.map(label => ({ textContent: label, getClientRects: rects, parentElement: row, click: () => clicks.push(label) }));
    box.querySelectorAll = () => buttons;
    row.querySelectorAll = () => buttons;
    dialogs.push(...buttons);
  }
  const trans = [{ id: 1051, x: 6, y: 27, target: 20002 }, { id: 1050, x: gateSettings.gate.tx, y: gateSettings.gate.ty, target: 0, closed }];
  const scene = { info: { id: gateSettings.sceneId, trans }, main: { tx: at[0], ty: at[1] } };
  const client = { game: { self: { id: 3 }, loading: false }, scene };
  const document = { querySelectorAll: selector => (selector === 'button, [role="button"]' ? dialogs : []) };
  const invoke = runInNewContext(`(${crossPage.toString()})`, {
    window: { vlcm: client }, document, location: { origin, pathname: '/choi/' },
    getComputedStyle: () => ({ visibility: 'visible' }),
    performance: { now: () => time },
    setInterval: fn => { tick = fn; return 1; }, clearInterval: () => { tick = null; },
  });
  return {
    clicks, dialog, scene, client, trans,
    dismiss: () => { dialogs = []; },
    start: () => plain(invoke('start', origin, 3, 'cross', gateSettings)),
    status: () => plain(invoke('status', origin, 3, 'cross')),
    step(ms = 200) { time += ms; tick?.(); },
    play(ms) { for (let spent = 0; spent < ms; spent += 200) { this.step(200); this.status(); } },
  };
}

test('waits at the open gate for the client to carry the character to the next floor', async () => {
  const t = fixture((await loadPage).crossPage);
  assert.deepEqual(t.start(), { active: true, message: 'Đang qua cổng sang Doanh Trại 2…', arrived: false });
  t.play(1000);
  t.client.game.loading = true;
  t.client.scene = { info: { id: 20110 }, main: { tx: 8, ty: 8 } };
  t.play(1000);
  assert.equal(t.status().active, true, 'waits for the map to load');
  t.client.game.loading = false;
  t.step();
  assert.deepEqual(t.status(), { active: false, message: 'Đã qua Doanh Trại 2.', arrived: true });
  assert.deepEqual(t.clicks, []);
});

test('a Doanh Trại crossing already loading when the walk ends can be checked again', async () => {
  const t = fixture((await loadPage).crossPage);
  t.client.game.loading = true;
  t.client.scene = { info: { id: 20110 } };
  assert.deepEqual(t.start(), { active: false, message: 'Đang chờ Doanh Trại 2 tải xong…', arrived: false, retry: true });
  t.client.scene.main = { tx: 8, ty: 8 };
  t.client.game.loading = false;
  assert.deepEqual(t.start(), { active: false, message: 'Đã ở Doanh Trại 2 rồi.', arrived: true });
  assert.deepEqual(t.clicks, []);
});

test('a prompt at the gate is left unanswered, and a gate that does nothing stops after a while', async () => {
  const { crossPage } = await loadPage;
  const t = fixture(crossPage);
  t.start();
  t.step();
  t.dialog('Đồng ý rời khỏi bản đồ?');
  t.step();
  assert.deepEqual(t.status(),
    { active: false, message: 'Cổng hỏi “Đồng ý rời khỏi bản đồ?”. Auto MCT không trả lời để bạn tự quyết.', arrived: false });
  assert.deepEqual(t.clicks, []);

  const idle = fixture(crossPage);
  idle.start();
  idle.play(10_000);
  assert.equal(idle.status().message, 'Vẫn ở Doanh Trại 1 10 giây sau khi tới cổng đã mở.');

  const moved = fixture(crossPage);
  moved.start();
  moved.scene.main.tx = 80;
  moved.step();
  assert.deepEqual(moved.status(), { active: false, message: 'Không ở cổng của Doanh Trại 1.', arrived: false, stuck: true });

  const elsewhere = fixture(crossPage);
  elsewhere.start();
  elsewhere.client.scene = { info: { id: 20002 }, main: { tx: 60, ty: 60 } };
  elsewhere.step();
  assert.deepEqual(elsewhere.status(), { active: false, message: 'Đã qua cổng, nhưng không tới Doanh Trại 2.', arrived: false });
});

test('starts only at an open gate on the right floor', async () => {
  const { crossPage } = await loadPage;
  assert.equal(fixture(crossPage, { closed: true }).start().message, "Cổng sang Doanh Trại 2 chưa mở.");
  const unknown = fixture(crossPage);
  delete unknown.trans[1].closed;
  assert.equal(unknown.start().message, "Cổng sang Doanh Trại 2 chưa mở.", 'before the server has said');
  assert.deepEqual(fixture(crossPage, { at: [84, 29] }).start(),
    { active: false, message: 'Không ở cổng của Doanh Trại 1.', arrived: false, stuck: true });
  const askedAway = fixture(crossPage, { at: [84, 29] });
  askedAway.dialog('Đồng ý rời khỏi bản đồ?');
  assert.match(askedAway.start().message, /Auto MCT không trả lời/);
  assert.equal(askedAway.start().stuck, undefined, 'a prompt is never walked away from');
  let t = fixture(crossPage);
  t.scene.info.id = 20110;
  assert.deepEqual(t.start(), { active: false, message: 'Đã ở Doanh Trại 2 rồi.', arrived: true });
  t = fixture(crossPage);
  t.scene.info.id = 20061;
  assert.equal(t.start().message, 'Không ở Doanh Trại 1.');
});

test('Thiên Quan presses Xác nhận once on the exact paid prompt, even two tiles from the gate', async () => {
  const { crossPage } = await loadPage;
  const gateSettings = { sceneId: 20039, mapName: 'Thiên Quan 2', gate: { tx: 16, ty: 15 },
    nextSceneId: 20040, nextName: 'Thiên Quan 3', paidGate: true };
  const prompt = 'Vào bản đồ này cần tốn một Hoa Hồng';
  const t = fixture(crossPage, { gateSettings, at: [18, 15] });
  assert.equal(t.start().active, true, 'the prompt can show a moment after the game moves the character off the gate');
  t.play(2000);
  t.dialog(prompt);
  t.step();
  assert.deepEqual(t.status(), { active: true, arrived: false, message: 'Đã dùng 1 Hoa Hồng. Đang chờ Thiên Quan 3 tải xong…' });
  assert.deepEqual(t.clicks, ['Xác nhận']);
  t.step();
  assert.deepEqual(t.clicks, ['Xác nhận'], 'a prompt still closing is not pressed again');
  t.dismiss();
  t.client.game.loading = true;
  t.play(2000);
  t.client.scene = { info: { id: 20040 }, main: { tx: 88, ty: 68 } };
  t.client.game.loading = false;
  t.step();
  assert.deepEqual(t.status(), { active: false, arrived: true, message: 'Đã qua Thiên Quan 3.' });
  assert.deepEqual(t.clicks, ['Xác nhận']);

  // A prompt that comes back, perhaps without a rose to spend, is not pressed again.
  const again = fixture(crossPage, { gateSettings });
  assert.equal(again.start().active, true);
  again.dialog(prompt);
  again.step();
  again.play(5000);
  assert.match(again.status().message, /sau khi đã xác nhận. Không xác nhận lại/);
  assert.deepEqual(again.clicks, ['Xác nhận']);

  const stuck = fixture(crossPage, { gateSettings });
  stuck.start();
  stuck.dialog(prompt);
  stuck.step();
  stuck.dismiss();
  stuck.play(15_000);
  assert.match(stuck.status().message, /vẫn chưa tới Thiên Quan 3. Không xác nhận lại/);
  assert.deepEqual(stuck.clicks, ['Xác nhận']);
});

test('Thiên Quan off its gate asks for another walk only while nothing was pressed', async () => {
  const { crossPage } = await loadPage;
  const gateSettings = { sceneId: 20039, mapName: 'Thiên Quan 2', gate: { tx: 16, ty: 15 },
    nextSceneId: 20040, nextName: 'Thiên Quan 3', paidGate: true };
  const prompt = 'Vào bản đồ này cần tốn một Hoa Hồng';
  const off = { active: false, message: 'Không ở cổng của Thiên Quan 2.', arrived: false, stuck: true };
  const silent = fixture(crossPage, { gateSettings, at: [18, 15] });
  silent.start();
  silent.play(3000);
  silent.step();
  assert.deepEqual(silent.status(), off);

  // Too far away, even the exact prompt is not answered.
  const far = fixture(crossPage, { gateSettings, at: [19, 15] });
  far.dialog(prompt);
  far.start();
  far.play(3000);
  far.step();
  assert.deepEqual(far.status(), off);
  assert.deepEqual(far.clicks, []);

  const pressed = fixture(crossPage, { gateSettings });
  pressed.start();
  pressed.dialog(prompt);
  pressed.step();
  pressed.dismiss();
  pressed.scene.main.tx = 30;
  pressed.play(15_000);
  assert.match(pressed.status().message, /Không xác nhận lại/);
  assert.equal(pressed.status().stuck, undefined);
  assert.deepEqual(pressed.clicks, ['Xác nhận']);
});

test('Thiên Quan leaves any other prompt, extra buttons, or a closed gate to the player', async () => {
  const { crossPage } = await loadPage;
  const gateSettings = { sceneId: 20039, mapName: 'Thiên Quan 2', gate: { tx: 16, ty: 15 },
    nextSceneId: 20040, nextName: 'Thiên Quan 3', paidGate: true };
  const cases = [
    ['Vào bản đồ này cần tốn hai Hoa Hồng', undefined, /Auto MCT không trả lời/],
    ['Vào bản đồ này cần tốn một Hoa Hồng', ['Xác nhận', 'Hủy bỏ', 'Nạp'], /có nút lạ/],
  ];
  for (const [text, labels, expected] of cases) {
    const t = fixture(crossPage, { gateSettings });
    t.start();
    t.dialog(text, labels);
    t.step();
    assert.match(t.status().message, expected);
    assert.deepEqual(t.clicks, []);
  }
  const closed = fixture(crossPage, { gateSettings });
  closed.start();
  closed.trans[1].closed = true;
  closed.dialog('Vào bản đồ này cần tốn một Hoa Hồng');
  closed.step();
  assert.match(closed.status().message, /không còn mở. Không xác nhận/);
  assert.deepEqual(closed.clicks, []);
  // A plain gate never confirms the paid prompt.
  const plainGate = fixture(crossPage);
  plainGate.start();
  plainGate.dialog('Vào bản đồ này cần tốn một Hoa Hồng');
  plainGate.step();
  assert.match(plainGate.status().message, /Auto MCT không trả lời/);
  assert.deepEqual(plainGate.clicks, []);
});

// A Mê Cung gate, from the map load the runner saw.
const mazeGate = { sceneId: 20179, mapName: 'Mê Cung 4', gate: { tx: 40, ty: 26 }, maze: true, fromSeq: 4 };
function mazeFixture(crossPage, options = {}) {
  const t = fixture(crossPage, { gateSettings: mazeGate, ...options });
  t.client.game.loadSeq = 4;
  delete t.trans[1].closed;
  // H5 loads every map, even the same one again, as a new load with a new player.
  t.load = (sceneId, loading = false) => {
    t.client.game.loadSeq++;
    t.client.game.loading = loading;
    t.client.scene = { info: { id: sceneId }, main: { tx: 70, ty: 70 } };
  };
  return t;
}

test('a Mê Cung gate waits for any map to load, the same floor again included', async () => {
  const { crossPage } = await loadPage;
  for (const sceneId of [20180, 20178, 20179, 20192]) {
    const t = mazeFixture(crossPage);
    assert.deepEqual(t.start(), { active: true, message: 'Đang qua cổng của Mê Cung 4…', arrived: false });
    t.play(1000);
    t.load(sceneId, true);
    t.play(1000);
    assert.equal(t.status().active, true, 'waits for the map to load');
    t.client.game.loading = false;
    t.step();
    assert.deepEqual(t.status(), { active: false, message: 'Đã qua cổng của Mê Cung 4.', arrived: true });
    assert.deepEqual(t.clicks, []);
  }
  const through = mazeFixture(crossPage);
  through.load(20180);
  assert.deepEqual(through.start(), { active: false, message: 'Đã qua cổng của Mê Cung 4.', arrived: true }, 'the walk already went through');
  const loading = mazeFixture(crossPage);
  loading.load(20180, true);
  assert.equal(loading.start().retry, true);
});

test('a Mê Cung gate answers no prompt, stops on death, and says when the walk may be tried again', async () => {
  const { crossPage } = await loadPage;
  const asked = mazeFixture(crossPage);
  asked.start();
  asked.dialog('Đồng ý rời khỏi bản đồ?');
  asked.step();
  assert.deepEqual(asked.status(),
    { active: false, message: 'Cổng hỏi “Đồng ý rời khỏi bản đồ?”. Auto MCT không trả lời để bạn tự quyết.', arrived: false });
  assert.deepEqual(asked.clicks, []);

  const dying = mazeFixture(crossPage);
  dying.start();
  dying.scene.main.dead = true;
  dying.step();
  assert.deepEqual(dying.status(), { active: false, message: 'Nhân vật đã chết. Đã dừng.', arrived: false });

  const idle = mazeFixture(crossPage);
  idle.start();
  idle.play(10_000);
  assert.deepEqual(idle.status(), { active: false, message: 'Vẫn ở Mê Cung 4 10 giây sau khi tới cổng đã mở.', arrived: false, stuck: true });
  assert.deepEqual(mazeFixture(crossPage, { at: [30, 26] }).start(), { active: false, message: 'Không ở cổng của Mê Cung 4.', arrived: false, stuck: true });

  const closed = mazeFixture(crossPage);
  closed.trans[1].closed = true;
  assert.deepEqual(closed.start(), { active: false, message: 'Cổng ở (40, 26) của Mê Cung 4 chưa mở.', arrived: false });
  assert.equal(fixture(crossPage, { gateSettings: { ...mazeGate, fromSeq: undefined } }).start().message, 'Cài đặt qua cổng không hợp lệ.');
  assert.equal(fixture(crossPage, { gateSettings: { ...mazeGate, paidGate: true } }).start().message, 'Cài đặt qua cổng không hợp lệ.');
});
