import test from 'node:test';
import assert from 'node:assert/strict';
import { giftPage } from '../../extension/game/gift-page.mjs';
import { boxWait, giftSummary, giftsOf, nextGift } from '../../extension/routines/gift.mjs';
import { createGiftSession } from '../../extension/runner/gift-session.mjs';

const origin = 'https://h5.mongchiton.vn';

test('each window offers its claimable gifts in its own order, and a claimed one is never offered again', () => {
  const sign = { open: true, signed: false, tiers: [
    { day: 2, state: 2, items: [] }, { day: 5, state: 1, items: [{ id: 900, count: 2, name: 'Kim Sang Dược' }] }, { day: 10, state: 0, items: [] },
  ] };
  assert.deepEqual(giftsOf('sign', sign).map(({ label }) => label), ['Tích lũy hôm nay', 'Quà tích lũy 5 ngày']);
  assert.deepEqual(giftsOf('sign', { ...sign, open: false }), []);
  const active = { checked: true, chests: [{ index: 1, need: 20, state: 2, items: [] }, { index: 2, need: 40, state: 1, items: [] }, { index: 3, need: 60, state: 0, items: [] }] };
  assert.deepEqual(giftsOf('active', active).map(({ kind, index }) => [kind, index]), [['chest', 2]]);
  const online = { logins: [{ day: 1, state: 1, items: [] }, { day: 3, state: 0, items: [] }], box: 0 };
  assert.deepEqual(giftsOf('online', online).map(({ label }) => label), ['Quà đăng nhập 1 ngày', 'Hộp quà online']);
  assert.deepEqual(giftsOf('online', { ...online, box: 75 }).map(({ kind }) => kind), ['login']);
  assert.equal(nextGift('online', online, new Set(['login:1'])).kind, 'box');
  assert.equal(nextGift('online', online, new Set(['login:1', 'box:'])), null);
});

test('the summary names what was claimed and how long the Hộp quà online still has to go', () => {
  assert.equal(boxWait(605), '10 phút 5 giây');
  assert.equal(giftSummary(['Tích lũy hôm nay', 'Rương Năng động 40'], -1), 'Đã nhận 2 quà: Tích lũy hôm nay, Rương Năng động 40.');
  assert.equal(giftSummary([], 65), 'Không có quà nào để nhận lúc này. Hộp quà online còn 1 phút 5 giây.');
});

// A tiny DOM: elements with classes, data attributes, children, and visibility that follows their parents, and a
// selector matcher for what the gift page asks: compound class and tag selectors, attributes, descendants, and lists.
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
    classList: { contains: name => set.has(name), toggle: (name, on) => (on ? set.add(name) : set.delete(name)) },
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
  };
  parent?.children.push(node);
  return node;
}

// The game's gift windows and the server behind them. Each claim the server takes marks the gift claimed, puts its
// items in the bag, and answers on `daily:data`; with `respond` off it never answers.
function gameFixture(t, { respond = true, freeSlots = 10 } = {}) {
  const root = el('body');
  const store = {
    sign: { open: true, today: 5, mask: 0b10110, tiers: [
      { day: 2, state: 2, rewards: [] }, { day: 3, state: 1, rewards: [{ id: 900, count: 2, name: 'Kim Sang Dược' }] }, { day: 5, state: 0, rewards: [] },
    ] },
    active: { score: 45, checked: false, chests: [
      { need: 20, state: 2, reward: { id: 901, count: 1, name: 'Rương A' } }, { need: 40, state: 1, reward: { id: 902, count: 1, name: 'Rương B' } },
      { need: 60, state: 0, reward: { id: 903, count: 1, name: 'Rương C' } }, { need: 100, state: 0, reward: { id: 904, count: 1, name: 'Rương D' } },
    ] },
    online: { loginDays: 2, logins: [{ day: 1, state: 1, rewards: [{ id: 905, count: 3, name: 'Nội Lực Đan' }] }, { day: 3, state: 0, rewards: [] }] },
    boxLeftNow: 0,
    boxLeft() { return this.boxLeftNow; },
  };
  const counts = new Map();
  const listeners = new Set();
  const answer = what => { for (const listener of [...listeners]) listener({ what, store }); };
  const give = rewards => { for (const { id, count } of rewards) if (id > 0) counts.set(id, (counts.get(id) ?? 0) + count); };
  const serve = (change, what) => () => {
    if (!respond) return;
    change();
    render();
    answer(what);
  };

  const signWin = el('div', { classes: ['dl-window', 'dl-sign'], parent: root });
  signWin.shown = false;
  el('button', { text: 'Đóng', classes: ['dl-btn', 'dl-close'], parent: signWin, onClick: () => { signWin.shown = false; } });
  const signBtn = el('button', { text: 'Tích lũy', classes: ['dl-btn', 'dl-sign-btn'], parent: signWin,
    onClick: serve(() => { store.sign.mask |= 1 << store.sign.today; }, 'sign') });
  const tabBar = el('div', { classes: ['dl-tabs', 'dl-sign-tabs'], parent: signWin });
  let selected = 2;
  const tabs = store.sign.tiers.map(({ day }) => el('button', { text: `${day} ngày`, classes: ['dl-btn', 'dl-tab'], parent: tabBar,
    onClick: () => { selected = day; render(); } }));
  const tierOf = day => store.sign.tiers.find(tier => tier.day === day);
  const getBtn = el('button', { text: 'Nhận quà', classes: ['dl-btn', 'dl-sign-get'], parent: signWin,
    onClick: () => { const tier = tierOf(selected); serve(() => { tier.state = 2; give(tier.rewards); }, 'sign')(); } });

  const activityWin = el('div', { classes: ['dl-window', 'dl-activity'], parent: root });
  activityWin.shown = false;
  el('button', { text: 'Đóng', classes: ['dl-btn', 'dl-close'], parent: activityWin, onClick: () => { activityWin.shown = false; } });
  const panes = Object.fromEntries(['active', 'online'].map(tab => [tab, el('div', { classes: ['dl-abs', 'dl-pane'], attrs: { 'data-tab': tab }, parent: activityWin })]));
  const checkBtn = el('button', { text: 'Nhận', classes: ['dl-btn', 'dl-abs', 'dl-second'], parent: panes.active,
    onClick: serve(() => { store.active.checked = true; }, 'active') });
  const chestBtns = store.active.chests.map(chest => el('button', { text: 'Nhận', classes: ['dl-btn', 'dl-abs', 'dl-small', 'dl-chest'], parent: panes.active,
    onClick: serve(() => { chest.state = 2; give([chest.reward]); }, 'active') }));
  const loginBtns = store.online.logins.map((login) => {
    const row = el('div', { classes: ['dl-row'], parent: panes.online });
    el('div', { text: `Tuần này đăng nhập ${login.day} ngày`, classes: ['dl-abs', 'dl-white'], parent: row });
    return el('button', { text: 'Nhận', classes: ['dl-btn', 'dl-abs', 'dl-small'], parent: row,
      onClick: serve(() => { login.state = 2; give(login.rewards); }, 'online') });
  });
  const box = el('button', { text: 'Quà tặng', classes: ['dl-giftbox'], parent: panes.online,
    onClick: serve(() => { store.boxLeftNow = 900; }, 'box') });
  const showTab = tab => { for (const [key, pane] of Object.entries(panes)) pane.shown = key === tab; };

  function render() {
    signBtn.disabled = (store.sign.mask & (1 << store.sign.today)) !== 0;
    tabs.forEach((tab, at) => tab.classList.toggle('is-down', store.sign.tiers[at].day === selected));
    getBtn.disabled = tierOf(selected)?.state !== 1;
    getBtn.textContent = tierOf(selected)?.state === 2 ? 'Đã nhận' : 'Nhận quà';
    checkBtn.disabled = store.active.checked;
    chestBtns.forEach((button, at) => { button.disabled = store.active.chests[at].state !== 1; });
    loginBtns.forEach((button, at) => {
      const login = store.online.logins[at];
      button.disabled = login.state === 2 || store.online.loginDays < login.day;
    });
    box.disabled = store.boxLeftNow !== 0;
    box.classList.toggle('is-ready', store.boxLeftNow === 0);
    box.classList.toggle('is-wait', store.boxLeftNow > 0);
  }
  render();

  const bus = {
    on: (name, listener) => name === 'daily:data' && listeners.add(listener),
    off: (name, listener) => listeners.delete(listener),
    emit(name, event) {
      assert.equal(name, 'daily:open');
      if (event.panel === 'sign') signWin.shown = true;
      else {
        activityWin.shown = true;
        showTab(event.panel);
      }
      answer(event.panel);
    },
  };
  const game = { self: { id: 42 }, loading: false, items: { store: { countOf: id => counts.get(id) ?? 0, freeSlots: () => freeSlots } } };
  const doc = Object.assign(root, { documentElement: el('html'), visibilityState: 'visible' });
  const globals = {
    window: { vlcm: { game, scene: { main: {} }, bus, socket: { open: true } } }, location: { origin, pathname: '/choi/' },
    document: doc, getComputedStyle: () => ({ visibility: 'visible' }),
  };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const command = (name, settings, runId = 'fixture') => giftPage(name, origin, 42, runId, settings);
  t.after(() => {
    command('stop');
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  return {
    command, store, counts, signWin, activityWin, signBtn, getBtn, checkBtn, chestBtns, loginBtns, box, root,
    showPrompt: () => el('button', { text: 'Xác nhận', parent: root }),
    // The gift page as the page adapter runs it.
    gifter: {
      prepare: async () => ({ target: { origin, characterId: 42 } }),
      command: async (_target, runId, name, settings) => command(name, settings, runId),
    },
  };
}

test('opening Mỗi ngày tích lũy reports its gifts from the server answer', t => {
  const { command, signWin } = gameFixture(t);
  assert.equal(command('start', { op: 'open', panel: 'sign' }).active, true);
  assert.equal(signWin.shown, true);
  const opened = command('status');
  assert.equal(opened.done, true);
  assert.deepEqual(opened.facts, {
    open: true, signed: false,
    tiers: [{ day: 2, state: 2, items: [] }, { day: 3, state: 1, items: [{ id: 900, count: 2, name: 'Kim Sang Dược' }] }, { day: 5, state: 0, items: [] }],
  });
});

test('a tier is claimed on its own tab, once, and confirmed by its state and the item in the bag', t => {
  const { command, getBtn, counts } = gameFixture(t);
  command('start', { op: 'open', panel: 'sign' });
  command('status');
  const gift = { kind: 'tier', day: 3 };
  assert.equal(command('start', { op: 'claim', gift, label: 'Quà tích lũy 3 ngày', items: [900] }).active, true);
  assert.equal(getBtn.clicks, 1);
  const claimed = command('status');
  assert.equal(claimed.done, true);
  assert.equal(claimed.message, 'Đã nhận Quà tích lũy 3 ngày.');
  assert.equal(claimed.facts.tiers[1].state, 2);
  assert.equal(counts.get(900), 2);
});

test('a disabled gift is never pressed', t => {
  const { command, getBtn } = gameFixture(t);
  command('start', { op: 'open', panel: 'sign' });
  command('status');
  const result = command('start', { op: 'claim', gift: { kind: 'tier', day: 5 }, label: 'Quà tích lũy 5 ngày', items: [] });
  assert.equal(result.active, false);
  assert.match(result.message, /Không thấy nút nhận Quà tích lũy 5 ngày/);
  assert.equal(getBtn.clicks, 0);
});

test('a claim the server never confirms ends uncertain after one press and is not pressed again', async t => {
  const { command, checkBtn } = gameFixture(t, { respond: false });
  command('start', { op: 'open', panel: 'active' });
  command('status');
  command('start', { op: 'claim', gift: { kind: 'check' }, label: 'Báo danh Năng động', items: [] });
  const realNow = Date.now;
  t.after(() => { Date.now = realNow; });
  Date.now = () => realNow() + 9000;
  const result = command('status');
  assert.equal(result.uncertain, true);
  assert.match(result.message, /chưa xác nhận được/);
  assert.equal(checkBtn.clicks, 1);
});

test('a claimed gift whose item never reaches the bag is not confirmed', t => {
  const { command, store, chestBtns } = gameFixture(t);
  command('start', { op: 'open', panel: 'active' });
  command('status');
  store.active.chests[1].reward = { id: 902, count: 0, name: 'Rương B' };
  command('start', { op: 'claim', gift: { kind: 'chest', index: 2 }, label: 'Rương Năng động 40', items: [902] });
  assert.equal(chestBtns[1].clicks, 1);
  assert.equal(command('status').active, true, 'still waiting for the item');
});

test('a dialog on screen stops before any press, and one that comes up after a press ends it uncertain', t => {
  const { command, showPrompt, checkBtn, loginBtns } = gameFixture(t, { respond: false });
  command('start', { op: 'open', panel: 'active' });
  command('status');
  const prompt = showPrompt();
  const refused = command('start', { op: 'claim', gift: { kind: 'check' }, label: 'Báo danh Năng động', items: [] });
  assert.equal(refused.active, false);
  assert.match(refused.message, /hộp thoại khác/);
  assert.equal(checkBtn.clicks, 0);
  prompt.shown = false;

  command('start', { op: 'open', panel: 'online' }, 'second');
  command('status', undefined, 'second');
  command('start', { op: 'claim', gift: { kind: 'login', day: 1 }, label: 'Quà đăng nhập 1 ngày', items: [905] }, 'second');
  assert.equal(loginBtns[0].clicks, 1);
  showPrompt();
  const ended = command('status', undefined, 'second');
  assert.equal(ended.uncertain, true);
  assert.match(ended.message, /hộp thoại sau khi nhận Quà đăng nhập 1 ngày/);
  assert.equal(prompt.clicks, 0);
});

test('a bag with 1 free slot or less claims nothing', t => {
  const { command, checkBtn } = gameFixture(t, { freeSlots: 1 });
  command('start', { op: 'open', panel: 'active' });
  command('status');
  const result = command('start', { op: 'claim', gift: { kind: 'check' }, label: 'Báo danh Năng động', items: [] });
  assert.equal(result.message, 'Hành trang cần hơn 1 ô trống để nhận quà.');
  assert.equal(checkBtn.clicks, 0);
});

test('Nhận quà claims every enabled gift of both windows once, skips the rest, and closes the windows', async t => {
  const fixture = gameFixture(t);
  const session = createGiftSession({ gifter: fixture.gifter });
  await session.start();
  const { phase, outcome, message, claimed } = session.snapshot();
  assert.equal(phase, 'off');
  assert.equal(outcome, 'done');
  assert.deepEqual(claimed, ['Tích lũy hôm nay', 'Quà tích lũy 3 ngày', 'Báo danh Năng động', 'Rương Năng động 40', 'Quà đăng nhập 1 ngày', 'Hộp quà online']);
  assert.equal(message, `Đã nhận 6 quà: ${claimed.join(', ')}. Hộp quà online còn 15 phút 0 giây.`);
  for (const button of [fixture.signBtn, fixture.getBtn, fixture.checkBtn, fixture.chestBtns[1], fixture.loginBtns[0], fixture.box]) assert.equal(button.clicks, 1);
  for (const button of [fixture.chestBtns[0], fixture.chestBtns[2], fixture.chestBtns[3], fixture.loginBtns[1]]) assert.equal(button.clicks, 0);
  assert.deepEqual([fixture.counts.get(900), fixture.counts.get(902), fixture.counts.get(905)], [2, 1, 3]);
  assert.equal(fixture.signWin.shown, false);
  assert.equal(fixture.activityWin.shown, false);
});

test('Nhận quà with nothing to claim ends skipped and says when the Hộp quà online is ready', async t => {
  const fixture = gameFixture(t);
  const { store } = fixture;
  store.sign.mask |= 1 << store.sign.today;
  store.sign.tiers[1].state = 2;
  store.active.checked = true;
  store.active.chests[1].state = 2;
  store.online.logins[0].state = 2;
  store.boxLeftNow = 125;
  const session = createGiftSession({ gifter: fixture.gifter });
  await session.start();
  assert.equal(session.snapshot().outcome, 'skipped');
  assert.equal(session.snapshot().message, 'Không có quà nào để nhận lúc này. Hộp quà online còn 2 phút 5 giây.');
});

test('Nhận quà stops on a dialog and claims nothing after it', async t => {
  const fixture = gameFixture(t);
  fixture.showPrompt();
  const session = createGiftSession({ gifter: fixture.gifter });
  await session.start();
  assert.equal(session.snapshot().outcome, 'stopped');
  assert.equal(session.snapshot().message, 'Game đang mở một hộp thoại khác. Hãy đóng nó trước.');
  assert.equal(fixture.signWin.shown, false, 'nothing was opened');
  assert.equal(fixture.signBtn.clicks, 0);
});
