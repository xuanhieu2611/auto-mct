import test from 'node:test';
import assert from 'node:assert/strict';
import { dungeonEntryPage } from '../../extension/game/dungeon-entry-page.mjs';
import { DOANH_TRAI_ENTRY, needsDoanhTraiEntry } from '../../extension/routines/dungeon-entry.mjs';

test('Doanh Trại entry starts only from Tương Dương for the selected dungeon', () => {
  assert.equal(needsDoanhTraiEntry('doanh-trai', 20002), true);
  assert.equal(needsDoanhTraiEntry('doanh-trai', 20060), false);
  assert.equal(needsDoanhTraiEntry('doanh-trai', null), false);
  assert.equal(needsDoanhTraiEntry('lien-tram', 20002), false);
});

test('the observed entry uses the normal mode and Sơ difficulty', () => {
  assert.deepEqual(DOANH_TRAI_ENTRY, {
    townSceneId: 20002, npcId: 1656, npcName: 'Truyền Tống',
    dungeonSceneId: 20060, mode: 1, difficulty: 0,
  });
});

function pageFixture(t) {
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
    scripts: [{ src: 'https://cdn-mct.tepaylink.vn/h5/v/0d9fd47ae15f/src/main.js' }],
  });
  const panel = node();
  const row = node('', { button: true, click: () => row.classes.add('is-selected') });
  const add = (root, selector, child) => root.queries.set(selector, [child]);
  add(row, '.pb-col-name', { firstChild: node('Doanh Trại') });
  add(row, '.pb-col-level', node('25cấp'));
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
  const game = { self: { id: 42 }, canAct: true, attr: { level: 25 }, interact(actor) {
    assert.equal(actor, npc);
    bus.emit('npc:menu-open', { npcId: 1656, menu: { funcs: [{ id: 16, name: 'Phó bản' }] } });
  } };
  const globals = { window: { vlcm: { game, scene, bus, socket: { open: true } } }, location: { origin, pathname: '/choi/' },
    document: doc, getComputedStyle: () => ({ visibility: 'visible' }) };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const command = name => dungeonEntryPage(name, origin, 42, 'fixture', DOANH_TRAI_ENTRY);
  t.after(() => {
    command('stop');
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return { command, mode, scene, submissions: () => submissions };
}

test('native list entry selects Sơ and clicks Vào only once, then verifies floor 1', t => {
  const { command, scene, submissions } = pageFixture(t);
  for (const name of ['start', 'status', 'status', 'status', 'status']) assert.equal(command(name).active, true);
  assert.equal(submissions(), 1);
  scene.info.id = 20060;
  assert.equal(command('status').arrived, true);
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
