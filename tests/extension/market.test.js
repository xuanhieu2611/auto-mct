const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument } = require('../fake-dom.js');

const rules = import('../../extension/routines/market.mjs');
const loadPage = import('../../extension/game/stall-page.mjs');
const loadSession = import('../../extension/runner/market-session.mjs');
const loadPanel = import('../../extension/side-panel/market-panel.mjs');

const ORIGIN = 'https://h5.mongchiton.vn';
const ME = 7;
const lot = (over = {}) => ({ owner: 50, seller: 'An', slot: 40, lot: 900, id: 300, count: 10, copper: 1000, gold: 0, plain: true, ...over });
const settingsWith = (item = {}, over = {}) => ({
  items: [{ name: 'Hoa Hồng', id: null, currency: 'dong', maxPrice: 200, target: 30, ...item }],
  buy: true, cap: { dong: 10_000, tpoint: 100 }, floor: { dong: 500, tpoint: 0 }, everyMinutes: 5, ...over,
});
const money = { have: 0, balance: 100_000, spent: 0, cap: 10_000, floor: 0 };

test('the cheapest lot per piece is bought first, not the cheapest lot', async () => {
  const { nextLot, normalizeMarketSettings } = await rules;
  const [item] = normalizeMarketSettings(settingsWith()).items;
  const small = lot({ lot: 1, count: 1, copper: 150 });
  const big = lot({ lot: 2, count: 20, copper: 2000 });
  assert.equal(nextLot(item, [small, big], money).lot, big);
  assert.equal(nextLot({ ...item, target: 5 }, [small, big], money).lot, small, 'a lot over the count still wanted is passed over');
  assert.equal(nextLot(item, [small, big], { ...money, cap: 1999 }).lot, small, 'so is one over what may be spent today');
  assert.equal(nextLot(item, [small, big], { ...money, balance: 2000, floor: 1 }).lot, small, 'and one that breaks the balance to keep');
  assert.match(nextLot(item, [small, big], { ...money, have: 30 }).reason, /Đã đủ/);
  assert.match(nextLot({ ...item, maxPrice: 99 }, [small, big], money).reason, /cao hơn/);
  assert.match(nextLot(item, [small, big], { ...money, spent: 10_000 }).reason, /mức chi hôm nay/);
});

test('lots in both currencies, in the other one, not plain, or of another ID are never offered', async () => {
  const { comparable, normalizeMarketSettings } = await rules;
  const [item] = normalizeMarketSettings(settingsWith({ id: 300 })).items;
  const id = [{ ...item, id: 300 }][0];
  const odd = [lot({ gold: 1 }), lot({ copper: 0, gold: 5 }), lot({ copper: 0 }), lot({ plain: false }), lot({ id: 301 }), lot({ count: 0 })];
  assert.deepEqual(comparable(id, odd), []);
  assert.equal(comparable({ ...id, currency: 'tpoint' }, odd).length, 1);
});

test('buying needs a price, a count, a daily cap, and a balance to keep; looking at prices needs only a name', async () => {
  const { marketProblem, normalizeMarketSettings } = await rules;
  const problem = value => marketProblem(normalizeMarketSettings(value));
  assert.equal(problem(settingsWith()), null);
  assert.match(problem(null), /Thêm ít nhất/);
  assert.equal(problem({ items: [{ name: 'Hoa Hồng' }] }), null);
  assert.match(problem(settingsWith({ maxPrice: 0 })), /giá cao nhất/);
  assert.match(problem(settingsWith({ target: 1.5 })), /số lượng/);
  assert.match(problem(settingsWith({}, { cap: { dong: null, tpoint: 5 } })), /tối đa mỗi ngày bằng đồng/);
  assert.match(problem(settingsWith({}, { floor: { dong: null } })), /luôn giữ lại/);
  assert.equal(normalizeMarketSettings(null).buy, false, 'buying is off by default');
});

test('the search key fits the game\'s box, and the day\'s spending starts over at midnight in Vietnam', async () => {
  const { searchKey, spentToday } = await rules;
  assert.equal(searchKey('Hoa Hồng'), 'Hoa Hồng');
  assert.equal(searchKey('Kinh Nghiệm Đơn x2'), 'Kinh Nghiệm');
  const night = Date.parse('2026-12-23T16:59:00Z');
  const record = { day: '2026-12-23', dong: 400, tpoint: 3 };
  assert.deepEqual(spentToday(record, night), record);
  assert.deepEqual(spentToday(record, night + 120_000), { day: '2026-12-24', dong: 0, tpoint: 0 });
});

// The parts of the client's stall code the page uses, with a server that answers when told to.
function gameWith({ rows, copper = 50_000, gold = 100, bagCount = 0 } = {}) {
  const defs = new Map([[300, { name: 'Hoa Hồng', kind: 6 }], [301, { name: 'Kiếm Gỗ', kind: 2 }]]);
  const listeners = [];
  const slots = new Map(bagCount ? [[40, { slot: 40, id: 300, count: bagCount }]] : []);
  const bag = {
    slots, copper, def: id => defs.get(id), askDefs() {}, freeSlots: () => 5,
    countOf: id => [...slots.values()].filter(item => item.id === id).reduce((sum, item) => sum + item.count, 0),
    onChange: listener => listeners.push(listener),
    emit: event => listeners.forEach(listener => listener(event)),
  };
  const sent = [];
  const book = { market: { pages: 0, page: 0, rows: [] }, shop: null, dropShop() { book.shop = null; } };
  const shop = (owner, list) => {
    book.shop = { owner, ownerName: 'An', rows: list };
  };
  const row = (over = {}) => ({ item: { slot: 40, id: 300, count: 10, bind: false, stars: [], opts: [], gems: [], ...over.item }, copper: 1000, gold: 0, lot: 900, ...over, ...(over.item && { item: { slot: 40, id: 300, count: 10, bind: false, stars: [], opts: [], gems: [], ...over.item } }) });
  const text = value => ({ textContent: value });
  const parts = {};
  const button = { clicks: 0, click() { button.clicks++; buyPrompt.visible = false; sent.push(['buy', parts.lot]); } };
  const buyPrompt = {
    visible: false, hide() { buyPrompt.visible = false; },
    root: {
      querySelectorAll: () => [button],
      querySelector: selector => text(selector === '.st-p-count' ? String(parts.lot.item.count)
        : Number(selector.includes('copper') ? parts.lot.copper : parts.lot.gold).toLocaleString('en-US')),
    },
  };
  const other = {
    visible: false, close() { other.visible = false; book.shop = null; },
    hooks: { askBuy(chosen) { parts.lot = chosen; buyPrompt.visible = true; } },
  };
  const wallet = { known: true, gold, locked: 5 };
  const game = {
    self: { id: ME }, loading: false, items: { store: bag }, mall: { store: { wallet } },
    stall: {
      book,
      view(owner) { other.visible = true; book.shop = null; sent.push(['open', owner]); },
      panels: { market: { visible: false, hooks: { ask: (...args) => sent.push(['search', ...args]) } }, other, mine: { visible: false }, showPrompt: { visible: false }, buyPrompt },
    },
  };
  const socket = { open: true, send: (op, write) => write({ i32: value => sent.push(['send', op, value]) }) };
  const window = { vlcm: { game, scene: { main: { dead: false } }, socket } };
  const got = (count) => {
    slots.set(99, { slot: 99, id: 300, count: (slots.get(99)?.count ?? 0) + count });
    bag.emit('bag');
  };
  const pay = (amount) => { bag.copper -= amount; bag.emit('self'); };
  return { window, game, bag, book, shop, row, rows, sent, button, other, buyPrompt, wallet, socket, got, pay };
}

async function onPage(t, options) {
  const { stallPage } = await loadPage;
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const fake = gameWith(options);
  let at = 10_000;
  const globals = { window: fake.window, location: { origin: ORIGIN, pathname: '/choi/' }, performance: { now: () => at } };
  const saved = Object.fromEntries(Object.keys(globals).map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  for (const [name, value] of Object.entries(globals)) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  t.after(() => {
    for (const [name, descriptor] of Object.entries(saved)) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
  });
  const run = (command, settings) => stallPage(command, ORIGIN, ME, 'r', settings);
  return { ...fake, run, start: settings => run('start', settings), poll: () => run('status'), later: (ms) => { at += ms; } };
}
const buying = (over = {}) => ({ op: 'buy', owner: 50, name: 'Hoa Hồng', floor: 0, lot: lot(over) });

test('a search and a view report other players\' matching goods without opening a window', async (t) => {
  const g = await onPage(t);
  assert.equal(g.start({ op: 'search', key: 'Hoa Hồng', page: 1 }).active, true);
  assert.deepEqual(g.sent.at(-1), ['search', 1, 1, 'Hoa Hồng']);
  assert.equal(g.poll().active, true);
  g.book.market = { pages: 1, page: 1, rows: [{ id: 50, items: 2 }, { id: ME, items: 1 }, { id: 51, items: 0 }] };
  assert.deepEqual(g.poll().stalls, [50]);
  g.start({ op: 'view', owner: 50, name: 'Hoa Hồng' });
  assert.deepEqual(g.sent.at(-1), ['send', 2123, 50]);
  g.shop(50, [g.row(), g.row({ lot: 901, item: { slot: 41, id: 301 } }), g.row({ lot: 902, item: { slot: 42, bind: true } })]);
  const { lots } = g.poll();
  assert.deepEqual(lots.map(({ lot: id, plain }) => [id, plain]), [[900, true], [902, false]]);
  assert.equal(g.other.visible, false);
  assert.equal(g.start({ op: 'view', owner: 51, name: 'Hoa Hồng' }).retry, true, 'no faster than the client');
  g.later(400);
  assert.equal(g.start({ op: 'view', owner: 51, name: 'Hoa Hồng' }).active, true);
});

test('a purchase presses Mua once and is confirmed by the exact lot and price', async (t) => {
  const g = await onPage(t, { bagCount: 3 });
  g.start(buying());
  assert.equal(g.button.clicks, 0);
  g.shop(50, [g.row()]);
  assert.equal(g.poll().sent, true);
  assert.equal(g.button.clicks, 1);
  assert.equal(g.buyPrompt.visible, false);
  g.got(10);
  assert.equal(g.poll().active, true, 'goods without the payment aren\'t enough');
  g.pay(1000);
  const result = g.poll();
  assert.deepEqual([result.done, result.uncertain], [true, false]);
  assert.equal(g.other.visible, false, 'the window it opened is closed again');
  assert.equal(g.button.clicks, 1);
});

test('potions drunk and đồng picked up during a purchase don\'t blur it, but losing more than the price does', async (t) => {
  const g = await onPage(t, { bagCount: 3 });
  g.start(buying());
  g.shop(50, [g.row()]);
  g.poll();
  g.got(10);
  g.bag.slots.get(40).count--;
  g.bag.emit('bag');
  g.pay(400); // 1000 paid and 600 looted, told as one change
  assert.equal(g.poll().active, true);
  t.mock.timers.setTime(2500);
  assert.equal(g.poll().done, true);

  g.start(buying());
  g.shop(50, [g.row()]);
  g.poll();
  g.got(10);
  g.pay(1500);
  g.poll();
  t.mock.timers.setTime(5500);
  const wrong = g.poll();
  assert.deepEqual([wrong.done, wrong.uncertain], [false, true]);
});

test('TPoint must fall by exactly the price', async (t) => {
  const g = await onPage(t);
  const tpoint = { copper: 0, gold: 20 };
  g.start(buying(tpoint));
  g.shop(50, [g.row(tpoint)]);
  g.poll();
  g.got(10);
  g.wallet.gold -= 10;
  assert.equal(g.poll().active, true);
  g.wallet.gold -= 10;
  assert.equal(g.poll().done, true);
  g.start({ ...buying(tpoint), floor: 61 });
  g.shop(50, [g.row(tpoint)]);
  assert.match(g.poll().message, /Không đủ tiền/);
  assert.equal(g.button.clicks, 1);
});

test('a changed or missing lot is never bought', async (t) => {
  const g = await onPage(t);
  for (const change of [{ copper: 1001 }, { gold: 1 }, { lot: 901 }, { item: { count: 9 } }, { item: { id: 301 } }, { item: { bind: true } }, { item: { slot: 41 } }]) {
    g.start(buying());
    g.shop(50, [g.row(change)]);
    assert.equal(g.poll().gone, true, JSON.stringify(change));
  }
  assert.equal(g.button.clicks, 0);
});

test('a full bag, a player\'s own stall window, or an odd prompt stops a purchase before it is sent', async (t) => {
  const g = await onPage(t);
  g.game.stall.panels.market.visible = true;
  assert.equal(g.start(buying()).retry, true);
  g.game.stall.panels.market.visible = false;
  g.bag.freeSlots = () => 0;
  g.start(buying());
  g.shop(50, [g.row()]);
  assert.equal(g.poll().full, true);
  g.bag.freeSlots = () => 1;
  g.other.hooks.askBuy = () => {};
  g.start(buying());
  g.shop(50, [g.row()]);
  assert.equal(g.poll().uncertain, false);
  assert.equal(g.button.clicks, 0);
});

test('no confirmation, a lost connection, or silence after pressing Mua ends as uncertain', async (t) => {
  const g = await onPage(t);
  const press = () => {
    g.start(buying());
    g.shop(50, [g.row()]);
    assert.equal(g.poll().sent, true);
  };
  press();
  g.socket.open = false;
  assert.equal(g.poll().uncertain, true);
  g.socket.open = true;
  press();
  t.mock.timers.setTime(11_000);
  assert.equal(g.poll().uncertain, true);
  press();
  t.mock.timers.tick(2100);
  assert.match(g.poll().message, /Không còn/);
  assert.equal(g.button.clicks, 3);
});

// A market the session can walk through: stalls by owner, and a purchase that goes as `onBuy` says.
function marketplace({ stalls, onBuy = () => ({ done: true }), have = 0, dong = 100_000 }) {
  const calls = [];
  const state = { have, dong, bought: [], live: null, characterId: ME, target: true };
  const off = extra => ({ active: false, done: false, uncertain: false, message: '', ...extra });
  const staller = {
    prepare: async () => (state.target ? { target: { tabId: 1, documentId: 'd', origin: ORIGIN, characterId: state.characterId } } : { target: null, message: 'Chờ game.' }),
    async command(_target, _runId, name, settings = {}) {
      if (name === 'read') return off({ done: true, facts: { bag: { 'Hoa Hồng': [{ id: 300, count: state.have }] }, copper: state.dong, tpoint: 50 } });
      if (name === 'start') {
        calls.push(settings);
        if (settings.op === 'search') return off({ done: true, pages: 1, stalls: Object.keys(stalls).map(Number) });
        if (settings.op === 'view') return off({ done: true, lots: stalls[settings.owner] });
        state.live = settings.lot;
        return { active: true, message: 'Đang mua…', sent: false };
      }
      if (name === 'stop') return off();
      const result = await onBuy(state.live, state);
      if (result.done) {
        state.bought.push(state.live.lot);
        state.have += state.live.count;
        state.dong -= state.live.copper;
      }
      return { ...off(), ...result };
    },
  };
  return { staller, state, calls };
}
function memory(initial = {}) {
  const data = structuredClone(initial);
  return { data, get: async key => ({ [key]: structuredClone(data[key]) }), set: async values => { Object.assign(data, structuredClone(values)); } };
}
async function until(check) {
  for (let i = 0; i < 400; i++) {
    if (check()) return;
    await new Promise(resolve => setTimeout(resolve, 1));
  }
  assert.fail('timed out');
}
async function sessionFor(t, world, settings, options = {}) {
  const { createMarketSession } = await loadSession;
  const storage = options.storage ?? memory({ marketSettings: settings });
  const session = createMarketSession({
    staller: world.staller, storage, now: () => Date.parse('2026-12-23T05:00:00Z'),
    timing: { poll: 1, retry: 5, wait: 1, minute: 100_000, lease: 1 }, ...options,
  });
  t.after(() => session.stop());
  void session.start();
  return { session, storage };
}
const waiting = session => () => /Xem lại sau|thử lại/.test(session.snapshot().message) || session.snapshot().phase === 'off';
const three = { 50: [lot({ lot: 1, copper: 1500 }), lot({ lot: 2, copper: 1000 })], 51: [lot({ owner: 51, lot: 3, copper: 800 }), lot({ owner: 51, lot: 4, copper: 2500 })] };

test('a run collects every stall first, buys from the cheapest up to the count, and records the spending', async (t) => {
  const world = marketplace({ stalls: three });
  const { session, storage } = await sessionFor(t, world, settingsWith({ target: 20 }));
  await until(waiting(session));
  assert.deepEqual(world.state.bought, [3, 2]);
  assert.deepEqual(world.calls.map(({ op }) => op), ['search', 'view', 'view', 'buy', 'buy']);
  assert.deepEqual(storage.data.marketSpent, { [ME]: { day: '2026-12-23', dong: 1800, tpoint: 0 } });
  assert.equal(storage.data.marketSettings.items[0].id, 300);
  const { rows, log } = session.snapshot();
  assert.equal(log.length, 2);
  assert.match(rows[0].note, /Đã đủ/);
  assert.match(rows[0].offers[0], /^80 đồng\/cái · 10 cái/);
});

test('with Tự mua off it only shows prices', async (t) => {
  const world = marketplace({ stalls: three });
  const { session, storage } = await sessionFor(t, world, settingsWith({ maxPrice: 0, target: 0 }, { buy: false }));
  await until(waiting(session));
  assert.equal(world.calls.some(({ op }) => op === 'buy'), false);
  assert.equal(session.snapshot().rows[0].offers.length, 3);
  assert.equal(storage.data.marketSpent, undefined);
});

test('the spending is saved before a purchase is sent, given back when it wasn\'t, and holds across runs', async (t) => {
  let atSend;
  const storage = memory({ marketSettings: settingsWith({}, { cap: { dong: 1700, tpoint: null } }), marketSpent: { [ME]: { day: '2026-12-23', dong: 700, tpoint: 0 } } });
  const world = marketplace({ stalls: three, onBuy: (live) => {
    atSend ??= storage.data.marketSpent[ME].dong;
    return live.lot === 3 ? { gone: true } : { done: true };
  } });
  const { session } = await sessionFor(t, world, null, { storage });
  await until(waiting(session));
  assert.equal(atSend, 1500);
  assert.deepEqual(world.state.bought, [2], 'the vanished lot\'s price is free again, and the cap stops the next one');
  assert.equal(storage.data.marketSpent[ME].dong, 1700);
  assert.match(session.snapshot().rows[0].note, /mức chi hôm nay/);
});

for (const [name, onBuy] of [
  ['the game doesn\'t confirm', () => ({ uncertain: true, message: 'Game chưa xác nhận.' })],
  ['the page goes away', () => { throw new Error('The game document changed'); }],
  ['the page forgets', (() => { let polls = 0; return () => (polls++ ? {} : { active: true, sent: true, message: '' }); })()],
]) {
  test(`an unconfirmed purchase ends the run and is never sent again: ${name}`, async (t) => {
    const world = marketplace({ stalls: three, onBuy });
    const { session, storage } = await sessionFor(t, world, settingsWith());
    await until(() => session.snapshot().phase === 'off');
    assert.equal(world.calls.filter(({ op }) => op === 'buy').length, 1);
    assert.equal(storage.data.marketSpent[ME].dong, 800, 'it still counts against the day');
    assert.match(session.snapshot().alert.message, /Đã dừng mua/);
  });
}

test('Dừng waits for a purchase already sent, then buys nothing more', async (t) => {
  let release = false;
  const world = marketplace({ stalls: three, onBuy: () => (release ? { done: true } : { active: true, sent: true, message: 'Chờ…' }) });
  const { session } = await sessionFor(t, world, settingsWith());
  await until(() => session.snapshot().message === 'Chờ…');
  session.stop();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(session.busy(), true);
  release = true;
  await until(() => !session.busy());
  assert.deepEqual(world.state.bought, [3]);
  assert.equal(session.snapshot().log.length, 1);
});

test('it waits for a routine that spends too, and finds the game again after a lost connection', async (t) => {
  const world = marketplace({ stalls: three });
  let other = 'Nhiệm vụ';
  world.state.target = false;
  const { session } = await sessionFor(t, world, settingsWith({ target: 10 }), { holder: () => other });
  await until(() => /Chờ game/.test(session.snapshot().message));
  world.state.target = true;
  await until(() => /Chờ Nhiệm vụ/.test(session.snapshot().message));
  assert.equal(world.calls.length, 0);
  other = null;
  await until(waiting(session));
  assert.deepEqual(world.state.bought, [3]);
});

test('two items with the same name are shown but never bought, nor is anything for another character', async (t) => {
  const world = marketplace({ stalls: { 50: [lot(), lot({ lot: 2, id: 302 })] } });
  const { session } = await sessionFor(t, world, settingsWith());
  await until(waiting(session));
  assert.equal(world.state.bought.length, 0);
  assert.match(session.snapshot().rows[0].note, /cùng tên/);

  const moved = marketplace({ stalls: {} });
  const second = await sessionFor(t, moved, settingsWith(), { timing: { poll: 1, retry: 1, wait: 1, minute: 1, lease: 1 } });
  await until(() => moved.calls.length > 0);
  moved.state.characterId = 8;
  await until(() => second.session.snapshot().phase === 'off');
  assert.match(second.session.snapshot().message, /đổi nhân vật/);
});

test('the panel saves the list, says what buying still needs, and starts and stops the session', async () => {
  const { mountMarketPanel } = await loadPanel;
  const { normalizeMarketSettings } = await rules;
  const document = createDocument();
  const listeners = new Set();
  let snap = { phase: 'off', message: '', settings: normalizeMarketSettings(null), rows: [], spent: { dong: 0, tpoint: 0 }, log: [], alert: null };
  const notify = (patch) => { snap = { ...snap, ...patch }; for (const listener of listeners) listener(snap); };
  const session = {
    snapshot: () => snap, busy: () => snap.phase !== 'off',
    subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    saveSettings: settings => notify({ settings }), start: () => notify({ phase: 'on' }), stop: () => notify({ phase: 'off' }),
  };
  mountMarketPanel({ document, session });
  const byId = id => document.getElementById(id);
  assert.equal(byId('start-market').disabled, true);
  const card = byId('market-items').children[0];
  const name = card.children[0].children[0];
  name.value = 'Hoa Hồng';
  name.dispatchEvent({ type: 'change' });
  assert.equal(snap.settings.items[0].name, 'Hoa Hồng');
  assert.equal(byId('start-market').disabled, false);
  assert.equal(byId('market-start-label').textContent, 'Bắt đầu xem giá');
  byId('market-buy').checked = true;
  byId('market-buy').dispatchEvent({ type: 'change' });
  assert.equal(byId('start-market').disabled, true);
  assert.match(byId('market-dock-note').textContent, /giá cao nhất/);
  byId('market-buy').checked = false;
  byId('market-buy').dispatchEvent({ type: 'change' });
  byId('start-market').click();
  assert.equal(name.disabled, true);
  notify({ rows: [{ name: 'Hoa Hồng', note: '1 lô đang bán.', offers: ['80 đồng/cái'] }] });
  assert.match(card.textContent, /80 đồng\/cái/);
  byId('stop-market').click();
  assert.equal(snap.phase, 'off');
  assert.equal(name.disabled, false);
});
