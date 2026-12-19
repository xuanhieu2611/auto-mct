import test from 'node:test';
import assert from 'node:assert/strict';
import { dungeonEntryPage } from '../../extension/game/dungeon-entry-page.mjs';
import { townDungeonEntry } from '../../extension/routines/dungeon-entry.mjs';

test('town entry is limited to the configured dungeons, mode Thường and difficulty Sơ', () => {
  for (const [id, scene, level] of [['lien-tram', 20032, 15], ['thien-quan', 20038, 20], ['doanh-trai', 20060, 25], ['luong-nghi', 20176, 35]]) {
    const entry = townDungeonEntry(id, 20002);
    assert.deepEqual([entry.npcId, entry.dungeonSceneId, entry.level, entry.mode, entry.difficulty], [1656, scene, level, 1, 0]);
    assert.equal(townDungeonEntry(id, scene), null);
  }
  assert.equal(townDungeonEntry('phu-tu', 20002), null);
});

function pageFixture(t, id = 'doanh-trai') {
  const entry = townDungeonEntry(id, 20002);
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
  add(row, '.pb-col-name', { firstChild: node(entry.rowName) });
  add(row, '.pb-col-level', node(`${entry.level}cấp`));
  add(row, '.pb-col-team', node(entry.group));
  add(row, '.pb-col-count', node('0/2lần'));
  add(panel, '.pb-row', row);
  add(panel, '.pb-check', node('', { button: true, click: () => add(panel, '.pb-check.is-on', node()) }));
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
  const game = { self: { id: 42 }, canAct: true, attr: { level: 89 }, interact(actor) {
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
  return { command, mode, scene, showPartyPrompt: () => add(doc, '.pb-ask', node()), submissions: () => submissions };
}

test('native list entry without a build check selects Sơ, clicks Vào once, and verifies floor 1', t => {
  const { command, scene, submissions } = pageFixture(t);
  for (const name of ['start', 'status', 'status', 'status', 'status']) assert.equal(command(name).active, true);
  assert.equal(submissions(), 1);
  scene.info.id = 20060;
  assert.equal(command('status').arrived, true);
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
  assert.deepEqual(command('status'), { active: false, arrived: true, message: 'Đã vào Thiên Quan 1.' });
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
