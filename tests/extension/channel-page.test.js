import test from 'node:test';
import assert from 'node:assert/strict';
import { channelPage } from '../../extension/game/channel-page.mjs';
import { createDocument } from '../fake-dom.js';

function fixture(t) {
  const origin = 'https://h5.mongchiton.vn';
  const document = createDocument();
  document.visibilityState = 'visible';
  const picker = document.createElement('div');
  picker.hidden = true;
  picker.getClientRects = () => picker.hidden ? [] : [1];
  const rows = ['[Máy chủ 12]', 'Kênh 6', 'Kênh 1[ĐT][Đầy]', '3 Khu'].map((label, index) => {
    const row = document.createElement('button');
    row.textContent = label;
    row.disabled = index !== 3;
    row.getClientRects = picker.getClientRects;
    row.addEventListener('click', () => assert.fail('A channel row must not be clicked to dismiss the picker'));
    return row;
  });
  picker.querySelectorAll = selector => selector === '.ch-menu-list .ch-menu-item' ? rows : [];
  document.querySelectorAll = selector => selector === '.ch-menu' ? [picker] : [];
  const game = { self: { id: 42 }, channel: { id: 6 }, loading: false };
  const scene = { main: {} };
  const events = [];
  const bus = { emit(name, payload) {
    events.push([name, payload]);
    if (name === 'hud:button' && !picker.hidden) picker.hidden = true;
  } };
  const window = { vlcm: { game, scene, bus, socket: { open: true } } };
  const command = (name, settings) => channelPage(name, origin, 42, 'test', settings);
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
  return { command, game, scene, picker, rows, events, advance: ms => { now += ms; } };
}

const line = ['hud:button', { name: 'line' }];

test('reads channel IDs in picker order, including disabled rows, and closes the picker', t => {
  const f = fixture(t);
  assert.equal(f.command('start', { op: 'list' }).active, true);
  f.picker.hidden = false;
  const result = f.command('status');
  assert.equal(result.done, true);
  assert.deepEqual(result.channels, [6, 1, 3]);
  assert.equal(result.current, 6);
  assert.equal(f.picker.hidden, true);
  assert.deepEqual(f.events, [line, line]);
});

test('an unreadable channel list times out after five seconds for caller fallback', t => {
  const f = fixture(t);
  f.command('start', { op: 'list' });
  f.advance(4999);
  assert.equal(f.command('status').active, true);
  f.advance(1);
  const result = f.command('status');
  assert.equal(result.active, false);
  assert.equal(result.channels, null);
  assert.deepEqual(f.events, [line]);
});

test('an unrecognized label does not return a partial channel list', t => {
  const f = fixture(t);
  f.command('start', { op: 'list' });
  f.picker.hidden = false;
  f.rows[3].textContent = 'Không rõ';
  assert.equal(f.command('status').active, true);
  f.advance(5000);
  assert.equal(f.command('status').channels, null);
  assert.equal(f.picker.hidden, true);
});

test('confirms a channel change only when the channel and loaded map are both present', t => {
  const f = fixture(t);
  assert.equal(f.command('start', { op: 'change', channel: 3 }).active, true);
  f.game.channel.id = 3;
  f.game.loading = true;
  assert.equal(f.command('status').active, true);
  f.game.loading = false;
  f.scene.main = null;
  assert.equal(f.command('status').active, true);
  f.scene.main = {};
  const result = f.command('status');
  assert.equal(result.done, true);
  assert.equal(result.current, 3);
  assert.deepEqual(f.events, [['channel:change', { id: 3 }]]);
});

test('a refused channel change expires after twenty seconds without resending', t => {
  const f = fixture(t);
  f.command('start', { op: 'change', channel: 3 });
  f.advance(19_999);
  assert.equal(f.command('status').active, true);
  f.advance(1);
  const result = f.command('status');
  assert.equal(result.active, false);
  assert.equal(result.done, undefined);
  assert.match(result.message, /Không đổi được sang kênh 3/);
  assert.deepEqual(f.events, [['channel:change', { id: 3 }]]);
});
