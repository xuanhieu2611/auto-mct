const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');

const origin = 'http://localhost:3100';
const plain = value => JSON.parse(JSON.stringify(value));
const settings = { sceneId: 20060, mapName: 'Doanh Trại 1', gate: { tx: 86, ty: 29 }, nextSceneId: 20110, nextName: 'Doanh Trại 2' };
const loadPage = import('../../extension/game/cross-page.mjs');

// The gate list as H5 keeps it on the scene after the server's gate packet.
function fixture(crossPage, { at = [86, 29], closed = false } = {}) {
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
  const trans = [{ id: 1051, x: 6, y: 27, target: 20002 }, { id: 1050, x: 86, y: 29, target: 0, closed }];
  const scene = { info: { id: 20060, trans }, main: { tx: at[0], ty: at[1] } };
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
    start: () => plain(invoke('start', origin, 3, 'cross', settings)),
    status: () => plain(invoke('status', origin, 3, 'cross')),
    step(ms = 200) { time += ms; tick?.(); },
    play(ms) { for (let spent = 0; spent < ms; spent += 200) { this.step(200); this.status(); } },
  };
}

test('waits at the open gate for the client to carry the character to the next floor', async () => {
  const t = fixture((await loadPage).crossPage);
  assert.deepEqual(t.start(), { active: true, message: 'Going through the gate to Doanh Trại 2…', arrived: false });
  t.play(1000);
  t.client.game.loading = true;
  t.client.scene = { info: { id: 20110 }, main: { tx: 8, ty: 8 } };
  t.play(1000);
  assert.equal(t.status().active, true, 'waits for the map to load');
  t.client.game.loading = false;
  t.step();
  assert.deepEqual(t.status(), { active: false, message: 'Went through to Doanh Trại 2.', arrived: true });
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
    { active: false, message: 'The gate asked "Đồng ý rời khỏi bản đồ?". Not answering it, so you can decide.', arrived: false });
  assert.deepEqual(t.clicks, []);

  const idle = fixture(crossPage);
  idle.start();
  idle.play(10_000);
  assert.equal(idle.status().message, 'Still in Doanh Trại 1 10 s after reaching the open gate.');

  const moved = fixture(crossPage);
  moved.start();
  moved.scene.main.tx = 80;
  moved.step();
  assert.equal(moved.status().message, 'Moved away from the gate of Doanh Trại 1.');

  const elsewhere = fixture(crossPage);
  elsewhere.start();
  elsewhere.client.scene = { info: { id: 20002 }, main: { tx: 60, ty: 60 } };
  elsewhere.step();
  assert.deepEqual(elsewhere.status(), { active: false, message: 'Went through the gate, but not to Doanh Trại 2.', arrived: false });
});

test('starts only at an open gate on the right floor', async () => {
  const { crossPage } = await loadPage;
  assert.equal(fixture(crossPage, { closed: true }).start().message, "The gate to Doanh Trại 2 isn't open.");
  const unknown = fixture(crossPage);
  delete unknown.trans[1].closed;
  assert.equal(unknown.start().message, "The gate to Doanh Trại 2 isn't open.", 'before the server has said');
  assert.equal(fixture(crossPage, { at: [84, 29] }).start().message, 'Not at the gate of Doanh Trại 1.');
  let t = fixture(crossPage);
  t.scene.info.id = 20110;
  assert.deepEqual(t.start(), { active: false, message: 'Already in Doanh Trại 2.', arrived: true });
  t = fixture(crossPage);
  t.scene.info.id = 20061;
  assert.equal(t.start().message, 'Not in Doanh Trại 1.');
});
