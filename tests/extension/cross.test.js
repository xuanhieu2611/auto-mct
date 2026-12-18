const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');

const origin = 'http://localhost:3100';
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
  const document = { scripts: [], querySelectorAll: selector => (selector === 'button, [role="button"]' ? dialogs : []) };
  const invoke = runInNewContext(`(${crossPage.toString()})`, {
    window: { vlcm: client }, document, location: { origin, pathname: '/choi/' },
    getComputedStyle: () => ({ visibility: 'visible' }),
    performance: { now: () => time, getEntriesByName: () => [] },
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
  assert.equal(moved.status().message, 'Đã rời khỏi cổng của Doanh Trại 1.');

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
  assert.equal(fixture(crossPage, { at: [84, 29] }).start().message, 'Không ở cổng của Doanh Trại 1.');
  let t = fixture(crossPage);
  t.scene.info.id = 20110;
  assert.deepEqual(t.start(), { active: false, message: 'Đã ở Doanh Trại 2 rồi.', arrived: true });
  t = fixture(crossPage);
  t.scene.info.id = 20061;
  assert.equal(t.start().message, 'Không ở Doanh Trại 1.');
});

test('Thiên Quan waits for manual confirmation, even when the paid prompt is visible two tiles from the gate', async () => {
  const { crossPage } = await loadPage;
  const gateSettings = { sceneId: 20039, mapName: 'Thiên Quan 2', gate: { tx: 16, ty: 15 },
    nextSceneId: 20040, nextName: 'Thiên Quan 3', manualGate: true };
  const prompt = 'Vào bản đồ này cần tốn một Hoa Hồng';
  const t = fixture(crossPage, { gateSettings, at: [18, 15] });
  assert.match(t.start().message, /Không ở cổng/);
  t.dialog(prompt);
  assert.deepEqual(t.start(), { active: true, arrived: false,
    message: 'Hãy tự bấm Xác nhận để dùng 1 Hoa Hồng. Auto MCT sẽ dọn tiếp khi Thiên Quan 3 tải xong.' });
  t.play(60_000);
  assert.equal(t.status().active, true);
  t.dismiss();
  t.client.game.loading = true;
  t.play(2000);
  t.client.scene = { info: { id: 20040 }, main: { tx: 88, ty: 68 } };
  t.client.game.loading = false;
  t.step();
  assert.deepEqual(t.status(), { active: false, arrived: true, message: 'Đã qua Thiên Quan 3.' });
  assert.deepEqual(t.clicks, []);

  const declined = fixture(crossPage, { gateSettings });
  assert.equal(declined.start().active, true);
  declined.dialog(prompt);
  declined.step();
  assert.match(declined.status().message, /Hãy tự bấm Xác nhận/);
  declined.dismiss();
  declined.step();
  declined.play(5000);
  assert.match(declined.status().message, /Hộp thoại đã đóng mà chưa tới/);
  assert.deepEqual(declined.clicks, []);

  const idle = fixture(crossPage, { gateSettings });
  idle.dialog(prompt);
  idle.start();
  idle.play(90_000);
  assert.match(idle.status().message, /Hết thời gian chờ bạn xác nhận ở cổng/);
  assert.deepEqual(idle.clicks, []);
});
