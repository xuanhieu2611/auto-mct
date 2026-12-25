const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument } = require('../fake-dom.js');

const origin = 'https://h5.mongchiton.vn';
let supplyPage;
test.before(async () => { ({ supplyPage } = await import('../../extension/game/supply-page.mjs')); });

function fixture(t, { mischarge = 0, repairPrompt = false, copper = 600_000 } = {}) {
  const doc = createDocument();
  doc.visibilityState = 'visible';
  const node = (kind, label = '') => {
    const el = doc.createElement(kind);
    el.textContent = label;
    el.getClientRects = () => [{}];
    return el;
  };
  const win = node('div');
  const price = node('span');
  const repair = node('button', 'Sửa đặc biệt');
  const trade = node('button', '☞ Giao dịch');
  const prompt = node('div');
  let prompting = false;
  doc.querySelectorAll = selector => selector === '.eq-repair' ? (panel.visible ? [win] : [])
    : selector.includes('.it-prompt') && prompting ? [prompt] : [];
  win.querySelectorAll = sel => sel === '.eq-rp-special-price' ? [price] : sel === '.eq-rp-btn-special' ? [repair] : [];
  const def = new Map([[11, { name: 'Kiếm', kind: 2 }], [12, { name: 'Giày', kind: 2 }],
    [21, { name: 'Ninh Hoàn', kind: 3 }], [22, { name: 'Hồi Khí Đơn', kind: 3 }]]);
  const slots = new Map([[1, { slot: 1, id: 11, durMax: 10, dur: 0 }], [2, { slot: 2, id: 12, durMax: 0, dur: 0 }],
    [15, { slot: 15, id: 11, durMax: 10, dur: 0, count: 1 }], [101, { slot: 101, id: 21, count: 3 }],
    [102, { slot: 102, id: 21, count: 2 }]]);
  const actions = [];
  const add = (id, count) => {
    const slot = 100 + id;
    slots.set(slot, { slot, id, count: (slots.get(slot)?.count ?? 0) + count });
  };
  const shopItems = [{ id: 21, price: 14 }, { id: 22, price: 7 }];
  const bag = {
    slots, copper, shop: null,
    def: id => def.get(id),
    countOf: id => [...slots.values()].filter(item => item.slot >= 100 && item.id === id).reduce((sum, item) => sum + item.count, 0),
    closeShop() { this.shop = null; },
    buy(id, count) {
      actions.push(['buy', id, count]);
      add(id, count);
      const base = shopItems.find(item => item.id === id).price * count;
      this.copper -= base + Math.floor(base / 10) + mischarge;
    },
  };
  const listeners = [];
  const emit = (event, data) => listeners.forEach(listener => listener(event, data));
  const setQuote = amount => {
    price.textContent = `${amount.toLocaleString('vi-VN')}+${Math.floor(amount / 10).toLocaleString('vi-VN')}`;
    emit('repairInfo', { normal: 100, special: amount });
  };
  const panel = {
    visible: false, npcId: 0, store: { onChange: listener => listeners.push(listener) },
    close() { this.visible = false; },
  };
  listeners.push(event => { if (event === 'repairDone') panel.close(); });
  repair.addEventListener('click', () => {
    actions.push(['repair']);
    if (repairPrompt) prompting = true;
  });
  const dialog = {
    isOpen: false, npcId: 0, listEl: { querySelectorAll: sel => sel === '.npc-func' ? [trade] : [] },
    close() { this.isOpen = false; },
  };
  trade.addEventListener('click', () => {
    actions.push(['trade', dialog.npcId]);
    bag.shop = { npcId: dialog.npcId, items: shopItems };
    dialog.close();
  });
  const actors = [1638, 1639].map(cfgId => ({ cfgId, kind: 2, tx: 39, ty: 92 }));
  const client = {
    socket: { open: true },
    scene: { info: { id: 20002 }, main: { tx: 40, ty: 92 }, chars: new Map(actors.map(actor => [0xc0000000 + actor.cfgId, actor])) },
    game: {
      self: { id: 10 }, canAct: true, items: { store: bag }, equip: { repair: panel }, tasks: { dialog }, siege: { taxRate: () => 0.1 },
      interact(actor) { actions.push(['interact', actor.cfgId]); dialog.npcId = actor.cfgId; dialog.isOpen = true; },
    },
    bus: { emit(event, { npcId }) {
      assert.equal(event, 'equip:repair-open');
      assert.equal(npcId, 1638);
      actions.push(['repair-open']);
      panel.npcId = npcId;
      panel.visible = true;
      price.textContent = '0';
    } },
  };
  const globals = { window: { vlcm: client }, location: { origin, pathname: '/choi/' }, document: doc, getComputedStyle: () => ({ visibility: 'visible' }) };
  const previous = Object.fromEntries(Object.keys(globals).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const call = (command, settings, characterId = 10) => supplyPage(command, origin, characterId, 'supply-fixture', settings);
  t.after(() => {
    call('stop');
    for (const [k, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, k, descriptor);
      else delete globalThis[k];
    }
  });
  const poll = () => call('status');
  const open = settings => {
    assert.equal(call('start', settings).active, true);
    assert.equal(poll().active, true); // Giao dịch
    assert.equal(poll().active, true); // Shop opens, or asks for the repair quote.
  };
  return { call, open, poll, client, actions, bag, panel, slots, setQuote, emit, price, shopItems };
}

test('x2 use is pinned to the training run, rechecks every EXP buff and cooldown, and takes the lowest bag slot', t => {
  const { call, client, bag, slots, actions } = fixture(t);
  for (const [slot, id] of [[1, 1101], [130, 1101], [114, 1101], [100, 1216], [101, 1217]]) {
    slots.set(slot, { slot, id, count: 1 });
  }
  let list = [];
  client.game.buffStore = { selfId: 10, holder: id => { assert.equal(id, 10); return { list }; } };
  let cooldown = 0;
  bag.cooldownLeft = id => { assert.equal(id, 1101); return cooldown; };
  bag.use = (slot, count) => actions.push(['use', slot, count]);
  const run = { runId: 'other-run', expState: () => ({ ready: true, prompted: false }) };
  window[Symbol.for('auto-mct.combat-run')] = run;
  const use = () => call('exp-use', { count: 2 });
  assert.equal(use().sent, undefined);
  run.runId = 'supply-fixture';
  for (const id of [1101, 1216, 1217]) {
    list = [{ id }];
    assert.equal(call('exp-read').expBuff, true);
    assert.equal(use().sent, undefined);
  }
  list = [];
  cooldown = 230;
  assert.equal(call('exp-read').cooldown, 230);
  assert.equal(use().sent, undefined);
  cooldown = 0;
  assert.equal(call('exp-read').count, 2);
  assert.equal(use().sent, true);
  assert.deepEqual(actions, [['use', 114, 1]]);
  let off = 0;
  run.expOff = () => off++;
  call('exp-off');
  assert.equal(off, 1);
  run.runId = 'other-run';
  call('exp-off');
  assert.equal(off, 1, 'another run keeps its pill');
});

test('Đá Mài use checks the pinned run, bag count and worn durability before using the lowest bag slot', t => {
  const { call, bag, slots, actions } = fixture(t);
  for (const slot of [15, 140, 131]) slots.set(slot, { id: 1018, slot, count: 1 });
  let prompted = false;
  let pending = false;
  const run = { runId: 'other-run', stoneState: () => ({ ready: true, prompted }), stonePending: value => { pending = value; } };
  window[Symbol.for('auto-mct.combat-run')] = run;
  bag.use = (slot, count) => {
    assert.equal(pending, true);
    actions.push(['use', slot, count]);
    slots.delete(slot);
    slots.get(1).dur = 10;
  };
  const use = (count = 2) => call('stone-use', { count });
  assert.equal(use().sent, undefined);
  run.runId = 'supply-fixture';
  assert.equal(use(3).sent, undefined);
  slots.get(1).dur = 1;
  assert.equal(use().sent, undefined);
  slots.get(1).dur = 0;
  prompted = true;
  assert.equal(use().prompted, true);
  prompted = false;
  assert.equal(call('stone-read').count, 2);
  assert.equal(use().sent, true);
  const result = call('stone-read', { confirmingCount: 2 });
  assert.equal(result.count, 1);
  assert.deepEqual(result.broken, []);
  assert.equal(pending, false);
  assert.deepEqual(actions, [['use', 131, 1]]);
});

const repairSettings = { op: 'repair', cap: 500_000 };
const buySettings = { op: 'buy', cap: 53, items: [{ name: 'Ninh Hoàn', count: 7 }, { name: 'Hồi Khí Đơn', count: 3 }] };

test('read reports broken body gear, total bag counts by name, and copper without acting', t => {
  const f = fixture(t);
  const result = f.call('read', { op: 'read', names: ['Ninh Hoàn', 'Hồi Khí Đơn'] });
  assert.deepEqual(result.broken, [{ slot: 1, name: 'Kiếm' }]);
  assert.deepEqual(result.counts, { 'Ninh Hoàn': 5, 'Hồi Khí Đơn': 0 });
  assert.equal(result.copper, 600_000);
  assert.equal(result.repairStoneCount, 0);
  assert.deepEqual(f.actions, []);
});

test('NPC repair does not open or spend when a Đá Mài is in the bag', t => {
  const f = fixture(t);
  const addStone = () => f.slots.set(130, { id: 1018, slot: 130, count: 1 });
  addStone();
  assert.equal(f.call('read').repairStoneCount, 1);
  assert.match(f.call('start', repairSettings).message, /Đá Mài/);
  assert.deepEqual(f.actions, []);
  f.slots.delete(130);
  f.open(repairSettings);
  f.setQuote(120_001);
  assert.equal(f.poll().active, true);
  addStone();
  assert.match(f.poll().message, /Đá Mài/);
  assert.equal(f.actions.some(([action]) => action === 'repair'), false);
});

test('repair refuses a quote whose taxed total exceeds the cap', t => {
  const f = fixture(t);
  f.open(repairSettings);
  assert.equal(f.poll().active, true); // Ignore the zero placeholder before repairInfo.
  f.setQuote(460_000);
  const result = f.poll();
  assert.match(result.message, /506\.000.*500\.000/);
  assert.equal(result.done, false);
  assert.equal(result.uncertain, false);
  assert.deepEqual(f.actions, [['interact', 1638], ['trade', 1638], ['repair-open']]);
  assert.equal(f.panel.visible, false);
  assert.equal(f.bag.shop, null);
});

test('repair presses once at the quoted taxed price and requires repairDone, durability and copper', t => {
  const f = fixture(t);
  f.open(repairSettings);
  f.setQuote(120_001);
  assert.equal(f.poll().pressedPrice, null); // Quote, but do not press yet.
  assert.equal(f.poll().pressedPrice, 132_001);
  f.slots.get(1).dur = 10;
  f.bag.copper -= 132_001;
  assert.equal(f.poll().active, true); // Durability and balance alone are not confirmation.
  f.emit('repairDone');
  const result = f.poll();
  assert.equal(result.done, true);
  assert.equal(result.uncertain, false);
  assert.equal(result.spent, 132_001);
  assert.equal(result.pressedPrice, 132_001);
  assert.equal(f.bag.shop, null);
  assert.deepEqual(f.actions.filter(([action]) => action === 'repair'), [['repair']]);
});

test('repair never presses when the quote changes before the press', t => {
  const f = fixture(t);
  f.open(repairSettings);
  f.setQuote(120_001);
  assert.equal(f.poll().active, true);
  f.setQuote(130_001);
  const result = f.poll();
  assert.match(result.message, /giá.*đã thay đổi/i);
  assert.equal(result.pressedPrice, null);
  assert.equal(result.uncertain, false);
  assert.equal(f.actions.some(([action]) => action === 'repair'), false);
});

test('repair rereads the displayed price even if the store quote did not change', t => {
  const f = fixture(t);
  f.open(repairSettings);
  f.setQuote(120_001);
  assert.equal(f.poll().active, true);
  f.price.textContent = '120.001+12.001';
  assert.equal(f.poll().done, false);
  assert.equal(f.actions.some(([action]) => action === 'repair'), false);
});

test('a dialog after repair stops as uncertain, without answering or retrying', t => {
  const f = fixture(t, { repairPrompt: true });
  f.open(repairSettings);
  f.setQuote(120_001);
  assert.equal(f.poll().active, true);
  const result = f.poll();
  assert.equal(result.uncertain, true);
  assert.equal(result.prompted, true);
  assert.equal(result.done, false);
  assert.equal(f.poll().active, false);
  assert.deepEqual(f.actions.filter(([action]) => action === 'repair'), [['repair']]);
  assert.equal(f.panel.visible, false);
  assert.equal(f.bag.shop, null);
});

test('buy tops up each potion once, uses the taxed total, and notes missing items', t => {
  const f = fixture(t);
  f.open({ ...buySettings, items: [{ name: 'Không bán', count: 1 }, ...buySettings.items] });
  assert.equal(f.poll().active, true);
  assert.deepEqual(f.actions, [['interact', 1639], ['trade', 1639], ['buy', 21, 2]]);
  assert.equal(f.poll().active, true);
  const result = f.poll();
  assert.equal(result.done, true);
  assert.equal(result.spent, 53);
  assert.deepEqual(result.notes, ['Cửa hàng không bán Không bán.']);
  assert.deepEqual(f.actions.slice(2), [['buy', 21, 2], ['buy', 22, 3]]);
  assert.equal(f.bag.shop, null);
});

test('buy stops before crossing the trip cap after a confirmed purchase', t => {
  const f = fixture(t);
  f.open({ ...buySettings, cap: 52 });
  assert.equal(f.poll().active, true);
  const result = f.poll();
  assert.equal(result.done, false);
  assert.equal(result.uncertain, false);
  assert.equal(result.spent, 30);
  assert.match(result.message, /vượt mức 52 đồng/);
  assert.deepEqual(f.actions.slice(2), [['buy', 21, 2]]);
  assert.equal(f.bag.shop, null);
});

test('buy stops as uncertain on a mismatched copper drop without buying the next potion', t => {
  const f = fixture(t, { mischarge: 1 });
  f.open(buySettings);
  assert.equal(f.poll().active, true);
  const result = f.poll();
  assert.equal(result.done, false);
  assert.equal(result.uncertain, true);
  assert.equal(f.poll().active, false);
  assert.deepEqual(f.actions.slice(2), [['buy', 21, 2]]);
  assert.equal(f.bag.shop, null);
});

test('spending requires the correct NPC nearby and a stop cannot advance a run', t => {
  const f = fixture(t);
  f.client.scene.main.tx = 100;
  assert.equal(f.call('start', repairSettings).active, false);
  assert.deepEqual(f.actions, []);
  f.client.scene.main.tx = 40;
  f.open(repairSettings);
  f.setQuote(120_001);
  assert.equal(f.poll().active, true);
  assert.equal(f.call('status', undefined, 999).active, false);
  assert.equal(f.call('stop').active, false);
  assert.equal(f.poll().active, false);
  assert.equal(f.actions.some(([action]) => action === 'repair'), false);
});
