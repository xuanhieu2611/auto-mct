const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const source = readFileSync(`${__dirname}/../../tools/legacy/auto-train.js`, 'utf8');

function trainer() {
  let now = 0;
  let tick;
  const player = { tx: 0, ty: 0, hp: 100, maxHp: 100, pkPeace: true };
  const monster = { id: 11, kind: 3, mobType: 0, tx: 3, ty: 0, hp: 100 };
  const scene = { main: player, list: [monster], chars: new Map([[monster.id, monster]]), target: monster, camX: 0, camY: 0,
    pick: x => scene.list.find(a => a.px === x && !a.dead) };
  scene.visible = scene.list;
  const known = (id, range) => ({ def: { id, range }, mpCost: 10, cdEnd: 0 });
  const game = { sceneId: 1, route: null, nowMs: 0,
    skillBar: { bar: [null, { known: known(51032, 16) }, { known: known(51033, 5) }] } };
  const events = [];
  const canvas = { isConnected: true, getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }),
    dispatchEvent(e) { events.push(e); if (e.type === 'pointerdown') scene.target = scene.pick(e.clientX); } };
  const document = {
    hidden: false,
    querySelector: sel => sel === 'canvas#game' ? canvas : sel.includes('.hud-mp') ? { textContent: '100/100' } : null,
    querySelectorAll: () => [], getElementById: () => null, elementFromPoint: () => canvas,
    body: { append() {} },
    createElement: () => ({ style: {}, setAttribute() {}, append() {} }),
    addEventListener() {}, removeEventListener() {},
  };
  const window = { vlcm: { scene, game, renderer: { viewScale: 1, width: 800, height: 600 } }, addEventListener() {}, removeEventListener() {} };
  class InputEvent {
    constructor(type, options) { Object.assign(this, { type, ...options }); }
  }
  runInNewContext(`${source}\nstartAutoTrain({ radius: 20 });`, {
    document, window, KeyboardEvent: InputEvent, PointerEvent: InputEvent, MouseEvent: InputEvent,
    location: { origin: 'https://h5.mongchiton.vn', pathname: '/choi/' },
    performance: { now: () => now },
    setInterval: fn => { tick = fn; return 1; }, clearInterval: () => { tick = undefined; },
  });
  const control = window.__autoTrain;
  assert.ok(control);
  return {
    player, game, monster, scene, report: control.report,
    addMonster(tx, ty = 0) {
      const a = { ...monster, id: scene.list.length + 11, tx, ty, px: tx * 25, py: ty * 25 + 100, hp: 100, dead: false };
      scene.list.push(a);
      scene.chars.set(a.id, a);
      return a;
    },
    casts: () => events.filter(e => e.type === 'keydown').length,
    keys: () => events.filter(e => e.type === 'keydown').map(e => e.key),
    step: (ms = 80) => { now += ms; game.nowMs = now; tick?.(); },
  };
}

test('waits through movement and resumes after arriving within the training area', () => {
  const t = trainer();
  t.game.route = {};
  t.step();
  t.player.tx = 5;
  t.step();
  assert.equal(t.casts(), 0);
  assert.equal(t.report().active, true);
  t.game.route = null;
  t.step();
  assert.equal(t.casts(), 1);
});

test('can confirm damage during movement without sending another cast', () => {
  const t = trainer();
  t.step();
  assert.equal(t.casts(), 1);
  t.game.route = {};
  t.step();
  t.step(1000);
  t.monster.hp = 80;
  t.step();
  assert.equal(t.report().damageResponses, 1);
  assert.equal(t.casts(), 1);
});

test('stops when movement leaves the radius', () => {
  const t = trainer();
  t.game.route = {};
  t.player.tx = 21;
  t.step();
  assert.equal(t.report().reason, 'Character left the training area.');
  assert.equal(t.casts(), 0);
});

test('stops after eight seconds of movement without a tile change', () => {
  const t = trainer();
  t.game.route = {};
  t.step();
  t.step(8000);
  assert.equal(t.report().reason, 'Movement stalled.');
});

test('selects the next target and casts in the same tick after a kill', () => {
  const t = trainer();
  const next = t.addMonster(8);
  t.step();
  assert.deepEqual(t.keys(), ['2']);
  t.monster.hp = 0;
  t.monster.dead = true;
  t.step();
  assert.equal(t.scene.target, next);
  assert.deepEqual(t.keys(), ['2', '2']);
});

test('keeps attacking a live target even after a closer monster appears', () => {
  const t = trainer();
  t.monster.tx = 9;
  t.step();
  const closer = t.addMonster(2);
  t.monster.hp = 75;
  t.game.skillBar.bar[1].known.cdEnd = 320;
  t.step();
  assert.equal(t.scene.target, t.monster);
  assert.deepEqual(t.keys(), ['2']);
  t.step(160);
  assert.deepEqual(t.keys(), ['2', '2']);
  assert.equal(t.scene.target, t.monster);
  t.monster.dead = true;
  t.monster.hp = 0;
  t.step();
  assert.equal(t.scene.target, closer);
});

test('keeps the primary target when AoE kills a nearby monster', () => {
  const t = trainer();
  const collateral = t.addMonster(4);
  t.step();
  assert.deepEqual(t.keys(), ['3']);
  collateral.dead = true;
  collateral.hp = 0;
  t.game.skillBar.bar[2].known.cdEnd = 1000;
  t.step();
  assert.equal(t.scene.target, t.monster);
  assert.deepEqual(t.keys(), ['3', '2']);
});

test('acquires the next target while both skills are on cooldown', () => {
  const t = trainer();
  const next = t.addMonster(8);
  t.step();
  t.monster.dead = true;
  t.monster.hp = 0;
  t.game.skillBar.bar[1].known.cdEnd = 1200;
  t.game.skillBar.bar[2].known.cdEnd = 1200;
  t.step();
  assert.equal(t.scene.target, next);
  assert.deepEqual(t.keys(), ['2']);
});

test('drops a vanished target without waiting for the damage timeout', () => {
  const t = trainer();
  const next = t.addMonster(8);
  t.step();
  t.scene.chars.delete(t.monster.id);
  t.step();
  assert.equal(t.scene.target, next);
  assert.deepEqual(t.keys(), ['2', '2']);
});

test('queues one cast outside skill range and waits while the client approaches', () => {
  const t = trainer();
  t.monster.tx = 19;
  t.step();
  assert.deepEqual(t.keys(), ['2']);
  assert.equal(t.report().approachCasts, 1);
  t.game.route = {};
  t.step();
  t.player.tx = 5;
  t.step(3000);
  assert.equal(t.casts(), 1);
  t.game.route = null;
  t.game.skillBar.bar[1].known.sentAt = t.game.nowMs;
  t.monster.hp = 75;
  t.step();
  assert.equal(t.report().damageResponses, 1);
});

test('prefers the area attack against a nearby cluster', () => {
  const t = trainer();
  t.addMonster(4);
  t.step();
  assert.deepEqual(t.keys(), ['3']);
});

test('waits briefly for a ready-in-place cast instead of walking', () => {
  const t = trainer();
  t.monster.tx = 6;
  t.game.skillBar.bar[1].known.cdEnd = 280;
  t.step();
  assert.equal(t.casts(), 0);
  t.step(200);
  assert.deepEqual(t.keys(), ['2']);
});
