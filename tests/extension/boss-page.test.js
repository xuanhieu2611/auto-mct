import test from 'node:test';
import assert from 'node:assert/strict';
import { bossPage } from '../../extension/game/boss-page.mjs';
import { createDocument } from '../fake-dom.js';

const boss = {
  id: 101, name: 'Khôi Khôi', level: 30, model: 303, map: 'Hoa Sơn', sceneId: 20005, x: 10, y: 20,
  percent: 95, killer: '', killerId: 0, killerOnline: false, des: 'Boss', skill: 'Võ công',
};

function fixture(t, { syncReply } = {}) {
  const origin = 'https://h5.mongchiton.vn';
  const document = createDocument();
  document.visibilityState = 'visible';
  const win = document.createElement('div');
  win.hidden = true;
  win.getClientRects = () => win.hidden ? [] : [1];
  const pane = document.createElement('div');
  pane.hidden = true;
  pane.classList = { contains: name => name === 'hidden' && pane.hidden };
  const close = document.createElement('button');
  close.textContent = 'Đóng';
  let closed = 0;
  close.addEventListener('click', () => { win.hidden = true; closed++; });
  win.querySelector = selector => selector === '.dl-pane[data-tab="boss"]' ? pane : null;
  win.querySelectorAll = selector => selector === '.dl-close' ? [close] : [];
  document.querySelectorAll = selector => selector === '.dl-window.dl-activity' ? [win] : [];
  const listeners = new Set();
  const events = [];
  const deliver = event => { for (const listener of listeners) listener(event); };
  const bus = {
    on(name, listener) { assert.equal(name, 'activity:data'); listeners.add(listener); },
    off(name, listener) { assert.equal(name, 'activity:data'); listeners.delete(listener); },
    emit(name, payload) {
      events.push([name, payload]);
      if (name !== 'daily:open') return;
      win.hidden = pane.hidden = false;
      if (syncReply) deliver(syncReply);
    },
  };
  const game = { self: { id: 42 }, loading: false };
  const window = { vlcm: { game, scene: { main: {} }, bus, socket: { open: true } } };
  const command = (name, settings) => bossPage(name, origin, 42, 'test', settings);
  let now = 1000;
  t.mock.method(Date, 'now', () => now);
  const globals = { window, document, location: { origin, pathname: '/choi/' }, getComputedStyle: () => ({ visibility: 'visible' }) };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  t.after(() => {
    command('stop');
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return { command, win, listeners, events, deliver, closed: () => closed, advance: ms => { now += ms; } };
}

const open = ['daily:open', { panel: 'boss' }];

test('reads the first boss reply and its timestamp, then closes Hoạt động without other bus actions', t => {
  const f = fixture(t);
  assert.equal(f.command('start', { op: 'list' }).active, true);
  f.deliver({ kind: 'list', data: { rows: [] } });
  assert.equal(f.command('status').active, true);
  f.advance(250);
  f.deliver({ kind: 'boss', data: { next: '13:00', secs: 120, rows: [{ ...boss, extra: 'ignored' }] } });
  f.advance(100);
  f.deliver({ kind: 'boss', data: { next: '19:00', secs: 360, rows: [] } });
  const { active, done, next, secs, rows, readAt } = f.command('status');
  assert.deepEqual({ active, done, next, secs, rows, readAt }, { active: false, done: true, next: '13:00', secs: 120, rows: [boss], readAt: 1250 });
  assert.equal(f.win.hidden, true);
  assert.equal(f.closed(), 1);
  assert.equal(f.listeners.size, 0);
  assert.deepEqual(f.events, [open]);
});

test('subscribes before opening the boss tab, even when the reply is synchronous', t => {
  const f = fixture(t, { syncReply: { kind: 'boss', data: { next: '', secs: 0, rows: [] } } });
  const result = f.command('start', { op: 'list' });
  assert.equal(result.done, true);
  assert.deepEqual(result.rows, []);
  assert.equal(f.closed(), 1);
});

test('a boss list timeout ignores late replies, closes the window, and removes the listener', t => {
  const f = fixture(t);
  f.command('start', { op: 'list' });
  f.advance(4999);
  assert.equal(f.command('status').active, true);
  f.advance(2);
  f.deliver({ kind: 'boss', data: { next: '', secs: 0, rows: [] } });
  const result = f.command('status');
  assert.equal(result.active, false);
  assert.equal(result.rows, undefined);
  assert.equal(f.closed(), 1);
  assert.equal(f.listeners.size, 0);
  assert.deepEqual(f.events, [open]);
});

test('inspects the exact live monster and nearby live players without opening a window', t => {
  const f = fixture(t);
  const { game, scene } = window.vlcm;
  game.sceneId = boss.sceneId;
  game.channel = { id: 2 };
  scene.main = { id: 42, kind: 1, tx: 10, ty: 20, name: 'Ta' };
  const actor = { id: 500, cfgId: 400, kind: 3, tx: 11, ty: 20, name: boss.name, hp: 42 };
  scene.list = [scene.main, actor, { ...actor, id: 501, tx: 26, dead: true },
    { id: 9, kind: 1, tx: 26, ty: 20, hp: 5 }, { id: 10, kind: 1, tx: 27, ty: 20, hp: 5 },
    { id: 11, kind: 1, tx: 12, ty: 20, hp: 0 }];
  const { done, players, quarry, current } = f.command('inspect', boss);
  assert.deepEqual({ done, players, quarry, current }, {
    done: true, players: 1, quarry: { id: actor.id, cfgId: actor.cfgId, name: boss.name }, current: 2,
  });
  assert.deepEqual(f.events, []);
});

test('with a radius, finds the nearest live monster of that name around the character', t => {
  const f = fixture(t);
  const { game, scene } = window.vlcm;
  game.sceneId = 20002;
  game.channel = { id: 3 };
  scene.main = { id: 42, kind: 1, tx: 100, ty: 100, name: 'Ta' };
  const soc = { id: 700, cfgId: 66, kind: 3, tx: 150, ty: 60, name: 'Sóc báu [Hiếm]', hp: 10 };
  scene.list = [scene.main, soc, { ...soc, id: 701, tx: 199, ty: 100 }, { ...soc, id: 702, tx: 101, hp: 0 },
    { ...soc, id: 703, tx: 201, ty: 100 }, { ...soc, id: 704, tx: 102, name: 'Sóc Báu Con' }];
  const settings = { sceneId: 20002, name: 'Sóc Báu', radius: 99 };
  assert.deepEqual(f.command('inspect', settings).quarry, { id: 700, cfgId: 66, name: soc.name });
  scene.list = [scene.main, { ...soc, tx: 200 }];
  assert.equal(f.command('inspect', settings).quarry, null);
  assert.equal(f.command('inspect', { ...settings, radius: 100 }).message, 'Không đọc được vị trí nhân vật.');
  assert.deepEqual(f.events, []);
});

test('does not touch an already open Hoạt động window', t => {
  const f = fixture(t);
  f.win.hidden = false;
  assert.equal(f.command('start', { op: 'list' }).active, false);
  assert.equal(f.listeners.size, 0);
  assert.equal(f.closed(), 0);
  assert.deepEqual(f.events, []);
});
