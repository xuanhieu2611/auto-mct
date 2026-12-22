import test from 'node:test';
import assert from 'node:assert/strict';
import { missionPage } from '../../extension/game/mission-page.mjs';

const origin = 'https://h5.mongchiton.vn';
const tipText = 'Muốn nhiệm vụ dễ mà phần thưởng tốt?\nChỉ cần trong túi có Thưởng Phạt Lệnh\nthì có thể giảm độ khó và tăng phần thưởng.';

// An element with fixed answers to querySelectorAll; a comma list is the union of its parts.
function node(textContent = '', { click = () => {}, shown = true, classes = [], dataset = {} } = {}) {
  const queries = new Map();
  const names = new Set(classes);
  const self = {
    textContent, click, disabled: false, shown, queries, dataset,
    classList: { contains: name => names.has(name), add: name => names.add(name), remove: name => names.delete(name) },
    getClientRects: () => (self.shown ? [1] : []),
    querySelectorAll: selector => selector.split(',').flatMap(part => queries.get(part.trim()) ?? []),
    querySelector: selector => self.querySelectorAll(selector)[0] ?? null,
    set(selector, ...children) { queries.set(selector, children); },
  };
  return self;
}

// The live client's daily at Trưởng Lão, with the server answering each pick the way it did on 2026-12-19:
// task:result, then the store. `levels` are the reward levels each Tăng phần thưởng press reaches. `offers` gives the
// items offered at a level, which arrive `late` ms after the level, as their own message. `pickItem` makes the
// hand-in open the Nộp picker for that item, as the 11th round's Yết Chi Khấu did; `ring` is what the bag holds of it.
// `pickMount` makes it open the mount picker for that template instead, as the live client builds it: `herd` is the
// stable, `ride` and `fight` the mounts ridden and fighting, and `nop` whether the server answers Nộp. With `allRows`
// the picker lists every mount, not only the template's, and `bare` drops the rows' data-mount. `wild` are wild mounts
// on the map, and `catches` says whether each catch succeeds, in order. `canAbandon` is the task's flag, `drop` how
// the server answers an abandon (`count` the round, `keep` it uncounted, `refuse`, or `none`), and `askLines` the
// abandon prompt's lines. `lag` is how long after the bag the server's task update counts a purchase, or null for never.
function fixture(t, {
  levels = [2, 5, 8, 9, 10], items = 65, answer = true, offers = null, late = 800, pickItem = 0, ring = null, price = 500,
  pickMount = 0, herd = [], maxSlot = 5, ride = 0, fight = 0, nop = true, allRows = false, bare = false, rideTitle = 'Trả nhiệm vụ thú',
  wild = [], catches = [], canAbandon = true, drop = 'count', lag = 0,
  askLines = ['Xác định bỏ nhiệm vụ?', 'Nhiệm Vụ Ngày', 'Sau khi hủy bỏ nhiệm vụ tuần hoàn sẽ không nhận được phần thưởng cuối cùng!!!'],
} = {}) {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 });
  const listeners = new Map();
  const bus = {
    on: (name, fn) => listeners.set(name, fn), off: name => listeners.delete(name),
    emit: (name, event) => listeners.get(name)?.(event),
  };
  const elder = { id: 1724, name: 'Trưởng Lão', sceneId: 20002, sceneName: 'Tương Dương', x: 92, y: 68 };
  const info = { id: 3002, type: 3, name: 'Nhiệm Vụ Ngày', level: 20, upLevel: 150, acceptNpc: elder, endNpc: elder, objectives: [], rewards: [], canAbandon };
  const task = { id: 3002, state: 0, counts: [] };
  const loop = { id: 3002, loop: 0, max: 20, bonus: 0, active: false, pickItem, pickMount };
  const store = { infos: new Map([[3002, info]]), tasks: new Map([[3002, task]]), loops: new Map([[3002, loop]]), party: 1 };
  const doc = Object.assign(node(), { visibilityState: 'visible' });
  const list = node();
  const dialog = { isOpen: false, npcId: 0, next: false, listEl: list, underEl: node(), close() { dialog.isOpen = false; } };
  const cyc = { isOpen: false, taskId: 0, close() { cyc.isOpen = false; } };
  const box = node();
  const counts = { items, clicks: [], presses: 0, bought: [], asked: [], tried: [] };
  // The bag: slot 207 holds `ring`, an item instance as the client keeps it.
  const slots = new Map(ring ? [[207, { slot: 207, id: 110201, count: 1, quality: 1, stars: [], opts: [], gems: [], innate: 0, ascend: 0, ...ring }]] : []);
  const bag = {
    copper: 203_028_197, shop: null, slots,
    countOf: id => (id === 1014 ? counts.items : [...slots.values()].filter(item => item.id === id).reduce((sum, item) => sum + item.count, 0)),
    def: id => (id === 110201 ? { name: 'Yết Chi Khấu', stack: 1 } : null),
    freeSlots: () => 13,
    closeShop() { bag.shop = null; },
    buy(id, n) {
      counts.bought.push([bag.shop?.npcId, id, n]);
      setTimeout(() => {
        slots.set(208, { slot: 208, id, count: n, quality: 1, stars: [], opts: [], gems: [], innate: 0, ascend: 0 });
        bag.copper -= n * price + Math.floor(n * price * 0.1);
        if (lag === null) return;
        setTimeout(() => {
          task.counts = [n];
          task.state = 2;
        }, lag);
      }, 300);
    },
  };
  const showPanel = () => {
    cyc.isOpen = true;
    cyc.taskId = 3002;
    doc.set('.lt-cyc', box);
  };
  // The Nộp picker as the client builds it: one face per bag slot holding the item, the first selected.
  const picker = () => {
    const box = node('', { classes: ['lt-submit', 'lt-submit-item'] });
    const faces = [...slots.values()].filter(item => item.id === pickItem).map((item, i) => {
      const face = node('', { classes: i === 0 ? ['lt-submit-face', 'is-select'] : ['lt-submit-face'], dataset: { slot: String(item.slot) } });
      face.click = () => {
        for (const other of faces) other.classList.remove('is-select');
        face.classList.add('is-select');
      };
      return face;
    });
    box.set('.lt-submit-title', node('Trả nhiệm vụ'));
    box.set('.lt-submit-face', ...faces);
    box.set('.lt-submit-ok', node('Nộp', { click() {
      doc.set('.lt-submit');
      const chosen = faces.find(face => face.classList.contains('is-select'));
      counts.clicks.push(`Nộp ${chosen.dataset.slot}`);
      slots.delete(Number(chosen.dataset.slot));
      task.state = 0;
      loop.loop++;
      bus.emit('task:result', { act: 3, taskId: 3002, ok: true, npcId: 1724 });
    } }));
    box.set('.lt-submit-cancel', node('Hủy', { click: () => doc.set('.lt-submit') }));
    doc.set('.lt-submit', box);
  };
  // The mount picker as the client builds it: one row per stable mount of the template, the first selected.
  const ridePicker = () => {
    const box = node('', { classes: ['lt-submit', 'lt-submit-ride'] });
    const listed = herd.filter(held => allRows || held.horseId === pickMount);
    const rows = listed.map((held, i) => {
      const row = node('', { classes: i === 0 ? ['lt-ride-row', 'is-select'] : ['lt-ride-row'], dataset: bare ? {} : { mount: String(held.id) } });
      row.set('.lt-ride-name', node(held.name));
      row.set('.lt-ride-level', node(`${held.grade}cấp`));
      row.click = () => {
        for (const other of rows) other.classList.remove('is-select');
        row.classList.add('is-select');
      };
      return row;
    });
    const close = () => doc.set('.lt-submit');
    const ok = node('Nộp', { click() {
      close();
      const chosen = listed[rows.findIndex(row => row.classList.contains('is-select'))];
      counts.clicks.push(`Nộp ${chosen.id}`);
      if (!nop) return;
      herd.splice(herd.indexOf(chosen), 1);
      task.state = 0;
      loop.loop++;
      bus.emit('task:result', { act: 3, taskId: 3002, ok: true, npcId: 1724 });
    } });
    const info = node('Xem tin', { click: () => counts.clicks.push('Xem tin') });
    const cancel = node('Hủy', { click() {
      counts.clicks.push('Hủy');
      close();
    } });
    box.set('.lt-submit-title', node(rideTitle));
    box.set('.lt-ride-row', ...rows);
    box.set('.lt-submit-ok', ok);
    box.set('.lt-submit-info', info);
    box.set('.lt-submit-cancel', cancel);
    box.set('.lt-btn2', ok, info, cancel);
    doc.set('.lt-submit', box);
    return box;
  };
  const row = (text, act) => node(text, { click() {
    counts.clicks.push(text);
    dialog.isOpen = false;
    if (!answer) return;
    if (act === 3 && pickItem) return picker();
    if (act === 3 && pickMount) return ridePicker();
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
  // The task window as the live client builds it: showTask opens it on Đã nhận with the task selected, its Hủy asks with
  // a tp-alert, and Xác nhận sends TaskAbandon, which the server answers as `drop` says.
  const board = {
    isOpen: false, tab: 'accepted', box: node(), cancelBtn: null,
    showTask(id) {
      board.isOpen = true;
      board.box.set('.tp-task.is-select', node('', { classes: ['tp-node', 'tp-task', 'is-select'], dataset: { task: String(id) } }));
    },
    close() {
      counts.clicks.push('đóng bảng');
      board.isOpen = false;
      doc.set('.tp-alert');
      doc.set('.vl-alert');
    },
  };
  const ask = () => {
    const alert = node('', { classes: ['vl-alert', 'tp-alert'] });
    const shut = label => {
      counts.clicks.push(label);
      doc.set('.tp-alert');
      doc.set('.vl-alert');
    };
    const ok = node('Xác nhận', { click() {
      shut('Xác nhận');
      if (drop === 'none') return;
      if (drop === 'refuse') return bus.emit('task:result', { act: 4, taskId: 3002, ok: false, npcId: 0 });
      task.state = 0;
      task.counts = [];
      if (drop === 'count') loop.loop++;
      bus.emit('task:result', { act: 4, taskId: 3002, ok: true, npcId: 0 });
    } });
    const cancel = node('Hủy bỏ', { click: () => shut('Hủy bỏ') });
    alert.set('.tp-alert-line', ...askLines.map(line => node(line)));
    alert.set('.tp-alert-ok', ok);
    alert.set('.tp-alert-cancel', cancel);
    alert.set('.tp-alert-btn', ok, cancel);
    doc.set('.tp-alert', alert);
    doc.set('.vl-alert', alert);
  };
  board.cancelBtn = node('Hủy', { click() {
    counts.clicks.push('Hủy');
    ask();
  } });
  const actor = { kind: 2, cfgId: 1724, name: 'Trưởng Lão', tx: 92, ty: 68 };
  // At the Yết Chi Khấu tile (146, 107): the jeweler Lưu Tư Vũ, and Liễu Xuân Đào, who sells nothing.
  const jeweler = { kind: 2, cfgId: 1640, name: 'Lưu Tư Vũ', tx: 148, ty: 105 };
  const passerby = { kind: 2, cfgId: 1110, name: 'Liễu Xuân Đào', tx: 142, ty: 108 };
  const player = { tx: 90, ty: 70, moving: false, dead: false };
  const scene = {
    main: player, info: { id: 20002, name: 'Tương Dương' },
    chars: new Map([[0xc0000000 + 1724, actor], [0xc0000000 + 1640, jeweler], [0xc0000000 + 1110, passerby], ...wild.map(mount => [mount.id, mount])]),
  };
  // A catch casts "Đang bắt..." for a second, then the mount joins the stable and the objective counts it, or the cast
  // just ends. The client's own interact walks within 3 tiles first; here the character is always close enough.
  let nextMount = 900;
  const capture = target => {
    counts.tried.push(target.id);
    doc.set('.mount-cast', node('Đang bắt...'));
    setTimeout(() => {
      doc.set('.mount-cast');
      if (catches.shift() === false) return;
      target.dead = true;
      scene.chars.delete(target.id);
      herd.push({ id: nextMount++, horseId: 7, name: target.name, grade: 1, quality: 1, canRelease: true });
      task.counts = [task.counts[0] + 1];
      if (task.counts[0] >= info.objectives[0].need) task.state = 2;
    }, 1000);
  };
  const leave = () => node('☞ Rời khỏi');
  const trade = () => node('☞ Giao dịch', { click() {
    counts.clicks.push(`Giao dịch ${dialog.npcId}`);
    dialog.isOpen = false;
    bag.shop = { npcId: 1640, shopType: 3, items: [{ id: 107201, price: 500 }, { id: 110201, price }] };
  } });
  const game = {
    self: { id: 42 }, canAct: true, loading: false, route: null, keyWalking: false, attr: { level: 90 },
    auto: { state: { isStart: false } }, travelActive: () => false,
    tasks: { store, dialog, panel: board }, loopTask: { cyc },
    items: { store: bag },
    siege: { taxRate: () => 0.1 },
    mounts: { list: () => herd, maxSlot: () => maxSlot, rideId: () => ride, wild: cfgId => cfgId === 5001 },
    mountFight: { id: () => fight },
    interact(target) {
      if (target.kind === 3) return capture(target);
      counts.asked.push(target.cfgId);
      if (target === actor) rows();
      else list.set('.npc-func', ...(target === jeweler ? [trade(), leave()] : [leave()]));
      Object.assign(dialog, { isOpen: true, npcId: target.cfgId });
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
  return {
    run, finish, task, loop, info, dialog, cyc, counts, board, player, tip, box, doc, bag, slots, jeweler, passerby, showPanel, scene, herd, ridePicker,
    tick: ms => t.mock.timers.tick(ms),
  };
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

const ring = { op: 'buy', index: 0, itemId: 110201, name: 'Yết Chi Khấu', count: 1, x: 146, y: 107, limit: 20_000 };
const atRing = f => {
  Object.assign(f.player, { tx: 146, ty: 107 });
  Object.assign(f.task, { state: 1, counts: [0] });
};

test('a Thu thập item is bought from the NPC at its tile, at the listed price plus the city’s tax', t => {
  const f = fixture(t);
  atRing(f);
  const result = f.finish(f.run('start', ring));
  assert.deepEqual([result.done, result.spent], [true, 550]);
  assert.match(result.message, /Đã mua 1 Yết Chi Khấu của Lưu Tư Vũ, 550 đồng/);
  assert.deepEqual(f.counts.asked, [1640]);
  assert.deepEqual(f.counts.bought, [[1640, 110201, 1]]);
  assert.equal(f.bag.shop, null);
});

test('a purchase waits for the server to count it toward the objective before it is done', t => {
  const f = fixture(t, { lag: 1500 });
  atRing(f);
  let result = f.run('start', ring);
  for (let i = 0; i < 4; i++) {
    f.tick(500);
    result = f.run('status');
  }
  assert.equal(result.active, true);
  assert.match(result.message, /Đang chờ nhiệm vụ tính/);
  result = f.finish(result);
  assert.deepEqual([result.done, result.spent], [true, 550]);
  assert.deepEqual([f.task.state, f.task.counts], [2, [1]]);
});

test('a purchase the objective never counts stops the run instead of buying again', t => {
  const f = fixture(t, { lag: null });
  atRing(f);
  const result = f.finish(f.run('start', ring));
  assert.equal(result.done, undefined);
  assert.equal(result.uncertain, true);
  assert.match(result.message, /Đã mua 1 Yết Chi Khấu, 550 đồng, nhưng nhiệm vụ chưa tính/);
  assert.deepEqual(f.counts.bought, [[1640, 110201, 1]]);
});

test('an NPC at the tile without a shop is passed over for one that sells the item', t => {
  const f = fixture(t);
  atRing(f);
  Object.assign(f.passerby, { tx: 145, ty: 107 });
  const result = f.finish(f.run('start', ring));
  assert.equal(result.done, true);
  assert.deepEqual(f.counts.asked, [1110, 1640]);
});

test('a purchase over the limit, or one costing other than its price, isn’t made or is stopped', t => {
  const f = fixture(t);
  atRing(f);
  const dear = f.finish(f.run('start', { ...ring, limit: 500 }));
  assert.match(dear.message, /550 đồng, hơn mức 500 đồng/);
  assert.deepEqual(f.counts.bought, []);
  assert.equal(f.bag.shop, null);

  const buy = f.bag.buy;
  f.bag.buy = (id, n) => {
    buy(id, n);
    f.bag.copper -= 1000;
  };
  const odd = f.finish(f.run('start', ring));
  assert.equal(odd.uncertain, true);
  assert.match(odd.message, /tốn 1550 đồng thay vì 550/);
});

test('a hand-in that takes the item presses Nộp on a plain one and confirms the round went up', t => {
  const f = fixture(t, { pickItem: 110201, ring: {} });
  f.task.state = 2;
  const result = f.finish(f.run('start', { ...accept, op: 'handin', submit: 110201 }));
  assert.equal(result.done, true);
  assert.match(result.message, /Đã trả Nhiệm Vụ Ngày lần 1\/20/);
  assert.deepEqual(f.counts.clicks.slice(1), ['Nộp 207']);
});

test('an upgraded copy is never handed in: a plain one is chosen, or the picker is cancelled', t => {
  const f = fixture(t, { pickItem: 110201, ring: { stars: [3] } });
  f.task.state = 2;
  const none = f.finish(f.run('start', { ...accept, op: 'handin', submit: 110201 }));
  assert.match(none.message, /Không có Yết Chi Khấu thường để nộp/);
  assert.deepEqual(f.counts.clicks.slice(1), []);
  assert.equal(f.loop.loop, 0);

  f.slots.set(209, { slot: 209, id: 110201, count: 1, quality: 1, stars: [], opts: [], gems: [], innate: 0, ascend: 0 });
  const plain = f.finish(f.run('start', { ...accept, op: 'handin', submit: 110201 }));
  assert.equal(plain.done, true);
  assert.deepEqual(f.counts.clicks.filter(click => click.startsWith('Nộp')), ['Nộp 209']);
});

test('close, after a round ran out of time, cancels the prompt and closes the panel, shop, and dialog without confirming', t => {
  const f = fixture(t);
  f.finish(f.run('start', accept));
  f.box.querySelector('.lt-c-richer').click();
  f.bag.shop = { npcId: 1640, shopType: 3, items: [] };
  f.dialog.isOpen = true;
  const result = f.run('close');
  assert.deepEqual(result.closed, ['hộp tăng phần thưởng', 'bảng nhiệm vụ', 'cửa hàng', 'hộp thoại NPC']);
  assert.deepEqual([f.cyc.isOpen, f.bag.shop, f.dialog.isOpen, f.doc.querySelectorAll('.lt-tip').length], [false, null, false, 0]);
  assert.deepEqual([f.counts.presses, f.counts.items, f.loop.bonus], [0, 65, 1]);
  assert.deepEqual(f.run('close').closed, []);
});

test('close cancels a Nộp picker left open without handing in, and leaves a running step alone', t => {
  const f = fixture(t);
  const picker = node('', { classes: ['lt-submit', 'lt-submit-item'] });
  picker.set('.lt-submit-title', node('Trả nhiệm vụ'));
  picker.set('.lt-submit-ok', node('Nộp', { click: () => f.counts.clicks.push('Nộp') }));
  picker.set('.lt-submit-cancel', node('Hủy', { click() {
    f.counts.clicks.push('Hủy');
    f.doc.set('.lt-submit');
  } }));
  f.doc.set('.lt-submit', picker);
  assert.deepEqual(f.run('close').closed, ['hộp nộp']);
  assert.deepEqual(f.counts.clicks, ['Hủy']);

  f.run('start', accept);
  assert.match(f.run('close').message, /đang chạy/);
});

// Bắt: wild mounts on the map, cfgId 5001 being wild by the client's list. A tamed mount and a monster with the same
// name, and a wild mount of another name, are never tried.
const mare = (id, tx, ty, extra = {}) => ({ id, kind: 3, cfgId: 5001, name: 'Ngựa Hoang', tx, ty, dead: false, ...extra });
const horse = { kind: 8, id: 0, need: 2, name: 'Ngựa Hoang', sceneId: 20002, sceneName: 'Tương Dương', x: 92, y: 70 };
const capture = { op: 'catch', index: 0, name: 'Ngựa Hoang', need: 2, sceneId: 20002, gap: 3200, stall: 180_000 };
const catching = f => {
  f.info.objectives = [horse];
  Object.assign(f.task, { state: 1, counts: [0] });
};

test('Bắt catches the nearest wild mount of the objective’s name, one try at a time, until the count is met', t => {
  const f = fixture(t, { wild: [
    mare(1, 99, 70), mare(2, 92, 72), mare(3, 91, 70, { cfgId: 6001 }), mare(4, 90, 71, { name: 'Lạc Đà' }), mare(5, 90, 69, { dead: true }),
  ] });
  catching(f);
  const result = f.finish(f.run('start', capture));
  assert.equal(result.done, true);
  assert.match(result.message, /Đã bắt đủ Ngựa Hoang \(2\/2\)/);
  assert.deepEqual(f.counts.tried, [2, 1]);
  assert.deepEqual(result.caught, [900, 901]);
  assert.equal(f.task.state, 2);
  assert.deepEqual(f.counts.clicks, []);
});

test('a failed catch tries the same mount again, no sooner than 3.2 s later, never during the cast', t => {
  const f = fixture(t, { wild: [mare(1, 95, 70), mare(2, 99, 70)], catches: [false, false, true, true] });
  catching(f);
  const times = [];
  assert.equal(f.run('start', capture).active, true);
  times.push(Date.now());
  // Mount 2 comes closer after the first try, but mount 1 stays the chosen one.
  Object.assign(f.scene.chars.get(2), { tx: 91, ty: 70 });
  for (let i = 0; i < 40 && f.counts.tried.length < 3; i++) {
    const before = f.counts.tried.length;
    f.tick(500);
    f.run('status');
    if (f.counts.tried.length > before) times.push(Date.now());
  }
  assert.deepEqual(f.counts.tried, [1, 1, 1]);
  assert.ok(times.every((at, i) => i === 0 || at - times[i - 1] >= 3200), String(times));
});

test('a full stable stops Bắt before any try', t => {
  const f = fixture(t, { wild: [mare(1, 92, 72)], herd: [{ id: 1, horseId: 3 }, { id: 2, horseId: 4 }], maxSlot: 2 });
  catching(f);
  const result = f.finish(f.run('start', capture));
  assert.match(result.message, /Chuồng ngựa đã đầy \(2\/2\)/);
  assert.deepEqual(f.counts.tried, []);
  assert.equal(result.done, undefined);
});

test('Bắt stops after the stall time without a catch counted', t => {
  const f = fixture(t, { wild: [mare(1, 92, 72)], catches: Array(100).fill(false) });
  catching(f);
  const result = f.finish(f.run('start', { ...capture, stall: 20_000 }));
  assert.match(result.message, /Không bắt thêm được Ngựa Hoang/);
  assert.ok(f.counts.tried.length >= 5 && f.counts.tried.length <= 7, String(f.counts.tried.length));
});

test('Bắt stops on a death', t => {
  const f = fixture(t, { wild: [mare(1, 92, 72)] });
  catching(f);
  assert.equal(f.run('start', capture).active, true);
  f.player.dead = true;
  f.tick(500);
  const result = f.run('status');
  assert.match(result.message, /đã chết/);
  assert.deepEqual(result.caught, []);
});

// The hand-in of a Bắt round: the loop's pickMount is the template (horseId) 7.
const mountHandin = { ...accept, op: 'handin', mount: 7 };
const roan = (id, extra = {}) => ({ id, horseId: 7, name: 'Ngựa Hoang', grade: 1, quality: 1, canRelease: true, ...extra });
const handing = (t, options, settings = {}) => {
  const f = fixture(t, { pickMount: 7, ...options });
  f.task.state = 2;
  return { f, result: f.finish(f.run('start', { ...mountHandin, ...settings })) };
};

test('a mount hand-in selects the template’s mount by its instance ID, waits for is-select, and presses Nộp once', t => {
  // Mount 7 is an instance whose own template is 3: the row with data-mount 7 is not the one asked for.
  const { f, result } = handing(t, { allRows: true, herd: [{ id: 7, horseId: 3, name: 'Ngựa Ô', grade: 9, canRelease: true }, roan(31)] });
  assert.equal(result.done, true);
  assert.match(result.message, /Đã trả Nhiệm Vụ Ngày lần 1\/20\. Đã nộp Ngựa Hoang\./);
  assert.deepEqual(f.counts.clicks.slice(1), ['Nộp 31']);
  assert.deepEqual(f.herd.map(held => held.id), [7]);
});

test('a mount caught this round is preferred over an older one of the same template', t => {
  const { f, result } = handing(t, { herd: [roan(31, { grade: 20 }), roan(32)] }, { caught: [32] });
  assert.equal(result.done, true);
  assert.deepEqual(f.counts.clicks.slice(1), ['Nộp 32']);
});

test('the ridden mount, the fighting one, and one that can’t be released are never handed in', t => {
  const { f, result } = handing(t, { ride: 31, fight: 33, herd: [roan(31), roan(32), roan(33), roan(34, { canRelease: false })] });
  assert.equal(result.done, true);
  assert.deepEqual(f.counts.clicks.slice(1), ['Nộp 32']);
});

test('more than one mount to choose from cancels the picker without Nộp', t => {
  const { f, result } = handing(t, { herd: [roan(31), roan(32)] });
  assert.match(result.message, /Có 2 thú cưỡi có thể nộp/);
  assert.deepEqual(f.counts.clicks.slice(1), ['Hủy']);
  assert.equal(f.loop.loop, 0);
});

test('no mount to hand in cancels the picker without Nộp', t => {
  const { f, result } = handing(t, { ride: 31, herd: [roan(31)] });
  assert.match(result.message, /Không có thú cưỡi hợp lệ/);
  assert.deepEqual(f.counts.clicks.slice(1), ['Hủy']);
});

test('rows without data-mount are matched by exact name and level', t => {
  const { f, result } = handing(t, { bare: true, allRows: true, herd: [{ id: 7, horseId: 3, name: 'Ngựa Ô', grade: 9 }, roan(31, { grade: 4 })] });
  assert.equal(result.done, true);
  assert.deepEqual(f.counts.clicks.slice(1), ['Nộp 31']);
});

test('a row without data-mount that names two mounts stops without Nộp', t => {
  const { f, result } = handing(t, { bare: true, herd: [roan(31), roan(32)] }, { caught: [32] });
  assert.match(result.message, /không phân biệt được/);
  assert.deepEqual(f.counts.clicks.slice(1), ['Hủy']);
});

test('an unconfirmed Nộp ends uncertain without pressing again', t => {
  const { f, result } = handing(t, { nop: false, herd: [roan(31)] });
  assert.equal(result.uncertain, true);
  assert.match(result.message, /chưa xác nhận được/);
  assert.deepEqual(f.counts.clicks.slice(1), ['Nộp 31']);
  assert.equal(f.doc.querySelectorAll('.lt-submit').length, 0);
});

test('a mount picker back after Nộp is closed, never pressed again', t => {
  const f = fixture(t, { pickMount: 7, nop: false, herd: [roan(31)] });
  f.task.state = 2;
  assert.equal(f.run('start', mountHandin).active, true);
  for (let i = 0; i < 4; i++) {
    f.tick(500);
    f.run('status');
  }
  assert.deepEqual(f.counts.clicks.slice(1), ['Nộp 31']);
  f.ridePicker();
  f.tick(500);
  const result = f.run('status');
  assert.equal(result.uncertain, true);
  assert.deepEqual(f.counts.clicks.slice(1), ['Nộp 31', 'Hủy']);
});

test('a mount picker that isn’t exactly the game’s is cancelled', t => {
  const { f, result } = handing(t, { rideTitle: 'Trả nhiệm vụ', herd: [roan(31)] });
  assert.match(result.message, /khác thường nên đã bấm Hủy/);
  assert.deepEqual(f.counts.clicks.slice(1), ['Hủy']);
});

const abandon = { op: 'abandon', name: 'Nhiệm Vụ Ngày' };
// The 4th daily accepted and in progress.
const accepted = f => {
  Object.assign(f.task, { state: 1, counts: [0] });
  Object.assign(f.loop, { loop: 3, bonus: 1, active: true });
};

test('abandon opens the task in the task window, presses Hủy, confirms the exact prompt once, and checks the round counted', t => {
  const f = fixture(t);
  accepted(f);
  const result = f.finish(f.run('start', abandon));
  assert.equal(result.done, true);
  assert.equal(result.message, 'Đã hủy Nhiệm Vụ Ngày lần 4/20.');
  assert.deepEqual(f.counts.clicks, ['Hủy', 'Xác nhận', 'đóng bảng']);
  assert.deepEqual([f.task.state, f.loop.loop, f.board.isOpen], [0, 4, false]);
});

test('a task window the player had open stays open after an abandon', t => {
  const f = fixture(t);
  accepted(f);
  f.board.isOpen = true;
  assert.equal(f.finish(f.run('start', abandon)).done, true);
  assert.deepEqual(f.counts.clicks, ['Hủy', 'Xác nhận']);
  assert.equal(f.board.isOpen, true);
});

for (const [drop, pattern] of [['keep', /không tính lần này/], ['none', /chưa xác nhận được/]]) {
  test(`an abandon the game ${drop === 'keep' ? 'doesn’t count' : 'doesn’t answer'} ends uncertain and is never pressed again`, t => {
    const f = fixture(t, { drop });
    accepted(f);
    const result = f.finish(f.run('start', abandon));
    assert.equal(result.uncertain, true);
    assert.match(result.message, pattern);
    assert.equal(f.counts.clicks.filter(click => click === 'Xác nhận').length, 1);
  });
}

test('an abandon the server refuses ends the step', t => {
  const f = fixture(t, { drop: 'refuse' });
  accepted(f);
  const result = f.finish(f.run('start', abandon));
  assert.notEqual(result.done, true);
  assert.match(result.message, /Game từ chối hủy/);
});

test('a prompt that isn’t exactly the abandon prompt is cancelled with Hủy bỏ', t => {
  const f = fixture(t, { askLines: ['Xác định bỏ nhiệm vụ?', 'Nhiệm Vụ Tuần'] });
  accepted(f);
  const result = f.finish(f.run('start', abandon));
  assert.match(result.message, /khác thường nên đã bấm Hủy bỏ/);
  assert.deepEqual(f.counts.clicks, ['Hủy', 'Hủy bỏ', 'đóng bảng']);
  assert.deepEqual([f.task.state, f.loop.loop], [1, 3]);
});

test('abandon needs the task in progress, the game’s leave, and no other prompt', t => {
  const f = fixture(t, { canAbandon: false });
  assert.match(f.run('start', abandon).message, /không ở trạng thái đang làm/);
  accepted(f);
  assert.match(f.run('start', abandon).message, /không cho hủy/);
  f.info.canAbandon = true;
  f.showPanel();
  assert.match(f.run('start', abandon).message, /Bảng phần thưởng/);
  assert.deepEqual(f.counts.clicks, []);
});

test('stopping while the abandon prompt waits cancels it and sends nothing', t => {
  const f = fixture(t);
  accepted(f);
  assert.equal(f.run('start', abandon).active, true);
  assert.deepEqual(f.counts.clicks, ['Hủy']);
  f.run('stop');
  assert.deepEqual(f.counts.clicks, ['Hủy', 'Hủy bỏ', 'đóng bảng']);
  assert.deepEqual([f.task.state, f.loop.loop], [1, 3]);
});
