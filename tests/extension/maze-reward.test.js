const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { test } = require('node:test');

const origin = 'https://h5.mongchiton.vn';
const load = import('../../extension/game/maze-reward-page.mjs');
const rewardOption = () => ({ id: 24, name: 'Nhận kinh nghiệm' });

async function fixture(t, { menu = [rewardOption()], sceneId = 20191 } = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 0 });
  const { mazeRewardPage } = await load;
  const bus = new EventEmitter();
  const actor = { kind: 2, cfgId: 1740, tx: 86, ty: 64 };
  const scene = { info: { id: sceneId }, chars: new Map([[0xc0000000 + 1740, actor]]), main: { tx: 84, ty: 64 } };
  const calls = [];
  const game = {
    self: { id: 3 }, attr: { level: 90, exp: 400 }, loadSeq: 2, canAct: true,
    interact(target) {
      calls.push(['interact', target.cfgId]);
      bus.emit('npc:menu-open', { npcId: target.cfgId, menu: { funcs: menu }, handled: false });
    },
  };
  bus.on('npc:function', event => {
    calls.push(['function', event.npcId, event.func]);
    event.handled = true;
  });
  const state = { prompt: false };
  const globals = {
    window: { vlcm: { game, scene, bus, socket: { open: true } } },
    location: { origin, pathname: '/choi/' },
    document: { visibilityState: 'visible', querySelectorAll: () => state.prompt ? [{ matches: () => false, getClientRects: () => [1] }] : [] },
    getComputedStyle: () => ({ visibility: 'visible' }),
  };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  t.after(() => {
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return { game, state, bus, calls, command: (command, loadSeq = 2, experience) => mazeRewardPage(command, origin, 3, 'maze', { loadSeq, experience }) };
}

test('floor 16 uses the matching native NPC action once and waits for experience', async t => {
  const f = await fixture(t);
  assert.equal(f.command('start').active, true);
  assert.equal(f.command('status').active, true);
  assert.equal(f.command('status').active, true);
  assert.deepEqual(f.calls, [['interact', 1740], ['function', 1740, 24]]);
  f.game.attr.exp++;
  assert.equal(f.command('status').claimed, true);
  assert.equal(f.bus.listenerCount('npc:menu-open'), 0);
});

test('floor 16 accepts an earlier XP gain or level-up without requiring a second gain after the NPC action', async t => {
  const f = await fixture(t);
  for (const experience of [{ level: 90, exp: 399 }, { level: 89, exp: 900 }]) {
    f.calls.length = 0;
    assert.equal(f.command('start', 2, experience).active, true);
    assert.equal(f.command('status').active, true);
    assert.equal(f.command('status').claimed, true);
    assert.deepEqual(f.calls, [['interact', 1740], ['function', 1740, 24]]);
  }
});

test('floor 16 does not choose an ambiguous option or use a stale map load', async t => {
  const f = await fixture(t, { menu: [rewardOption(), rewardOption()] });
  assert.equal(f.command('start', 1).active, false);
  assert.equal(f.command('start').active, true);
  for (let i = 0; i < 5; i++) {
    t.mock.timers.tick(1000);
    assert.equal(f.command('status').active, i !== 4);
  }
  assert.deepEqual(f.calls, [['interact', 1740]]);
  assert.equal(f.bus.listenerCount('npc:menu-open'), 0);
});

test('floor 16 never retries a claim with no experience change', async t => {
  const f = await fixture(t);
  f.command('start');
  f.command('status');
  for (let i = 0; i < 5; i++) {
    t.mock.timers.tick(1000);
    const result = f.command('status');
    if (i === 4) assert.equal(result.claimed, false);
    assert.equal(result.active, i !== 4);
  }
  assert.deepEqual(f.calls, [['interact', 1740], ['function', 1740, 24]]);
});

test('floor 16 does not send the claim if a prompt appears', async t => {
  const f = await fixture(t);
  f.command('start');
  f.state.prompt = true;
  assert.equal(f.command('status').claimed, false);
  assert.deepEqual(f.calls, [['interact', 1740]]);
});
