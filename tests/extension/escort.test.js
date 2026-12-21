import test from 'node:test';
import assert from 'node:assert/strict';
import { escortPage } from '../../extension/game/escort-page.mjs';
import { cartProblem, nextEscortStep, normalizeEscortSettings } from '../../extension/routines/escort.mjs';
import { createEscortSession } from '../../extension/runner/escort-session.mjs';

const origin = 'https://h5.mongchiton.vn';
const ACCEPT_ROW = '[Bang hội]Vận tiêu cá nhân(nhận)';
const HAND_ROW = '[Bang hội]Vận tiêu cá nhân(giao)';
const END_NPC = 1700;

// A tiny DOM: elements with classes, data attributes, children, and visibility that follows their parents, and a
// selector matcher for compound class and tag selectors, attributes, descendants, and lists.
function matches(node, selector) {
  return selector.split(',').some((whole) => {
    const parts = whole.trim().split(/\s+/);
    const one = (n, part) => {
      const tag = /^[a-z]+/.exec(part)?.[0];
      if (tag && n.tagName !== tag.toUpperCase()) return false;
      for (const [, name] of part.matchAll(/\.([\w-]+)/g)) if (!n.classList.contains(name)) return false;
      for (const [, name, value] of part.matchAll(/\[([\w-]+)="([^"]*)"\]/g)) if (n.attrs[name] !== value) return false;
      return true;
    };
    if (!one(node, parts.at(-1))) return false;
    let at = parts.length - 2;
    for (let n = node.parent; n && at >= 0; n = n.parent) if (one(n, parts[at])) at--;
    return at < 0;
  });
}
function el(tag, { text = '', classes = [], parent = null, attrs = {}, dataset = {}, onClick = null } = {}) {
  const set = new Set(classes);
  const node = {
    tagName: tag.toUpperCase(), textContent: text, shown: true, disabled: false, parent, attrs, dataset, children: [], clicks: 0, onClick,
    classList: { contains: name => set.has(name), toggle: (name, on) => (on ? set.add(name) : set.delete(name)), add: name => set.add(name) },
    getClientRects() {
      for (let n = node; n; n = n.parent) if (!n.shown) return [];
      return [1];
    },
    click() {
      node.clicks++;
      node.onClick?.();
    },
    closest(selector) {
      for (let n = node; n; n = n.parent) if (matches(n, selector)) return n;
      return null;
    },
    querySelectorAll(selector) {
      const found = [];
      const walk = n => n.children.forEach(child => { if (matches(child, selector)) found.push(child); walk(child); });
      walk(node);
      return found;
    },
    querySelector: selector => node.querySelectorAll(selector)[0] ?? null,
    clear() { node.children = []; },
  };
  parent?.children.push(node);
  return node;
}

// The game behind the escort page: Hàn Nã Sơn and the end NPC on one map, the escort store and its server, the accept
// window, the reward panel, the bang chủ's invitation, and the client's auto-travel, which `walk` moves along.
function gameFixture(t, { respond = true, spend = null, deposit = 3000, times = 2, guildId = 7, state = {} } = {}) {
  const root = el('body');
  const npc = (id, tx, ty) => ({ id: 0xc0000000 + id, kind: 2, cfgId: id, name: id === 1643 ? 'Hàn Nã Sơn' : 'Tiêu Đầu', tx, ty });
  const chars = new Map([[0xc0000000 + 1643, npc(1643, 50, 50)], [0xc0000000 + END_NPC, npc(END_NPC, 80, 50)]]);
  const main = { tx: 52, ty: 50, dead: false, moving: false, pkPeace: false };
  const scene = { info: { id: 20002, name: 'Tương Dương', trans: [] }, main, chars };
  const counts = new Map();
  const bag = { copper: 10_000, countOf: id => counts.get(id) ?? 0 };
  const serverCarts = {
    kind: 1, times, vll: false,
    carts: [
      { enable: true, id: 1, name: 'Tiêu Xa Hắc Mã', deposit, line: [{ scene: 20005, level: 30, name: 'Tuyệt Tình Cốc' }, { scene: 20015, level: 40, name: 'Hoa Sơn' }],
        goods: [{ id: 501, count: 1, name: 'Bồ Đề Đơn' }, { id: 502, count: 1, name: 'Tư Chất Đơn' }] },
      { enable: true, id: 2, name: 'Tiêu Xa Xích Thố', deposit: deposit * 2, line: [{ scene: 20015, level: 40, name: 'Hoa Sơn' }], goods: [{ id: 501, count: 1, name: 'Bồ Đề Đơn' }] },
    ],
  };
  const endRef = { id: END_NPC, name: 'Tiêu Đầu', sceneId: 20002, sceneName: 'Tương Dương', x: 80, y: 50 };
  const store = {
    known: true,
    state: { type: 0, status: 0, canSelf: true, canGuild: false, canReceive: false, owner: false, endRef: { id: 0 }, acceptRef: { id: 1643 }, ...state },
    carts: {}, cart: null, reward: null, asks: 0, accepts: [], delivers: [],
    get active() { return this.state.type !== 0; },
    get failed() { return this.active && this.state.status === 13; },
    needCarts(kind) {
      this.asks++;
      if (respond) this.carts[kind] = structuredClone({ ...serverCarts, times: serverCarts.times });
    },
  };
  const travel = { active: false, to: [], cancels: 0 };
  const listeners = new Map();
  const bus = {
    on: (name, listener) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(listener); },
    off: (name, listener) => listeners.get(name)?.delete(listener),
    emit(name, event) {
      if (name === 'travel:to') {
        travel.active = true;
        travel.to.push(event);
        for (const listener of listeners.get('travel:started') ?? []) listener(event);
      }
      if (name === 'travel:cancel') {
        travel.active = false;
        travel.cancels++;
      }
    },
  };
  const cartActor = { id: 9001, tx: 51, ty: 50, dead: false };

  // The NPC dialog: Hàn Nã Sơn offers the personal escort, the end NPC its hand-in.
  const listEl = el('div', { classes: ['npc-list'], parent: root });
  const dialog = {
    isOpen: false, npcId: 0, listEl,
    close() { this.isOpen = false; listEl.shown = false; },
  };
  const game = {
    self: { id: 42 }, loading: false, attr: { level: 60 }, canAct: true,
    items: { store: bag }, tasks: { dialog }, travelActive: () => travel.active,
    guild: { store: { known: true, self: { id: guildId } } },
    partytask: { store },
    interact(actor) {
      dialog.isOpen = true;
      dialog.npcId = actor.cfgId;
      listEl.shown = true;
      listEl.clear();
      if (actor.cfgId === 1643 && !store.active && store.state.canSelf) {
        el('button', { text: ACCEPT_ROW, classes: ['npc-row', 'npc-task', 'npc-task-accept'], parent: listEl, onClick: () => { dialog.close(); openWindow(); } });
      }
      if (actor.cfgId === store.state.endRef.id && store.active) {
        el('button', { text: HAND_ROW, classes: ['npc-row', 'npc-task', 'npc-task-handin'], parent: listEl, onClick: () => { dialog.close(); askReward(); } });
      }
    },
  };

  // The personal accept window, built from the carts the server sent, with its two lists.
  const win = el('div', { classes: ['pt-panel', 'pt-window'], parent: root });
  win.shown = false;
  el('span', { text: 'Nhiệm vụ', classes: ['pt-title-text'], parent: win });
  el('button', { classes: ['pt-close'], parent: win, onClick: () => { win.shown = false; } });
  el('button', { text: 'Vận tiêu thường ngày của cá nhân', classes: ['pt-tab', 'is-down'], parent: win });
  const pane = el('div', { classes: ['pt-pane', 'pt-pane-escort'], parent: win });
  const texts = [el('span', { classes: ['pt-label', 'pt-drop-text'], parent: pane }), el('span', { classes: ['pt-label', 'pt-drop-text'], parent: pane })];
  const drops = [el('div', { classes: ['pt-drop'], parent: pane }), el('div', { classes: ['pt-drop'], parent: pane })];
  drops.forEach((drop) => { drop.shown = false; });
  let cartAt = 0;
  let lineAt = 0;
  const acceptBtn = el('button', { text: 'Nhận nhiệm vụ vận tiêu', classes: ['pt-btn2'], parent: pane, onClick: () => {
    const cart = store.carts[1].carts[cartAt];
    store.accepts.push([1, cart.id, cart.line[lineAt].scene]);
    if (!respond) return;
    bag.copper -= spend ?? cart.deposit;
    serverCarts.times--;
    store.carts = {};
    store.state = { ...store.state, type: 1, status: 10, canSelf: false, endRef };
    store.cart = { entity: cartActor.id, scene: 20002, x: cartActor.tx, y: cartActor.ty };
    chars.set(cartActor.id, cartActor);
    win.shown = false;
  } });
  el('button', { text: 'Đến Tiêu Cục', classes: ['pt-btn2'], parent: pane });
  function render() {
    const own = store.carts[1];
    if (!own) return;
    for (const drop of drops) drop.clear();
    own.carts.forEach((cart, at) => el('button', { text: cart.name, classes: ['pt-drop-item', ...(cart.enable ? [] : ['is-dim'])], parent: drops[0],
      onClick: () => { cartAt = at; lineAt = 0; render(); } }));
    const cart = own.carts[cartAt];
    cart.line.forEach((line, at) => el('button', { text: line.name, classes: ['pt-drop-item'], parent: drops[1], onClick: () => { lineAt = at; render(); } }));
    texts[0].textContent = cart.name;
    texts[1].textContent = cart.line[lineAt].name;
    acceptBtn.disabled = !cart.enable;
  }
  function openWindow() {
    win.shown = true;
    store.needCarts(1);
    render();
  }

  // The reward panel: one item picked, then Hoàn thành nhiệm vụ.
  const prize = el('div', { classes: ['pt-panel', 'pt-prize'], parent: root });
  prize.shown = false;
  el('span', { text: 'Phần thưởng vận tiêu', classes: ['pt-title-text'], parent: prize });
  const grid = el('div', { classes: ['pt-goods'], parent: prize });
  let picked = 0;
  const doneBtn = el('button', { text: 'Hoàn thành nhiệm vụ', classes: ['pt-btn2'], parent: prize, onClick: () => {
    store.delivers.push(picked);
    if (!respond) return;
    counts.set(picked, (counts.get(picked) ?? 0) + 1);
    store.state = { ...store.state, type: 0, status: 0, canReceive: false };
    store.cart = null;
    prize.shown = false;
  } });
  el('button', { text: 'Hủy', classes: ['pt-btn2'], parent: prize, onClick: () => { prize.shown = false; } });
  function askReward() {
    store.reward = { goods: [{ id: 501, count: 1, name: 'Bồ Đề Đơn' }, { id: 502, count: 1, name: 'Tư Chất Đơn' }] };
    grid.clear();
    picked = 0;
    doneBtn.disabled = true;
    for (const item of store.reward.goods) {
      const slot = el('div', { classes: ['pt-slot', 'is-pick'], dataset: { item: String(item.id) }, parent: grid, onClick: () => {
        for (const other of grid.children) other.classList.toggle('is-on', false);
        slot.classList.toggle('is-on', true);
        picked = item.id;
        doneBtn.disabled = false;
      } });
    }
    prize.shown = true;
  }

  // The bang chủ's invitation.
  const invite = el('div', { classes: ['pt-panel', 'pt-invite'], parent: root });
  invite.shown = false;
  el('span', { text: 'Mời nhiệm vụ vận tiêu bang hội', classes: ['pt-title-text'], parent: invite });
  el('button', { classes: ['pt-close'], parent: invite });
  const joinBtn = el('button', { text: 'Nhận nhiệm vụ', classes: ['pt-btn2'], parent: invite, onClick: () => {
    invite.shown = false;
    if (respond) store.state = { ...store.state, type: 2, status: 10, owner: false, endRef };
  } });
  el('button', { text: 'Hủy', classes: ['pt-btn2'], parent: invite, onClick: () => { invite.shown = false; } });

  // One step of the client's auto-travel: the character walks a tile toward the end NPC and the cart follows unless
  // it is stuck; arriving ends the travel.
  const fixture = { cartStuck: false };
  function walk() {
    if (travel.active) {
      const to = travel.to.at(-1);
      const goal = to.npcId ? chars.get(0xc0000000 + to.npcId) : { tx: to.tx, ty: to.ty };
      main.tx += Math.sign(goal.tx - main.tx);
      if (Math.abs(goal.tx - main.tx) <= 2) travel.active = false;
    }
    if (!fixture.cartStuck && Math.hypot(main.tx - cartActor.tx, main.ty - cartActor.ty) > 2) cartActor.tx += Math.sign(main.tx - cartActor.tx);
    store.cart = store.cart && { ...store.cart, x: cartActor.tx, y: cartActor.ty };
  }

  const doc = Object.assign(root, { documentElement: el('html'), visibilityState: 'visible' });
  const globals = {
    window: { vlcm: { game, scene, bus, socket: { open: true } } }, location: { origin, pathname: '/choi/' },
    document: doc, getComputedStyle: () => ({ visibility: 'visible' }),
  };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const realNow = Date.now;
  let clock = realNow();
  Date.now = () => clock;
  const command = (name, settings, runId = 'fixture') => escortPage(name, origin, 42, runId, settings);
  t.after(() => {
    command('stop');
    Date.now = realNow;
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return Object.assign(fixture, {
    command, store, bag, counts, main, scene, chars, cartActor, travel, dialog, win, acceptBtn, prize, doneBtn, invite, joinBtn, root, walk, endRef,
    advance: ms => { clock += ms; },
    showPrompt: () => el('button', { text: 'Xác nhận', parent: root }),
    // The page as the page adapters run it; the travel page walks straight up to the NPC.
    escorter: {
      prepare: async () => ({ target: { origin, characterId: 42 } }),
      command: async (_target, runId, name, settings) => command(name, settings, runId),
    },
    walker: {
      walks: [],
      async command(_target, _runId, name, settings) {
        if (name !== 'start') return { active: false, message: '' };
        this.walks.push(settings.npcId);
        const actor = chars.get(0xc0000000 + settings.npcId);
        main.tx = actor.tx + 2;
        return { active: false, arrived: true, message: 'Đã tới.' };
      },
    },
  });
}

const choice = { mode: 'personal', cart: 'Tiêu Xa Hắc Mã', destination: 'Hoa Sơn', reward: 'Bồ Đề Đơn', peaceOnly: false };
// Polls a running step, letting `between` change the game before each poll, until it ends.
function poll(fixture, between = () => {}, limit = 400) {
  for (let at = 0; at < limit; at++) {
    between();
    fixture.advance(300);
    const result = fixture.command('status');
    if (!result.active) return result;
  }
  throw new Error('The step never ended.');
}

test('the choices are normalized, and the reward must be picked', () => {
  assert.deepEqual(normalizeEscortSettings({ mode: 'raid', cart: 'Xe lạ', destination: 'Hoa Sơn', peaceOnly: 'yes' }),
    { mode: 'personal', cart: 'Tiêu Xa Hắc Mã', destination: 'Hoa Sơn', reward: '', peaceOnly: false });
  const facts = { dead: false, known: true, guild: 7, level: 60, copper: 10_000, state: { type: 0, canSelf: true }, carts: { times: 2, carts: [] }, nearAccept: true };
  assert.deepEqual(nextEscortStep({ ...choice, reward: '' }, facts), { kind: 'stop', message: 'Hãy chọn phần thưởng vận tiêu trước.', outcome: 'stopped' });
});

test('a personal escort is skipped without a guild, without turns, or without enough peace, and done after a trip', () => {
  const base = {
    dead: false, known: true, guild: 7, level: 60, copper: 10_000, nearAccept: false, nearEnd: false, failed: false, peace: { on: true, left: 20 * 60_000 },
    state: { type: 0, canSelf: true, canReceive: false, owner: false },
    carts: { times: 2, carts: [{ name: 'Tiêu Xa Hắc Mã', enable: true, deposit: 3000, lines: [{ name: 'Hoa Sơn', level: 40 }], goods: [{ id: 501, name: 'Bồ Đề Đơn' }] }] },
  };
  assert.equal(nextEscortStep(choice, base).kind, 'go');
  assert.equal(nextEscortStep(choice, { ...base, nearAccept: true }).kind, 'accept');
  assert.equal(nextEscortStep(choice, { ...base, guild: 0 }).outcome, 'skipped');
  assert.equal(nextEscortStep(choice, { ...base, guild: null }).kind, 'wait');
  assert.equal(nextEscortStep(choice, { ...base, carts: { ...base.carts, times: 0 } }).outcome, 'skipped');
  assert.equal(nextEscortStep(choice, { ...base, carts: { ...base.carts, times: 0 } }, 1).kind, 'done');
  assert.equal(nextEscortStep({ ...choice, peaceOnly: true }, { ...base, peace: { on: true, left: 10 * 60_000 } }).outcome, 'skipped');
  assert.equal(nextEscortStep({ ...choice, peaceOnly: true }, base).kind, 'go');
  assert.equal(cartProblem(choice, { ...base, copper: 2999 }), 'Không đủ 3000 đồng tiền bảo đảm cho Tiêu Xa Hắc Mã.');
  assert.equal(cartProblem({ ...choice, reward: 'Tư Chất Đơn' }, base), 'Tiêu Xa Hắc Mã không có phần thưởng Tư Chất Đơn.');
  assert.equal(nextEscortStep(choice, { ...base, state: { ...base.state, type: 1 } }).kind, 'lead');
  assert.equal(nextEscortStep(choice, { ...base, state: { ...base.state, type: 1 }, nearEnd: true }).kind, 'handin');
  assert.equal(nextEscortStep(choice, { ...base, state: { ...base.state, type: 1 }, failed: true }).outcome, 'stopped');
});

test('a guild member waits for the invitation, follows, and hands in, and never leads the guild cart', () => {
  const guild = { ...choice, mode: 'guild' };
  const base = { dead: false, known: true, guild: 7, failed: false, nearEnd: false, state: { type: 0, canReceive: false, owner: false } };
  assert.equal(nextEscortStep(guild, base).kind, 'invite');
  assert.equal(nextEscortStep(guild, { ...base, state: { type: 2, canReceive: false, owner: false } }).kind, 'follow');
  assert.equal(nextEscortStep(guild, { ...base, state: { type: 2, canReceive: true, owner: false } }).kind, 'goEnd');
  assert.equal(nextEscortStep(guild, { ...base, state: { type: 0, canReceive: true, owner: false }, nearEnd: true }).kind, 'handin');
  assert.equal(nextEscortStep(guild, { ...base, state: { type: 2, canReceive: false, owner: true } }).outcome, 'stopped');
  assert.equal(nextEscortStep(guild, base, 1).kind, 'done');
});

test('accepting picks the cart and the destination, pays exactly the deposit once, and is confirmed by the turns and the đồng', t => {
  const fixture = gameFixture(t);
  const started = fixture.command('start', { op: 'accept', cart: 'Tiêu Xa Hắc Mã', destination: 'Hoa Sơn', peaceOnly: false });
  assert.equal(started.active, true);
  const result = poll(fixture);
  assert.equal(result.done, true);
  assert.equal(result.message, 'Đã nhận Tiêu Xa Hắc Mã đi Hoa Sơn, tiền bảo đảm 3000 đồng.');
  assert.deepEqual(fixture.store.accepts, [[1, 1, 20015]]);
  assert.equal(fixture.acceptBtn.clicks, 1);
  assert.equal(fixture.bag.copper, 7000);
  assert.equal(fixture.store.carts[1].times, 1);
});

test('an accept that spends more than the deposit ends uncertain after one press', t => {
  const fixture = gameFixture(t, { spend: 5000 });
  fixture.command('start', { op: 'accept', cart: 'Tiêu Xa Hắc Mã', destination: 'Hoa Sơn', peaceOnly: false });
  const overspent = poll(fixture);
  assert.equal(overspent.uncertain, true);
  assert.match(overspent.message, /tốn 5000 đồng thay vì 3000/);
  assert.equal(fixture.acceptBtn.clicks, 1);
});

test('an accept the server never answers is pressed once and not again', t => {
  const fixture = gameFixture(t, { respond: false });
  // The window shows the carts the server sent before.
  fixture.store.carts[1] = structuredClone({ kind: 1, times: 2, vll: false, carts: [
    { enable: true, id: 1, name: 'Tiêu Xa Hắc Mã', deposit: 3000, line: [{ scene: 20015, level: 40, name: 'Hoa Sơn' }], goods: [] },
  ] });
  fixture.command('start', { op: 'accept', cart: 'Tiêu Xa Hắc Mã', destination: 'Hoa Sơn', peaceOnly: false });
  const result = poll(fixture);
  assert.equal(result.uncertain, true);
  assert.match(result.message, /chưa xác nhận được/);
  assert.equal(fixture.acceptBtn.clicks, 1);
  assert.equal(fixture.bag.copper, 10_000);
});

test('a prompt on screen stops before any press, and one during the lead halts the travel without answering it', t => {
  const fixture = gameFixture(t);
  const prompt = fixture.showPrompt();
  const refused = fixture.command('start', { op: 'accept', cart: 'Tiêu Xa Hắc Mã', destination: 'Hoa Sơn', peaceOnly: false });
  assert.equal(refused.active, false);
  assert.match(refused.message, /hộp thoại khác/);
  assert.equal(fixture.acceptBtn.clicks, 0);
  prompt.shown = false;

  fixture.command('start', { op: 'accept', cart: 'Tiêu Xa Hắc Mã', destination: 'Hoa Sơn', peaceOnly: false }, 'second');
  for (let at = 0; at < 10 && fixture.command('status', undefined, 'second').active; at++) fixture.advance(300);
  assert.equal(fixture.command('start', { op: 'lead' }, 'third').active, true);
  fixture.walk();
  fixture.advance(300);
  fixture.command('status', undefined, 'third');
  assert.equal(fixture.travel.active, true);
  const cost = fixture.showPrompt();
  const ended = fixture.command('status', undefined, 'third');
  assert.equal(ended.active, false);
  assert.match(ended.message, /hộp thoại khác/);
  assert.equal(fixture.travel.active, false, 'the travel was halted');
  assert.equal(cost.clicks, 0);
});

test('leading halts when the cart falls behind, goes on once it catches up, and ends with both by the end NPC', t => {
  const fixture = gameFixture(t);
  fixture.command('start', { op: 'accept', cart: 'Tiêu Xa Hắc Mã', destination: 'Hoa Sơn', peaceOnly: false });
  poll(fixture);
  assert.equal(fixture.command('start', { op: 'lead' }).active, true);
  assert.deepEqual(fixture.travel.to.at(-1), { sceneId: 20002, npcId: END_NPC });
  let halted = false;
  const result = poll(fixture, () => {
    // The cart sticks for a while partway; the lead must halt for it.
    fixture.cartStuck = fixture.main.tx >= 60 && fixture.main.tx < 75 && !halted;
    if (fixture.cartStuck && !fixture.travel.active && fixture.travel.cancels) halted = true;
    fixture.walk();
  });
  assert.equal(result.done, true, result.message);
  assert.ok(halted, 'the lead halted for the cart');
  assert.ok(fixture.travel.to.length >= 2, 'and went on after it caught up');
  assert.ok(Math.abs(fixture.main.tx - 80) <= 4);
  assert.ok(Math.hypot(fixture.cartActor.tx - 80, fixture.cartActor.ty - 50) <= 7);
});

test('the hand-in picks the chosen reward, presses Hoàn thành nhiệm vụ once, and is confirmed by the trip ending and the item', t => {
  const fixture = gameFixture(t, { state: { type: 1, status: 10 } });
  fixture.store.state.endRef = fixture.endRef;
  fixture.main.tx = 78;
  const started = fixture.command('start', { op: 'handin', reward: 'Tư Chất Đơn', guild: false });
  assert.equal(started.active, true);
  const result = poll(fixture);
  assert.equal(result.done, true);
  assert.equal(result.message, 'Đã giao tiêu, nhận Tư Chất Đơn.');
  assert.deepEqual(fixture.store.delivers, [502]);
  assert.equal(fixture.doneBtn.clicks, 1);
  assert.equal(fixture.counts.get(502), 1);
});

test('a reward the panel doesn\'t offer closes it with Hủy and hands in nothing', t => {
  const fixture = gameFixture(t, { state: { type: 1, status: 10 } });
  fixture.store.state.endRef = fixture.endRef;
  fixture.main.tx = 78;
  fixture.command('start', { op: 'handin', reward: 'Long Thú Cân', guild: false });
  const result = poll(fixture);
  assert.equal(result.done, undefined);
  assert.match(result.message, /không có Long Thú Cân/);
  assert.equal(fixture.doneBtn.clicks, 0);
  assert.equal(fixture.prize.shown, false);
});

test('a guild member presses Nhận nhiệm vụ once on the invitation, and skips when none comes in time', t => {
  const fixture = gameFixture(t);
  assert.equal(fixture.command('start', { op: 'invite', wait: 120_000 }).active, true);
  fixture.advance(30_000);
  assert.equal(fixture.command('status').active, true);
  fixture.invite.shown = true;
  const joined = poll(fixture);
  assert.equal(joined.done, true);
  assert.equal(fixture.joinBtn.clicks, 1);
  assert.equal(fixture.store.state.type, 2);

  fixture.store.state = { ...fixture.store.state, type: 0 };
  fixture.command('start', { op: 'invite', wait: 120_000 }, 'second');
  fixture.advance(121_000);
  const skipped = fixture.command('status', undefined, 'second');
  assert.equal(skipped.skip, true);
  assert.match(skipped.message, /Không có lời mời vận tiêu bang hội trong 2 phút/);
});

test('a prompt after joining is never answered', t => {
  const fixture = gameFixture(t, { respond: false });
  fixture.invite.shown = true;
  fixture.command('start', { op: 'invite', wait: 120_000 });
  assert.equal(fixture.joinBtn.clicks, 1);
  const prompt = fixture.showPrompt();
  const ended = fixture.command('status');
  assert.equal(ended.uncertain, true);
  assert.match(ended.message, /Auto MCT không bấm/);
  assert.equal(prompt.clicks, 0);
});

test('Vận tiêu takes personal escorts trip after trip until no turns are left, and saves its choices', async t => {
  const fixture = gameFixture(t, { times: 1 });
  fixture.main.tx = 10;
  const storage = { data: {}, get: async key => ({ [key]: storage.data[key] }), set: async (items) => { Object.assign(storage.data, items); } };
  const session = createEscortSession({ walker: fixture.walker, escorter: fixture.escorter, storage });
  await session.saveSettings({ ...choice, reward: 'Tư Chất Đơn', cart: 'Tiêu Xa Hắc Mã' });
  assert.deepEqual(storage.data.escortSettings, { ...choice, reward: 'Tư Chất Đơn' });
  // The client's auto-travel walks the whole way at once here.
  const emit = globalThis.window.vlcm.bus.emit;
  globalThis.window.vlcm.bus.emit = (name, event) => {
    emit(name, event);
    if (name === 'travel:to') for (let step = 0; step < 40; step++) fixture.walk();
  };
  const timer = setInterval(() => fixture.advance(300), 20);
  t.after(() => clearInterval(timer));
  await session.start();
  const snap = session.snapshot();
  assert.equal(snap.outcome, 'done', snap.message);
  assert.equal(snap.trips, 1);
  assert.equal(snap.message, 'Đã giao 1 chuyến vận tiêu cá nhân. Đã hết lượt vận tiêu cá nhân hôm nay.');
  assert.deepEqual(fixture.walker.walks, [1643]);
  assert.equal(fixture.acceptBtn.clicks, 1);
  assert.deepEqual(fixture.store.delivers, [502]);
});

test('Vận tiêu ends skipped for a character without a guild', async t => {
  const lone = gameFixture(t, { guildId: 0 });
  const storage = { get: async () => ({ escortSettings: choice }), set: async () => {} };
  const session = createEscortSession({ walker: lone.walker, escorter: lone.escorter, storage });
  await new Promise(resolve => setTimeout(resolve, 0));
  await session.start();
  assert.equal(session.snapshot().outcome, 'skipped');
  assert.match(session.snapshot().message, /chưa vào bang hội/);
  assert.equal(lone.acceptBtn.clicks, 0);
});

test('Vận tiêu stops after an accept it can\'t confirm and never presses it again', async t => {
  const fixture = gameFixture(t);
  fixture.acceptBtn.onClick = () => {};
  const storage = { get: async () => ({ escortSettings: choice }), set: async () => {} };
  const session = createEscortSession({ walker: fixture.walker, escorter: fixture.escorter, storage });
  await new Promise(resolve => setTimeout(resolve, 0));
  const timer = setInterval(() => fixture.advance(1000), 20);
  t.after(() => clearInterval(timer));
  await session.start();
  assert.equal(session.snapshot().outcome, 'stopped');
  assert.match(session.snapshot().message, /chưa xác nhận được/);
  assert.equal(fixture.acceptBtn.clicks, 1);
});

test('a guild member follows the guild cart on its map and across maps, and ends once the reward can be received', t => {
  const fixture = gameFixture(t, { state: { type: 2, status: 10, owner: false } });
  fixture.store.cart = { entity: 9001, scene: 20005, x: 30, y: 40 };
  assert.equal(fixture.command('start', { op: 'follow' }).active, true);
  fixture.advance(1500);
  fixture.command('status');
  fixture.advance(3000);
  fixture.command('status');
  assert.deepEqual(fixture.travel.to.at(-1), { sceneId: 20005, tx: 30, ty: 40 });
  fixture.travel.active = false;
  fixture.store.cart = { entity: 9001, scene: 20002, x: 70, y: 50 };
  fixture.chars.set(9001, { ...fixture.cartActor, tx: 70 });
  fixture.advance(3000);
  fixture.command('status');
  assert.deepEqual(fixture.travel.to.at(-1), { sceneId: 20002, tx: 70, ty: 50 });
  fixture.store.state = { ...fixture.store.state, canReceive: true };
  const ended = fixture.command('status');
  assert.equal(ended.done, true);
  assert.equal(fixture.travel.active, false, 'the travel was halted');
});
