import test from 'node:test';
import assert from 'node:assert/strict';
import { missionPage } from '../../extension/game/mission-page.mjs';

const origin = 'https://h5.mongchiton.vn';
const tipText = 'Muốn nhiệm vụ dễ mà phần thưởng tốt?\nChỉ cần trong túi có Thưởng Phạt Lệnh\nthì có thể giảm độ khó và tăng phần thưởng.';

// An element with fixed answers to querySelectorAll; a comma list is the union of its parts.
function node(textContent = '', { click = () => {}, shown = true } = {}) {
  const queries = new Map();
  const self = {
    textContent, click, disabled: false, shown, queries,
    getClientRects: () => (self.shown ? [1] : []),
    querySelectorAll: selector => selector.split(',').flatMap(part => queries.get(part.trim()) ?? []),
    querySelector: selector => self.querySelectorAll(selector)[0] ?? null,
    set(selector, ...children) { queries.set(selector, children); },
  };
  return self;
}

// The live client's daily at Trưởng Lão, with the server answering each pick the way it did on 2026-12-19:
// task:result, then the store. `levels` are the reward levels each Tăng phần thưởng press reaches. `offers` gives the
// items offered at a level, which arrive `late` ms after the level, as their own message.
function fixture(t, { levels = [2, 5, 8, 9, 10], items = 65, answer = true, offers = null, late = 800 } = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  const listeners = new Map();
  const bus = {
    on: (name, fn) => listeners.set(name, fn), off: name => listeners.delete(name),
    emit: (name, event) => listeners.get(name)?.(event),
  };
  const elder = { id: 1724, name: 'Trưởng Lão', sceneId: 20002, sceneName: 'Tương Dương', x: 92, y: 68 };
  const info = { id: 3002, type: 3, name: 'Nhiệm Vụ Ngày', level: 20, upLevel: 150, acceptNpc: elder, endNpc: elder, objectives: [], rewards: [] };
  const task = { id: 3002, state: 0, counts: [] };
  const loop = { id: 3002, loop: 0, max: 20, bonus: 0, active: false, pickItem: 0, pickMount: 0 };
  const store = { infos: new Map([[3002, info]]), tasks: new Map([[3002, task]]), loops: new Map([[3002, loop]]), party: 1 };
  const doc = Object.assign(node(), { visibilityState: 'visible' });
  const list = node();
  const dialog = { isOpen: false, npcId: 0, next: false, listEl: list, underEl: node() };
  const cyc = { isOpen: false, taskId: 0 };
  const box = node();
  const counts = { items, clicks: [], presses: 0 };
  const showPanel = () => {
    cyc.isOpen = true;
    cyc.taskId = 3002;
    doc.set('.lt-cyc', box);
  };
  const row = (text, act) => node(text, { click() {
    counts.clicks.push(text);
    dialog.isOpen = false;
    if (!answer) return;
    if (act === 1) {
      task.state = 1;
      task.counts = [0];
      info.objectives = [{ kind: 1, id: 1830, need: 20, name: 'Thích Khách Tầm Thù', sceneId: 20015, sceneName: 'Hoa Sơn', x: 100, y: 41 }];
      Object.assign(loop, { bonus: 1, active: true });
      if (offers) info.rewards = offers(1);
    } else {
      task.state = 0;
      loop.loop++;
    }
    bus.emit('task:result', { act, taskId: 3002, ok: true, npcId: 1724 });
    if (act === 1) showPanel();
  } });
  const rows = () => {
    const accept = row('[Hàng ngày]Nhiệm Vụ Ngày(1/20)(nhận)', 1);
    const handin = row('[Hàng ngày]Nhiệm Vụ Ngày(1/20)(giao)', 3);
    const weekly = node('[ hàng tuần]Nhiệm Vụ Tuần(1/200)(giao)');
    list.set('.npc-task', task.state === 2 ? handin : accept, weekly);
  };
  const tip = node();
  tip.set('.lt-tip-text', node(tipText));
  tip.set('.lt-tip-ok', node('Đồng ý', { click() {
    doc.set('.lt-tip');
    loop.bonus = levels.shift();
    counts.items--;
    counts.presses++;
    const level = loop.bonus;
    if (offers) setTimeout(() => { info.rewards = offers(level); }, late);
  } }));
  tip.set('.lt-tip-cancel', node('Hủy', { click: () => doc.set('.lt-tip') }));
  tip.set('.lt-btn2', tip.querySelector('.lt-tip-ok'), tip.querySelector('.lt-tip-cancel'));
  box.set('.lt-c-richer', node('Tăng phần thưởng', { click: () => doc.set('.lt-tip', tip) }));
  box.set('.lt-c-ok', node('Nhận nhiệm vụ', { click() {
    cyc.isOpen = false;
    doc.set('.lt-cyc');
  } }));
  const actor = { kind: 2, cfgId: 1724, name: 'Trưởng Lão', tx: 92, ty: 68 };
  const player = { tx: 90, ty: 70, moving: false, dead: false };
  const scene = { main: player, info: { id: 20002, name: 'Tương Dương' }, chars: new Map([[0xc0000000 + 1724, actor]]) };
  const game = {
    self: { id: 42 }, canAct: true, loading: false, route: null, keyWalking: false, attr: { level: 90 },
    auto: { state: { isStart: false } }, travelActive: () => false,
    tasks: { store, dialog }, loopTask: { cyc },
    items: { store: { countOf: id => (id === 1014 ? counts.items : 0) } },
    interact(target) {
      assert.equal(target, actor);
      rows();
      Object.assign(dialog, { isOpen: true, npcId: 1724 });
    },
  };
  const client = { game, scene, bus, socket: { open: true } };
  client.scene = scene;
  const globals = { window: { vlcm: client }, location: { origin, pathname: '/choi/' }, document: doc, getComputedStyle: () => ({ visibility: 'visible' }) };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  t.after(() => {
    missionPage('stop', origin, 42, 'step', { taskId: 3002 });
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  const run = (command, settings) => missionPage(command, origin, 42, 'step', { taskId: 3002, ...settings });
  // Polls a started step until it ends, as the runner does every half second.
  const finish = result => {
    for (let i = 0; result.active && i < 100; i++) {
      t.mock.timers.tick(500);
      result = run('status');
    }
    return result;
  };
  return { run, finish, task, loop, info, dialog, cyc, counts, player, tip, box, doc, showPanel, tick: ms => t.mock.timers.tick(ms) };
}

const accept = { op: 'accept', name: 'Nhiệm Vụ Ngày', npcId: 1724 };
const reward = (raise = true, prize = null) => ({ op: 'reward', raise, top: 10, itemId: 1014, prize });
const dragon = { id: 1215, name: 'Chân Long Đồng Nhân' };
// The 10th daily's items as seen live: at level 4 without the prize, at 7 with it.
const meridian = { id: 1010, count: 1, party: 0, name: 'Kinh Mạch Đồng Nhân', icon: 2235 };
const withPrize = [{ id: 1215, count: 1, party: 0, name: 'Chân Long Đồng Nhân', icon: 3929 }, meridian];

test('read reports the mission from the client’s store without acting', t => {
  const f = fixture(t);
  const { facts } = f.run('read', { itemId: 1014 });
  assert.equal(facts.items, 65);
  assert.equal(facts.panel, 0);
  assert.deepEqual([facts.mission.state, facts.mission.round, facts.mission.max, facts.mission.acceptNpc.id], [0, 0, 20, 1724]);
  assert.deepEqual(f.counts.clicks, []);
  assert.equal(f.dialog.isOpen, false);
});

test('accept talks to the NPC, picks its (nhận) row once, and confirms from task:result and the store', t => {
  const f = fixture(t);
  const result = f.finish(f.run('start', accept));
  assert.equal(result.done, true);
  assert.match(result.message, /Đã nhận Nhiệm Vụ Ngày/);
  assert.deepEqual(f.counts.clicks, ['[Hàng ngày]Nhiệm Vụ Ngày(1/20)(nhận)']);
  assert.equal(f.task.state, 1);
});

test('a pick the server doesn’t confirm ends uncertain and is never clicked again', t => {
  const f = fixture(t, { answer: false });
  const result = f.finish(f.run('start', accept));
  assert.equal(result.uncertain, true);
  assert.match(result.message, /chưa xác nhận được/);
  assert.equal(f.counts.clicks.length, 1);
});

test('an NPC row in another state is not picked', t => {
  const f = fixture(t);
  f.task.state = 2;
  const result = f.finish(f.run('start', accept));
  assert.match(result.message, /không cho nhận/);
  assert.deepEqual(f.counts.clicks, []);
});

test('hand-in picks (giao) and confirms the round went up', t => {
  const f = fixture(t);
  f.task.state = 2;
  const result = f.finish(f.run('start', { ...accept, op: 'handin' }));
  assert.equal(result.done, true);
  assert.match(result.message, /Đã trả Nhiệm Vụ Ngày lần 1\/20/);
});

test('talking needs the character near the NPC and standing still', t => {
  const f = fixture(t);
  f.player.tx = 40;
  assert.match(f.run('start', accept).message, /đứng gần Trưởng Lão/);
  f.player.tx = 90;
  f.player.moving = true;
  const moving = f.run('start', accept);
  assert.equal(moving.retry, true);
  assert.deepEqual(f.counts.clicks, []);
});

test('reward raises the daily to 10 one press at a time, each spending exactly one, then closes the panel', t => {
  const f = fixture(t);
  f.finish(f.run('start', accept));
  assert.equal(f.cyc.isOpen, true);
  const result = f.finish(f.run('start', reward()));
  assert.equal(result.done, true);
  assert.deepEqual([result.raised, result.bonus, f.counts.items, f.cyc.isOpen], [5, 10, 60, false]);
  assert.match(result.message, /mức thưởng lên 10 bằng 5 Thưởng Phạt Lệnh/);
});

for (const [raise, items, when] of [[false, 65, 'without raise'], [true, 0, 'without Thưởng Phạt Lệnh']]) {
  test(`${when}, the panel just closes at its level`, t => {
    const f = fixture(t, { items });
    f.finish(f.run('start', accept));
    const result = f.finish(f.run('start', reward(raise)));
    assert.deepEqual([result.done, result.raised, result.bonus, f.counts.items, f.cyc.isOpen], [true, 0, 1, items, false]);
  });
}

test('an unexpected prompt is cancelled, and a press that costs more than one stops', t => {
  const f = fixture(t);
  f.finish(f.run('start', accept));
  f.tip.set('.lt-tip-text', node('Muốn trực tiếp hoàn thành nhiệm vụ không?'));
  const odd = f.finish(f.run('start', reward()));
  assert.match(odd.message, /khác thường nên đã bấm Hủy/);
  assert.equal(f.counts.items, 65);

  f.tip.set('.lt-tip-text', node(tipText));
  const ok = f.tip.querySelector('.lt-tip-ok');
  const costly = node('Đồng ý', { click() {
    ok.click();
    f.counts.items--;
  } });
  f.tip.set('.lt-tip-ok', costly);
  f.tip.set('.lt-btn2', costly, f.tip.querySelector('.lt-tip-cancel'));
  const result = f.finish(f.run('start', reward()));
  assert.equal(result.uncertain, true);
  assert.match(result.message, /tốn hơn 1/);
});

test('raising for a prize stops once the items offered include it, waiting for each press’s items to arrive', t => {
  const f = fixture(t, { levels: [5, 7, 9, 10], offers: level => (level >= 7 ? withPrize : [meridian]) });
  f.finish(f.run('start', accept));
  assert.deepEqual(f.run('read', { itemId: 1014 }).facts.mission.offered, [{ id: 1010, name: 'Kinh Mạch Đồng Nhân', count: 1 }]);
  const result = f.finish(f.run('start', reward(true, dragon)));
  assert.deepEqual([result.done, result.raised, result.bonus, result.prize, f.counts.presses, f.counts.items, f.cyc.isOpen], [true, 2, 7, true, 2, 63, false]);
  assert.match(result.message, /lên 7 bằng 2 Thưởng Phạt Lệnh\. Phần thưởng có Chân Long Đồng Nhân\./);
});

test('a prize already offered needs no press', t => {
  const offered = fixture(t, { offers: () => withPrize });
  offered.finish(offered.run('start', accept));
  const kept = offered.finish(offered.run('start', reward(true, dragon)));
  assert.deepEqual([kept.done, kept.raised, kept.bonus, kept.prize, offered.counts.items], [true, 0, 1, true, 65]);
});

test('a prize for another sect doesn’t count, so the level goes up to 10', t => {
  const f = fixture(t, { offers: () => [{ ...withPrize[0], party: 2 }] });
  f.finish(f.run('start', accept));
  const result = f.finish(f.run('start', reward(true, dragon)));
  assert.deepEqual([result.done, result.raised, result.bonus, result.prize, f.counts.items], [true, 5, 10, false, 60]);
  assert.match(result.message, /chưa có Chân Long Đồng Nhân/);
});

test('a press that doesn’t raise the level ends uncertain without pressing again', t => {
  const f = fixture(t, { levels: [1] });
  f.finish(f.run('start', accept));
  const result = f.finish(f.run('start', reward()));
  assert.equal(result.uncertain, true);
  assert.match(result.message, /Chưa xác nhận được lần tăng/);
  assert.equal(f.counts.items, 64);
});
