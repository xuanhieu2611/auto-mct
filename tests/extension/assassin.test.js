import test from 'node:test';
import assert from 'node:assert/strict';
import { assassinPage } from '../../extension/game/assassin-page.mjs';
import { channelPage } from '../../extension/game/channel-page.mjs';
import {
  REROLL_LIMIT, extrasLeft, mapProblem, nextAssassinStep, normalizeAssassinSettings, preySettings, rerollProblem, serverDay,
} from '../../extension/routines/assassin.mjs';
import { createAssassinSession } from '../../extension/runner/assassin-session.mjs';

const origin = 'https://h5.mongchiton.vn';
const NAME = 'Thích Khách Mật Lệnh';
const LETTER = 9709;

// A tiny DOM: elements with classes, attributes, children, and visibility that follows their parents, and a selector
// matcher for compound class and tag selectors, attributes, descendants, and lists.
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
function el(tag, { text = '', classes = [], parent = null, attrs = {}, onClick = null } = {}) {
  const set = new Set(classes);
  const node = {
    tagName: tag.toUpperCase(), textContent: text, shown: true, disabled: false, parent, attrs, children: [], clicks: 0, onClick,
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

// The game behind the assassin page: Lục Tiểu Phụng in Tương Dương, the mission state and its server, the bag with its
// use action, the Mật Lệnh window, the reward window and its HUD icon, the TPoint wallet, the channel, and the world map.
function gameFixture(t, {
  state = {}, letters = 0, order = { name: 'Kẻ Thù', channel: 1, map: 'Hoa Sơn', x: 40, y: 50, online: true }, gold = 20, respond = true,
  handinTakes = 1, extraPrompt = null, rerollPrompt = null,
  // The world map, as the live one has it: Hoa Sơn's field map with its gates, and two phó bản copies of the same name
  // with none.
  world = [
    { id: 20005, name: 'Hoa Sơn', levelLimit: 30, to: [20002] }, { id: 20246, name: 'Hoa Sơn', levelLimit: 0, to: [] },
    { id: 20248, name: 'Hoa Sơn', levelLimit: 0, to: [] }, { id: 20002, name: 'Tương Dương', levelLimit: 0, to: [20005] },
  ],
} = {}) {
  const root = el('body');
  const giver = { id: 0xc0000000 + 1681, kind: 2, cfgId: 1681, name: 'Lục Tiểu Phụng', tx: 77, ty: 146 };
  const chars = new Map([[giver.id, giver]]);
  const main = { tx: 78, ty: 146, dead: false };
  const scene = { info: { id: 20002, name: 'Tương Dương' }, main, chars, list: [main, giver] };
  const st = { status: 0, left: 0, taken: 0, limit: 2, reward: false, closed: false, target: 0, ...state };
  const slots = new Map();
  const setLetters = (count) => {
    if (count > 0) slots.set(30, { id: LETTER, count, slot: 30 });
    else slots.delete(30);
  };
  setLetters(letters);
  const bag = {
    slots,
    countOf: id => [...slots.values()].filter(item => item.id === id).reduce((sum, item) => sum + item.count, 0),
  };
  const wallet = { known: true, gold, locked: 0 };
  const listeners = new Map();
  const emits = [];
  const bus = {
    on: (name, listener) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(listener); },
    off: (name, listener) => listeners.get(name)?.delete(listener),
    emit(name, event) {
      emits.push([name, event]);
      for (const listener of listeners.get(name) ?? []) listener(event);
      if (name === 'worldmap:graph') {
        event.load = () => Promise.resolve({
          scenes: new Map(world.map(({ to, ...scene }) => [scene.id, scene])),
          edges: new Map(world.map(({ id, to }) => [id, to.map(other => ({ to: other, portals: [] }))])),
        });
      }
      if (name === 'channel:change' && respond) game.channel = { id: event.id, name: `Kênh ${event.id}` };
    },
  };
  const result = (act) => bus.emit('task:result', { taskId: 20001, act, ok: true, npcId: 1681 });
  let nextTarget = 700;

  // Lục Tiểu Phụng's dialog: the (nhận) row with no mission running, the (giao) row once it can be handed in.
  const listEl = el('div', { classes: ['npc-list'], parent: root });
  const dialog = { isOpen: false, npcId: 0, listEl, next: null, close() { this.isOpen = false; listEl.shown = false; } };
  const showReward = () => { rewardWin.shown = true; };
  const game = {
    self: { id: 42 }, loading: false, attr: { level: 60 }, channel: { id: 1, name: 'Kênh 1' },
    tasks: { dialog, store: { infos: new Map([[20001, { name: NAME, acceptNpc: { id: 1681, name: 'Lục Tiểu Phụng', sceneId: 20002, sceneName: 'Tương Dương', x: 77, y: 146 } }]]) } },
    items: {
      store: bag,
      actions: {
        uses: 0,
        useOne(slot) {
          this.uses++;
          if (slots.get(slot)?.id !== LETTER) return;
          if (st.status === 1) return showOrder();
          if (st.status === 0 && respond) {
            const start = () => { Object.assign(st, { status: 1, taken: st.taken + 1, target: nextTarget++ }); };
            if (extraPrompt) return extraPrompt(start);
            start();
          }
        },
      },
    },
    mall: { store: { wallet } },
    cisha: { state: () => ({ ...st }) },
    interact(actor) {
      dialog.isOpen = true;
      dialog.npcId = actor.cfgId;
      listEl.shown = true;
      listEl.clear();
      if (st.status === 0 && !st.reward) {
        el('button', { text: `[Thích Khách]${NAME}(nhận)`, classes: ['npc-row', 'npc-task', 'npc-task-accept'], parent: listEl, onClick: () => {
          dialog.close();
          if (!respond) return;
          Object.assign(st, { status: 1, taken: st.taken + 1, target: nextTarget++ });
          setLetters(bag.countOf(LETTER) + 1);
          result(1);
        } });
      }
      if (st.status === 2) {
        el('button', { text: `[Thích Khách]${NAME}(giao)`, classes: ['npc-row', 'npc-task', 'npc-task-handin'], parent: listEl, onClick: () => {
          dialog.close();
          if (!respond) return;
          Object.assign(st, { status: 0, reward: true, target: 0 });
          setLetters(bag.countOf(LETTER) - handinTakes);
          result(3);
          showReward();
        } });
      }
    },
  };

  // The Mật Lệnh window: the target's rows and its three buttons.
  const orderWin = el('div', { classes: ['dl-window', 'cs-win', 'cs-order'], parent: root });
  orderWin.shown = false;
  el('span', { text: NAME, classes: ['dl-title-text'], parent: orderWin });
  const body = el('div', { classes: ['cs-order-body'], parent: orderWin });
  const refresh = el('button', { text: '5 tpoint tạo mới mục tiêu', classes: ['dl-btn', 'cs-order-refresh'], parent: orderWin, onClick: () => {
    const change = () => {
      st.target = nextTarget++;
      wallet.gold -= 5;
      showOrder();
    };
    if (!respond) return;
    if (rerollPrompt) rerollPrompt(change);
    else change();
  } });
  const cancelTask = el('button', { text: 'Hủy nhiệm vụ', classes: ['dl-btn', 'cs-order-cancel'], parent: orderWin });
  el('button', { text: 'Thoát', classes: ['dl-btn', 'cs-order-exit'], parent: orderWin, onClick: () => { orderWin.shown = false; } });
  function showOrder() {
    body.clear();
    const rows = [['Tên: ', ` ${order.name}`], ['Cấp: ', ' 70'], ['Bang: ', ' '],
      ['Đang lên mạng:', order.online ? ` ${order.channel}Khu ` : ' '], ['Đang ở đâu:', order.online ? ` ${order.map}  ${order.x}:${order.y}` : ' Không trên mạng']];
    for (const [label, value] of rows) {
      const row = el('div', { classes: ['cs-order-row'], parent: body });
      el('span', { text: label, classes: ['dl-blue'], parent: row });
      el('span', { text: value, classes: ['dl-white'], parent: row });
    }
    orderWin.shown = true;
  }

  // The reward window and the HUD icon that asks for it.
  const rewardWin = el('div', { classes: ['dl-window', 'cs-win', 'cs-reward', 'cs-noclose'], parent: root });
  rewardWin.shown = false;
  el('span', { text: 'Thích Khách thành công', classes: ['dl-title-text'], parent: rewardWin });
  const closeX = el('button', { classes: ['dl-close'], parent: rewardWin });
  closeX.shown = false;
  const claimBtn = el('button', { text: 'Nhận', classes: ['dl-btn', 'cs-reward-claim'], parent: rewardWin, onClick: () => {
    rewardWin.shown = false;
    if (respond) st.reward = false;
  } });
  const guide = el('div', { classes: ['guide-box'], attrs: { 'data-guide': 'cisha' }, parent: root });
  const icon = el('button', { classes: ['guide-btn'], parent: guide, onClick: showReward });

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
  const command = (name, settings, runId = 'fixture') => assassinPage(name, origin, 42, runId, settings);
  t.after(() => {
    command('stop');
    Date.now = realNow;
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  // A prompt box with a message and two buttons, as the game's alert shows it.
  const prompt = (words, onOk = () => {}) => {
    const box = el('div', { text: `${words} Xác nhận Hủy bỏ`, classes: ['vl-alert'], parent: root });
    el('div', { text: words, classes: ['vl-alert-text'], parent: box });
    const ok = el('button', { text: 'Xác nhận', parent: box, onClick: () => { box.shown = false; onOk(); } });
    el('button', { text: 'Hủy bỏ', parent: box, onClick: () => { box.shown = false; } });
    return { box, ok };
  };
  return {
    command, st, bag, slots, setLetters, wallet, main, scene, chars, game, dialog, emits, orderWin, refresh, cancelTask, rewardWin, claimBtn, icon, prompt,
    advance: ms => { clock += ms; },
    // The page as the page adapters run it.
    assassin: {
      prepare: async () => ({ target: { origin, characterId: 42 } }),
      command: async (_target, runId, name, settings) => command(name, settings, runId),
    },
    channeler: {
      command: async (_target, runId, name, settings) => channelPage(name, origin, 42, runId, settings),
    },
  };
}

// Polls a running step until it ends, letting promises settle between polls.
async function poll(fixture, runId = 'fixture', limit = 100) {
  for (let at = 0; at < limit; at++) {
    await new Promise(resolve => setImmediate(resolve));
    fixture.advance(300);
    const result = fixture.command('status', undefined, runId);
    if (!result.active) return result;
  }
  throw new Error('The step never ended.');
}

const settings = normalizeAssassinSettings(null);
const facts = (state, extra = {}) => ({
  dead: false, known: true, nearAccept: false, nearEnd: false, letters: 0,
  state: { status: 0, taken: 0, limit: 2, reward: false, closed: false, target: 0, ...state }, ...extra,
});

test('the choices are normalized with every paid option off', () => {
  assert.deepEqual(settings, { rerollMap: false, rerollDeaths: false, extras: false, extraCount: 1 });
  assert.deepEqual(normalizeAssassinSettings({ rerollMap: true, rerollDeaths: 'yes', extras: true, extraCount: 11 }),
    { rerollMap: true, rerollDeaths: false, extras: true, extraCount: 1 });
  assert.equal(normalizeAssassinSettings({ extraCount: 10 }).extraCount, 10);
});

test('a free turn is taken at Lục Tiểu Phụng, and a running mission is hunted, handed in, and claimed', () => {
  assert.equal(nextAssassinStep(settings, facts({})).kind, 'go');
  assert.equal(nextAssassinStep(settings, facts({}, { nearAccept: true })).kind, 'accept');
  assert.equal(nextAssassinStep(settings, facts({ status: 1, target: 700 })).kind, 'hunt');
  assert.equal(nextAssassinStep(settings, facts({ status: 1, target: 0 })).kind, 'wait');
  assert.equal(nextAssassinStep(settings, facts({ status: 2 })).kind, 'goEnd');
  assert.equal(nextAssassinStep(settings, facts({ status: 2 }, { nearEnd: true })).kind, 'handin');
  assert.equal(nextAssassinStep(settings, facts({ reward: true })).kind, 'claim');
  assert.equal(nextAssassinStep(settings, facts({ status: 3 })).outcome, 'stopped');
  assert.equal(nextAssassinStep(settings, facts({ closed: true })).outcome, 'skipped');
  assert.equal(nextAssassinStep(settings, facts({}, { dead: true })).outcome, 'stopped');
});

test('with no free turn left, extras need the choice, today\'s count, and a Mật Lệnh in the bag', () => {
  const used = facts({ taken: 2, limit: 2 }, { letters: 3 });
  assert.deepEqual(nextAssassinStep(settings, used), { kind: 'stop', message: 'Đã hết lượt Thích Khách miễn phí hôm nay.', outcome: 'skipped' });
  assert.equal(nextAssassinStep(settings, used, { kills: 1 }).kind, 'done');
  const on = normalizeAssassinSettings({ extras: true, extraCount: 2 });
  assert.equal(nextAssassinStep(on, used, { extras: 2 }).kind, 'extra');
  assert.match(nextAssassinStep(on, used, { extras: 0 }).message, /Đã dùng đủ 2 Thích Khách Mật Lệnh hôm nay/);
  assert.match(nextAssassinStep(on, { ...used, letters: 0 }, { extras: 2 }).message, /Không còn Thích Khách Mật Lệnh trong túi/);
  assert.match(nextAssassinStep(on, facts({ taken: 12, limit: 2 }, { letters: 3 }), { extras: 2 }).message, /đủ 12 lượt/);
  // Without VIP: 1 free turn and 10 extras.
  assert.equal(nextAssassinStep(on, facts({ taken: 0, limit: 1 }, { nearAccept: true, letters: 3 }), { extras: 2 }).kind, 'accept');
  assert.equal(nextAssassinStep(on, facts({ taken: 1, limit: 1 }, { letters: 3 }), { extras: 2 }).kind, 'extra');
  assert.equal(nextAssassinStep(on, facts({ taken: 10, limit: 1 }, { letters: 3 }), { extras: 2 }).kind, 'extra');
  assert.match(nextAssassinStep(on, facts({ taken: 11, limit: 1 }, { letters: 3 }), { extras: 2 }).message, /đủ 11 lượt/);

  // Today's count is per Vietnam day.
  const now = Date.UTC(2026, 11, 20, 18, 0);
  assert.equal(serverDay(now), '2026-12-21');
  assert.equal(extrasLeft(on, { day: '2026-12-21', used: 1 }, now), 1);
  assert.equal(extrasLeft(on, { day: '2026-12-20', used: 2 }, now), 2);
  assert.equal(extrasLeft(settings, null, now), 0);
});

test('a new target needs its own choice and stops at the run limit; an unknown or too high map is out of reach', () => {
  assert.match(rerollProblem(settings, 'map', 0), /Chưa bật Đổi mục tiêu khi không vào được map/);
  assert.match(rerollProblem(settings, 'deaths', 0), /Chưa bật Đổi mục tiêu khi chết quá 3 lần/);
  const both = normalizeAssassinSettings({ rerollMap: true, rerollDeaths: true });
  assert.equal(rerollProblem(both, 'map', 0), '');
  assert.equal(rerollProblem(both, 'deaths', REROLL_LIMIT - 1), '');
  assert.match(rerollProblem(both, 'deaths', REROLL_LIMIT), /Đã đổi mục tiêu 3 lần/);
  assert.match(mapProblem({ name: 'A', map: 'Nơi Lạ', sceneId: null }, 60), /Không tìm thấy bản đồ Nơi Lạ/);
  assert.match(mapProblem({ name: 'A', map: 'Hoa Sơn', sceneId: 20005, levelLimit: 80 }, 60), /Hoa Sơn cần cấp 80/);
  assert.equal(mapProblem({ name: 'A', map: 'Hoa Sơn', sceneId: 20005, levelLimit: 30 }, 60), '');
  const prey = preySettings({ target: 700, name: 'Kẻ Thù' }, { revive: true, townOnDeath: false, jumpToPlayers: true });
  assert.deepEqual(prey.prey, { id: 700, name: 'Kẻ Thù' });
  assert.equal(prey.jumpToPlayers, true);
  assert.equal(preySettings({ target: 700, name: 'Kẻ Thù' }, { revive: true, townOnDeath: false, jumpToPlayers: false }).jumpToPlayers, false);
});

test('accepting presses the (nhận) row once, confirmed by task:result and a turn taken', async t => {
  const fixture = gameFixture(t);
  assert.equal(fixture.command('start', { op: 'accept' }).active, true);
  const result = await poll(fixture);
  assert.equal(result.done, true, result.message);
  assert.equal(result.message, 'Đã nhận Thích Khách lượt 1/2.');
  assert.equal(fixture.st.status, 1);
  assert.equal(fixture.bag.countOf(LETTER), 1);
});

test('the hand-in gives exactly one Thích Khách Mật Lệnh', async t => {
  const fixture = gameFixture(t, { state: { status: 2, taken: 1, target: 700 }, letters: 1 });
  fixture.command('start', { op: 'handin' });
  const result = await poll(fixture);
  assert.equal(result.done, true, result.message);
  assert.equal(fixture.bag.countOf(LETTER), 0);
  assert.equal(fixture.st.reward, true);
});

test('a hand-in that takes more than one Thích Khách Mật Lệnh ends uncertain', async t => {
  const greedy = gameFixture(t, { state: { status: 2, taken: 1, target: 700 }, letters: 3, handinTakes: 2 });
  greedy.command('start', { op: 'handin' }, 'second');
  const uncertain = await poll(greedy, 'second');
  assert.equal(uncertain.uncertain, true);
  assert.match(uncertain.message, /số Thích Khách Mật Lệnh đổi -2/);
});

test('the reward is opened from the HUD icon and claimed with its only button, Nhận, once', async t => {
  const fixture = gameFixture(t, { state: { reward: true } });
  assert.equal(fixture.command('start', { op: 'claim' }).active, true);
  assert.equal(fixture.icon.clicks, 1);
  const result = await poll(fixture);
  assert.equal(result.done, true, result.message);
  assert.equal(fixture.claimBtn.clicks, 1);
  assert.equal(fixture.st.reward, false);
});

test('the target is read from the Mật Lệnh, its map looked up in the world map, and the window closed', async t => {
  const fixture = gameFixture(t, { state: { status: 1, taken: 1, target: 700 }, letters: 1, order: { name: 'Kẻ Thù', channel: 3, map: 'Hoa Sơn', x: 40, y: 50, online: true } });
  fixture.command('start', { op: 'order' });
  const result = await poll(fixture);
  assert.equal(result.done, true, result.message);
  assert.deepEqual(result.order, { name: 'Kẻ Thù', online: true, channel: 3, map: 'Hoa Sơn', x: 40, y: 50, sceneId: 20005, levelLimit: 30 });
  assert.equal(fixture.orderWin.shown, false);
  assert.equal(fixture.refresh.clicks, 0);
  assert.equal(fixture.cancelTask.clicks, 0);
  assert.equal(fixture.slots.get(30).count, 1, 'reading spends no Mật Lệnh');
});

test('a map name two walkable maps share is not guessed', async t => {
  const world = [{ id: 20005, name: 'Hoa Sơn', levelLimit: 30, to: [20015] }, { id: 20015, name: 'Hoa Sơn', levelLimit: 90, to: [20005] }];
  const fixture = gameFixture(t, { state: { status: 1, taken: 1, target: 700 }, letters: 1, world });
  fixture.command('start', { op: 'order' });
  const result = await poll(fixture);
  assert.equal(result.done, true, result.message);
  assert.equal(result.order.sceneId, null);
});

test('a target not on the server is reported offline', async t => {
  const offline = gameFixture(t, { state: { status: 1, taken: 1, target: 700 }, letters: 1, order: { name: 'Kẻ Thù', online: false } });
  offline.command('start', { op: 'order' }, 'second');
  assert.deepEqual((await poll(offline, 'second')).order, { name: 'Kẻ Thù', online: false });
});

test('a reroll presses the 5 TPoint button once, confirmed by a new target and exactly 5 TPoint', async t => {
  const fixture = gameFixture(t, { state: { status: 1, taken: 1, target: 650 }, letters: 1 });
  fixture.command('start', { op: 'reroll' });
  const result = await poll(fixture);
  assert.equal(result.done, true, result.message);
  assert.equal(result.message, 'Đã đổi mục tiêu, tốn 5 TPoint.');
  assert.equal(fixture.refresh.clicks, 1);
  assert.equal(fixture.wallet.gold, 15);
  assert.notEqual(fixture.st.target, 650);
  assert.equal(fixture.orderWin.shown, false);
});

test('an exact 5 TPoint prompt after the reroll press is confirmed once', async t => {
  const asked = gameFixture(t, { state: { status: 1, taken: 1, target: 650 }, letters: 1 });
  let box = null;
  asked.refresh.onClick = () => { box = asked.prompt('Tốn 5 tpoint tạo mới mục tiêu Thích Khách?', () => { asked.st.target = 701; asked.wallet.gold -= 5; }); };
  asked.command('start', { op: 'reroll' }, 'asked');
  assert.equal((await poll(asked, 'asked')).done, true);
  assert.equal(box.ok.clicks, 1);
  assert.equal(asked.refresh.clicks, 1);
});

test('a reroll that spends more than 5 TPoint ends uncertain', async t => {
  const dear = gameFixture(t, { state: { status: 1, taken: 1, target: 650 }, letters: 1 });
  dear.refresh.onClick = () => { dear.st.target = 701; dear.wallet.gold -= 10; };
  dear.command('start', { op: 'reroll' }, 'dear');
  const overspent = await poll(dear, 'dear');
  assert.equal(overspent.uncertain, true);
  assert.match(overspent.message, /tốn 10 TPoint thay vì 5/);
});

test('a reroll the server never answers is pressed once and not again', async t => {
  const silent = gameFixture(t, { state: { status: 1, taken: 1, target: 650 }, letters: 1, respond: false });
  silent.command('start', { op: 'reroll' }, 'silent');
  const unanswered = await poll(silent, 'silent');
  assert.equal(unanswered.uncertain, true);
  assert.equal(silent.refresh.clicks, 1);
});

test('an unexpected prompt after a reroll press is never pressed, and too little TPoint presses nothing', async t => {
  const shop = gameFixture(t, { state: { status: 1, taken: 1, target: 650 }, letters: 1 });
  let box = null;
  shop.refresh.onClick = () => { box = shop.prompt('Không đủ TPoint. Nạp thêm vàng?'); };
  shop.command('start', { op: 'reroll' }, 'shop');
  const stopped = await poll(shop, 'shop');
  assert.equal(stopped.uncertain, true);
  assert.match(stopped.message, /Auto MCT không bấm/);
  assert.equal(box.ok.clicks, 0);
  shop.command('stop', undefined, 'shop');
  box.box.shown = false;
  shop.wallet.gold = 4;
  shop.command('start', { op: 'reroll' }, 'poor');
  assert.match((await poll(shop, 'poor')).message, /Không đủ 5 TPoint/);
  assert.equal(shop.refresh.clicks, 1);
});

test('an extra uses one Mật Lệnh and confirms only the exact use prompt, once', async t => {
  let box = null;
  const fixture = gameFixture(t, {
    state: { status: 0, taken: 2, limit: 2 }, letters: 2,
    extraPrompt: start => { box = fixture.prompt('Sử dụng Thích Khách Mật Lệnh để nhận nhiệm vụ?', start); },
  });
  fixture.command('start', { op: 'extra' });
  const result = await poll(fixture);
  assert.equal(result.done, true, result.message);
  assert.equal(box.ok.clicks, 1);
  assert.equal(fixture.game.items.actions.uses, 1);
  assert.equal(fixture.st.status, 1);
});

test('an extra waits for a slow server to give the target', async t => {
  let start = null;
  const slow = gameFixture(t, { state: { status: 0, taken: 2, limit: 2 }, letters: 2, extraPrompt: begin => { start = begin; } });
  assert.equal(slow.command('start', { op: 'extra' }, 'slow').active, true);
  slow.advance(3000);
  slow.command('status', undefined, 'slow');
  slow.advance(100_000);
  assert.equal(slow.command('status', undefined, 'slow').active, true);
  start();
  const result = await poll(slow, 'slow');
  assert.equal(result.done, true, result.message);
  assert.equal(slow.game.items.actions.uses, 1);
});

test('an extra the server never answers ends uncertain, saying the Mật Lệnh is still in the bag', async t => {
  const silent = gameFixture(t, { state: { status: 0, taken: 2, limit: 2 }, letters: 2, extraPrompt: () => {} });
  silent.command('start', { op: 'extra' }, 'silent');
  silent.advance(3000);
  silent.command('status', undefined, 'silent');
  silent.advance(120_000);
  const stopped = silent.command('status', undefined, 'silent');
  assert.equal(stopped.uncertain, true);
  assert.match(stopped.message, /sau 2 phút game chưa nhận, Mật Lệnh vẫn còn trong túi/);
  assert.equal(silent.game.items.actions.uses, 1);
});

test('an extra waits for the last turn to settle and the Mật Lệnh cooldown before its one use', async t => {
  const fixture = gameFixture(t, { state: { status: 0, taken: 2, limit: 2 }, letters: 2 });
  let cooldown = 5000;
  fixture.bag.cooldownLeft = id => (id === LETTER ? cooldown : 0);
  assert.equal(fixture.command('start', { op: 'extra' }).active, true);
  assert.equal(fixture.game.items.actions.uses, 0);
  fixture.advance(3000);
  assert.equal(fixture.command('status').active, true);
  assert.equal(fixture.game.items.actions.uses, 0, 'still on cooldown');
  cooldown = 0;
  const result = await poll(fixture);
  assert.equal(result.done, true, result.message);
  assert.equal(fixture.game.items.actions.uses, 1);
});

// The hand-in as the live client shows it: the row opens a talk page, and turning that page closes the dialog and sends.
function pagedHandin(t) {
  const fixture = gameFixture(t, { state: { status: 2, taken: 1, target: 700 }, letters: 1 });
  const { dialog, game } = fixture;
  const sent = { count: 0, picks: 0 };
  let send;
  dialog.underEl = el('div', { classes: ['npc-under'], parent: document, onClick: () => dialog.next?.() });
  const interact = game.interact;
  const menu = () => {
    interact({ cfgId: 1681 });
    dialog.next = null;
    const row = dialog.listEl.children[0];
    send = row.onClick;
    row.onClick = () => {
      sent.picks++;
      dialog.listEl.clear();
      dialog.next = () => { dialog.next = null; dialog.close(); sent.count++; sent.answer?.(); };
    };
  };
  sent.answer = () => send();
  game.interact = menu;
  return { fixture, sent, menu };
}

test('a second menu that puts the talk back at the start has the row picked again, and hands in once', async t => {
  const { fixture, sent, menu } = pagedHandin(t);
  fixture.command('start', { op: 'handin' });
  assert.equal(sent.picks, 1);
  menu();
  const result = await poll(fixture);
  assert.equal(result.done, true, result.message);
  assert.deepEqual([sent.picks, sent.count], [2, 1]);
});

test('a menu that comes after the hand-in was sent is never picked again', async t => {
  const { fixture, sent, menu } = pagedHandin(t);
  sent.answer = null;
  fixture.command('start', { op: 'handin' });
  fixture.command('status');
  assert.equal(sent.count, 1);
  menu();
  const result = await poll(fixture);
  assert.equal(result.uncertain, true);
  assert.deepEqual([sent.picks, sent.count], [1, 1]);
});

test('a prompt to buy a Mật Lệnh after using one is never pressed', async t => {
  let buy = null;
  const shop = gameFixture(t, {
    state: { status: 0, taken: 2, limit: 2 }, letters: 2,
    extraPrompt: () => { buy = shop.prompt('Mua Thích Khách Mật Lệnh với 10 tpoint?'); },
  });
  shop.command('start', { op: 'extra' }, 'shop');
  const stopped = await poll(shop, 'shop');
  assert.equal(stopped.uncertain, true);
  assert.equal(buy.ok.clicks, 0);
  assert.equal(shop.game.items.actions.uses, 1);
});

test('a prompt already on screen stops every step before any press', async t => {
  const fixture = gameFixture(t, { state: { status: 1, taken: 1, target: 650 }, letters: 1 });
  const { ok } = fixture.prompt('Đồng ý rời khỏi bản đồ?');
  for (const op of ['accept', 'order', 'reroll', 'claim']) {
    const refused = fixture.command('start', { op });
    assert.equal(refused.active, false, op);
    assert.match(refused.message, /hộp thoại khác/, op);
  }
  assert.equal(ok.clicks, 0);
  assert.equal(fixture.refresh.clicks, 0);
});

// The rest of the game for a whole run: a travel page that arrives at once, and a Tự Đánh that defeats the target.
function helpers(fixture, { blocked = false, deadly = 0 } = {}) {
  const storage = {
    data: {},
    get: async key => ({ [key]: storage.data[key] }),
    set: async (items) => { Object.assign(storage.data, items); },
  };
  const walker = {
    walks: [],
    async command(_target, _runId, name, spot) {
      if (name !== 'start') return { active: false, message: '' };
      this.walks.push(spot.npcId ?? [spot.sceneId, spot.tx, spot.ty]);
      if (blocked && !spot.npcId) return { active: false, arrived: false, blocked: true, message: 'Game không tìm được đường đi bộ tới bản đồ đó.' };
      if (spot.npcId) {
        fixture.scene.info = { id: 20002, name: 'Tương Dương' };
        Object.assign(fixture.main, { tx: 78, ty: 146 });
      } else {
        fixture.scene.info = { id: spot.sceneId, name: spot.sceneName };
        Object.assign(fixture.main, { tx: spot.tx, ty: spot.ty });
      }
      return { active: false, arrived: true, message: 'Đã tới.' };
    },
  };
  // Against target `deadly`, the character dies (and revives) 4 times instead.
  const fighter = {
    fights: [],
    deaths: 0,
    async command(_target, _runId, name, settings) {
      if (name === 'start') {
        this.fights.push(settings);
        this.deaths = 0;
        return { active: true, message: 'Đang đánh…', deaths: 0 };
      }
      if (name === 'status') {
        if (fixture.st.target === deadly) this.deaths = 4;
        // The target falls; the server marks the mission ready to hand in.
        else Object.assign(fixture.st, { status: 2 });
        return { active: true, message: 'Đang đánh…', deaths: this.deaths };
      }
      return { active: false, message: 'Đã dừng.', deaths: this.deaths };
    },
  };
  return { storage, walker, fighter };
}

test('Thích Khách takes a free turn, moves to the target\'s channel, defeats them, hands in, claims, and goes back', async t => {
  const fixture = gameFixture(t, { state: { limit: 1 }, order: { name: 'Kẻ Thù', channel: 2, map: 'Hoa Sơn', x: 40, y: 50, online: true } });
  fixture.main.tx = 10;
  const { storage, walker, fighter } = helpers(fixture);
  const session = createAssassinSession({ walker, fighter, assassin: fixture.assassin, channeler: fixture.channeler, storage });
  await session.saveSettings({ rerollMap: false });
  const timer = setInterval(() => fixture.advance(300), 20);
  t.after(() => clearInterval(timer));
  await session.start();
  const snap = session.snapshot();
  assert.equal(snap.outcome, 'done', snap.message);
  assert.equal(snap.kills, 1);
  assert.equal(snap.message, 'Đã xong 1 lượt Thích Khách. Đã hết lượt Thích Khách miễn phí hôm nay.');
  assert.deepEqual(walker.walks, [1681, [20005, 40, 50], 1681]);
  assert.equal(fighter.fights.length, 1);
  assert.deepEqual(fighter.fights[0].prey, { id: 700, name: 'Kẻ Thù' });
  assert.equal(fighter.fights[0].targetMode, 'playersOnly');
  assert.equal(fighter.fights[0].revive, true, 'Tự Đánh\'s own revive setting');
  assert.equal(fighter.fights[0].jumpToPlayers, false, 'Tự PK\'s jump switch, never saved');
  assert.deepEqual(fixture.emits.filter(([name]) => name === 'channel:change').map(([, event]) => event.id), [2, 1]);
  assert.equal(fixture.game.channel.id, 1);
  assert.equal(fixture.claimBtn.clicks, 1);
  assert.equal(fixture.refresh.clicks, 0);
});

// Channel changes the server refuses while `refuses()` holds, as after a fight, with its notice of the seconds left, or
// with no answer when `seconds` is null.
function refusingChannels(t, refuses, { seconds = 17, tick = 300 } = {}) {
  const fixture = gameFixture(t, {
    state: { status: 1, taken: 1, limit: 1, target: 700 }, letters: 1,
    order: { name: 'Kẻ Thù', channel: 2, map: 'Hoa Sơn', x: 40, y: 50, online: true },
  });
  fixture.scene.info = { id: 20005, name: 'Hoa Sơn' };
  const parts = helpers(fixture);
  const asked = [];
  const { bus } = window.vlcm;
  const { emit } = bus;
  bus.emit = (name, event) => {
    if (name !== 'channel:change') return emit(name, event);
    asked.push({ channel: event.id, sceneId: fixture.scene.info.id, at: Date.now() });
    if (!refuses(fixture, asked)) emit(name, event);
    else if (seconds !== null) emit('notice', { type: 1, text: `Sau khi rời trạng thái chiến đấu có thể đổi kênh, còn: ${seconds} giây` });
  };
  const session = createAssassinSession({ ...parts, assassin: fixture.assassin, channeler: fixture.channeler });
  const timer = setInterval(() => fixture.advance(tick), 20);
  t.after(() => clearInterval(timer));
  return { fixture, parts, asked, session };
}
const places = asked => asked.map(({ channel, sceneId }) => [channel, sceneId]);

test('a channel change refused after a fight is asked again where the character stands once the notice\'s time is up', async t => {
  const { parts, asked, session } = refusingChannels(t, (_fixture, asked) => asked.length === 1);
  await session.start();
  assert.equal(session.snapshot().kills, 1, session.snapshot().message);
  assert.deepEqual(places(asked).slice(0, 2), [[2, 20005], [2, 20005]]);
  assert.ok(asked[1].at - asked[0].at >= 17_000);
  assert.deepEqual(parts.walker.walks[0], [20005, 40, 50], 'no trip to Tương Dương first');
});

test('a channel change refused again in the field is tried from Tương Dương, without waiting there', async t => {
  const { parts, asked, session } = refusingChannels(t, fixture => fixture.scene.info.id !== 20002);
  await session.start();
  assert.equal(session.snapshot().kills, 1, session.snapshot().message);
  assert.deepEqual(places(asked).slice(0, 3), [[2, 20005], [2, 20005], [2, 20002]]);
  assert.ok(asked[2].at - asked[1].at < 15_000);
  assert.deepEqual(parts.walker.walks.slice(0, 2), [1681, [20005, 40, 50]]);
});

test('channel changes refused in Tương Dương too end the run skipped after 3 tries there', async t => {
  const { parts, asked, session } = refusingChannels(t, () => true, { seconds: null, tick: 2000 });
  await session.start();
  assert.equal(session.snapshot().outcome, 'skipped');
  assert.match(session.snapshot().message, /Không đổi được sang kênh 2\. Đã thử 3 lần trong Tương Dương/);
  assert.deepEqual(asked.map(({ sceneId }) => sceneId), [20005, 20002, 20002, 20002]);
  assert.deepEqual(parts.walker.walks, [1681]);
  assert.equal(parts.fighter.fights.length, 0);
});

test('stopping while waiting to change channel again ends the run without another try', async t => {
  const { asked, session } = refusingChannels(t, () => true);
  session.subscribe(({ message }) => { if (message.startsWith('Vừa chiến đấu')) session.stop(); });
  await session.start();
  assert.equal(session.snapshot().outcome, 'stopped');
  assert.equal(asked.length, 1);
});

// A run whose target starts offline; `onWait(fixture, waits)` runs each time it starts waiting.
function offlineTarget(t, onWait) {
  const order = { name: 'Kẻ Thù', channel: 1, map: 'Hoa Sơn', x: 40, y: 50, online: false };
  const fixture = gameFixture(t, { state: { status: 1, taken: 1, limit: 1, target: 700 }, letters: 1, order });
  const parts = helpers(fixture);
  const session = createAssassinSession({ ...parts, assassin: fixture.assassin, channeler: fixture.channeler });
  let waits = 0;
  session.subscribe(({ phase, message }) => { if (phase === 'offline' && message.includes('không trên mạng')) onWait({ fixture, order, session }, ++waits); });
  const timer = setInterval(() => fixture.advance(1000), 20);
  t.after(() => clearInterval(timer));
  return { fixture, parts, session };
}

test('an offline target is waited for, and the one the game names instead is hunted', async t => {
  const { fixture, parts, session } = offlineTarget(t, ({ fixture, order }, waits) => {
    if (waits !== 3) return;
    fixture.st.target = 701;
    Object.assign(order, { name: 'Người Mới', online: true });
  });
  await session.start();
  assert.equal(session.snapshot().kills, 1, session.snapshot().message);
  assert.deepEqual(parts.fighter.fights.map(({ prey }) => prey), [{ id: 701, name: 'Người Mới' }]);
  assert.equal(fixture.refresh.clicks, 0, 'no TPoint spent on it');
});

test('waiting for an offline target ends on Stop', async t => {
  const { session } = offlineTarget(t, ({ session }) => session.stop());
  await session.start();
  assert.equal(session.snapshot().outcome, 'stopped');
  assert.equal(session.snapshot().message, 'Đã dừng.');
});

test('waiting for an offline target ends when the mission runs out of time', async t => {
  const { session } = offlineTarget(t, ({ fixture }) => { fixture.st.status = 3; });
  await session.start();
  assert.match(session.snapshot().message, /quá giờ/);
});

for (const [misses, ended] of [[2, 'Đã dừng.'], [9, 'Không mở được Thích Khách Mật Lệnh.']]) {
  test(`a Mật Lệnh that does not open ${misses} times in a row is opened at most 3 times`, async t => {
    const { fixture, session } = offlineTarget(t, ({ session }) => session.stop());
    const { actions } = fixture.game.items;
    const { useOne } = actions;
    let uses = 0;
    actions.useOne = slot => { if (++uses > misses) useOne.call(actions, slot); };
    await session.start();
    assert.equal(uses, 3);
    assert.equal(session.snapshot().message, ended);
  });
}

test('Thích Khách jumps as Tự PK\'s saved switch and style say, and revives as Tự Đánh\'s', async t => {
  const fixture = gameFixture(t, { state: { limit: 1 }, order: { name: 'Kẻ Thù', channel: 1, map: 'Hoa Sơn', x: 40, y: 50, online: true } });
  const { storage, walker, fighter } = helpers(fixture);
  storage.data.pkSettings = { jumpToPlayers: true, pkJumpStyle: 'retreat' };
  storage.data.trainingSettings = { jumpToPlayers: false, pkJumpStyle: 'around', walkBack: true };
  const session = createAssassinSession({ walker, fighter, assassin: fixture.assassin, channeler: fixture.channeler, storage });
  const timer = setInterval(() => fixture.advance(300), 20);
  t.after(() => clearInterval(timer));
  await session.start();
  assert.equal(session.snapshot().outcome, 'done', session.snapshot().message);
  assert.equal(fighter.fights.length, 1);
  assert.equal(fighter.fights[0].jumpToPlayers, true);
  assert.equal(fighter.fights[0].pkJumpStyle, 'retreat');
  assert.equal(fighter.fights[0].revive, true, 'Tự Đánh\'s own revive setting, defaulted');
  assert.equal(fighter.fights[0].townOnDeath, true, 'Tự Đánh\'s own walk back setting');
});

test('with Đổi mục tiêu khi không vào được map off, an unreachable map ends skipped without spending', async t => {
  const off = gameFixture(t, { state: { status: 1, taken: 1, limit: 1, target: 650 }, letters: 1 });
  const parts = helpers(off, { blocked: true });
  const session = createAssassinSession({ ...parts, assassin: off.assassin });
  const timer = setInterval(() => off.advance(300), 20);
  t.after(() => clearInterval(timer));
  await session.start();
  assert.equal(session.snapshot().outcome, 'skipped');
  assert.match(session.snapshot().message, /không tìm được đường đi bộ/);
  assert.equal(off.refresh.clicks, 0);
  assert.equal(off.wallet.gold, 20);
});

test('with Đổi mục tiêu khi không vào được map on, an unreachable map buys a new target, at most 3 in a run', async t => {
  const on = gameFixture(t, { state: { status: 1, taken: 1, limit: 1, target: 650 }, letters: 1 });
  const onParts = helpers(on, { blocked: true });
  const rerolling = createAssassinSession({ ...onParts, assassin: on.assassin });
  await rerolling.saveSettings({ rerollMap: true });
  const ticking = setInterval(() => on.advance(300), 20);
  t.after(() => clearInterval(ticking));
  await rerolling.start();
  // Every new target is out of reach too, so it buys at most REROLL_LIMIT of them.
  assert.equal(on.refresh.clicks, REROLL_LIMIT);
  assert.equal(on.wallet.gold, 20 - 5 * REROLL_LIMIT);
  assert.equal(rerolling.snapshot().outcome, 'skipped');
});

test('extras are taken up to today\'s count, each counted as soon as it is used', async t => {
  const fixture = gameFixture(t, { state: { status: 0, taken: 2, limit: 2 }, letters: 3 });
  const { storage, walker, fighter } = helpers(fixture);
  storage.data.assassinExtras = { day: serverDay(Date.now()), used: 1 };
  const session = createAssassinSession({ walker, fighter, assassin: fixture.assassin, storage });
  await session.saveSettings({ extras: true, extraCount: 2 });
  const timer = setInterval(() => fixture.advance(300), 20);
  t.after(() => clearInterval(timer));
  await session.start();
  const snap = session.snapshot();
  assert.equal(snap.outcome, 'done', snap.message);
  assert.equal(snap.kills, 1);
  assert.match(snap.message, /Đã dùng đủ 2 Thích Khách Mật Lệnh hôm nay/);
  assert.equal(storage.data.assassinExtras.used, 2);
  assert.equal(fixture.st.taken, 3);
});

test('after more than 3 deaths on one target, Thích Khách ends skipped with the choice off, and buys one new target with it on', async t => {
  const off = gameFixture(t, { state: { status: 1, taken: 1, limit: 1, target: 650 }, letters: 1, order: { name: 'Cao Thủ', channel: 1, map: 'Tương Dương', x: 80, y: 146, online: true } });
  const parts = helpers(off, { deadly: 650 });
  const session = createAssassinSession({ ...parts, assassin: off.assassin });
  const timer = setInterval(() => off.advance(300), 20);
  t.after(() => clearInterval(timer));
  await session.start();
  assert.equal(session.snapshot().outcome, 'skipped');
  assert.match(session.snapshot().message, /Đã chết 4 lần trước mục tiêu này/);
  assert.equal(off.refresh.clicks, 0);
});

test('with Đổi mục tiêu khi chết quá 3 lần on, the new target is hunted and handed in', async t => {
  const on = gameFixture(t, { state: { status: 1, taken: 1, limit: 1, target: 650 }, letters: 1, order: { name: 'Cao Thủ', channel: 1, map: 'Tương Dương', x: 80, y: 146, online: true } });
  const parts = helpers(on, { deadly: 650 });
  const session = createAssassinSession({ ...parts, assassin: on.assassin });
  await session.saveSettings({ rerollDeaths: true });
  const timer = setInterval(() => on.advance(300), 20);
  t.after(() => clearInterval(timer));
  await session.start();
  const snap = session.snapshot();
  assert.equal(snap.outcome, 'done', snap.message);
  assert.equal(snap.kills, 1);
  assert.equal(on.refresh.clicks, 1);
  assert.equal(on.wallet.gold, 15);
  assert.deepEqual(parts.fighter.fights.map(({ prey }) => prey.id), [650, 700]);
});
