// The desktop tab strip (app/ui/tab-strip.mjs) on a fake DOM: updates keep every tab that stays, so focus and
// an inline rename survive a memory reading.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument } = require('../fake-dom.js');

const load = import('../../app/ui/tab-strip.mjs');
// A tab item holds its running dot, its tab, and its close button, in that order.
const tabIn = item => item.children[1];
const closeIn = item => item.children[2];
const dotIn = item => item.children[0];
const settle = async (rounds = 5) => { for (let i = 0; i < rounds; i++) await new Promise(resolve => setImmediate(resolve)); };

// Main's side: its state, and the calls the strip made. rename() pushes the new state as main does.
function fakeMain(initial) {
  let state = initial;
  let listener = () => {};
  const calls = [];
  const main = {
    calls,
    push(change) {
      state = { ...state, ...change };
      listener(state);
    },
    state: async () => state,
    onState: (callback) => { listener = callback; },
    select: async id => calls.push(['select', id]),
    remove: async id => calls.push(['remove', id]),
    add: async () => calls.push(['add']),
    keepAwake: async on => calls.push(['keepAwake', on]),
    setPanel: async open => calls.push(['setPanel', open]),
    stop: async id => calls.push(['stop', id]),
    openShortcuts: async (right, top) => calls.push(['openShortcuts', right, top]),
    async rename(id, label) {
      calls.push(['rename', id, label]);
      main.push({ accounts: state.accounts.map(account => (account.id === id ? { ...account, label } : account)) });
    },
  };
  return main;
}

async function mount() {
  const { mountTabStrip } = await load;
  const document = createDocument();
  const main = fakeMain({
    accounts: [{ id: 'a', label: 'Account 1' }, { id: 'b', label: 'Account 2' }],
    selected: 'a', memoryMB: null, keepAwake: true, panelOpen: true, running: [],
  });
  await mountTabStrip(document, main);
  const strip = document.getElementById('tabs');
  const tabOf = index => tabIn(strip.children[index]);
  return { document, main, strip, tabOf, byId: id => document.getElementById(id) };
}

test('a memory reading, a selection, or a rename keeps every tab; adding or removing changes only that one', async () => {
  const { document, main, strip, tabOf, byId } = await mount();
  const items = [...strip.children];
  assert.deepEqual(items.map(item => tabIn(item).textContent), ['Account 1', 'Account 2']);
  assert.equal(byId('keep-awake').checked, true);
  tabOf(1).focus();

  main.push({ memoryMB: 2048 });
  assert.equal(byId('memory').textContent, 'Bộ nhớ 2.00 GB');
  assert.deepEqual(strip.children, items);
  assert.equal(document.activeElement, tabIn(items[1]));

  main.push({ selected: 'b', keepAwake: false });
  assert.deepEqual(strip.children, items);
  assert.equal(byId('keep-awake').checked, false);
  assert.deepEqual(items.map(item => [item.dataset.selected, tabIn(item).getAttribute('aria-selected')]), [['false', 'false'], ['true', 'true']]);

  main.push({ accounts: [{ id: 'a', label: 'Main' }, { id: 'b', label: 'Account 2' }] });
  assert.deepEqual(strip.children, items);
  assert.equal(tabOf(0).textContent, 'Main');
  assert.equal(tabOf(0).title, 'Main - nhấp đúp để đổi tên');

  main.push({ accounts: [{ id: 'a', label: 'Main' }, { id: 'b', label: 'Account 2' }, { id: 'c', label: 'Account 3' }] });
  assert.deepEqual(strip.children.slice(0, 2), items);
  assert.equal(tabOf(2).textContent, 'Account 3');
  main.push({ accounts: [{ id: 'b', label: 'Account 2' }, { id: 'c', label: 'Account 3' }], selected: 'b' });
  assert.equal(strip.children[0], items[1]);
  assert.equal(strip.children.length, 2);
  assert.equal(byId('empty').hidden, true);

  tabOf(1).click();
  closeIn(strip.children[1]).click();
  assert.deepEqual(main.calls, [['select', 'c'], ['remove', 'c']]);
});

test('an inline rename survives a memory reading and gives the same tab back, focused, with its new name', async () => {
  const { document, main, strip, tabOf } = await mount();
  const item = strip.children[0];
  tabOf(0).dispatchEvent({ type: 'dblclick' });
  const input = strip.children[0];
  assert.equal(input.className, 'tab-input');
  assert.equal(input.value, 'Account 1');

  main.push({ memoryMB: 300 });
  assert.equal(strip.children[0], input);
  input.value = 'Farm';
  input.dispatchEvent({ type: 'keydown', key: 'Enter' });
  input.dispatchEvent({ type: 'blur' });
  await settle();
  assert.deepEqual(main.calls, [['rename', 'a', 'Farm']]);
  assert.equal(strip.children[0], item);
  assert.equal(tabOf(0).textContent, 'Farm');
  assert.equal(document.activeElement, tabOf(0));
});

test('the panel switch hides and shows the panel, and Stop stands in for it only while hidden and running', async () => {
  const { main, strip, byId } = await mount();
  const panel = byId('panel');
  const stop = byId('stop');
  const items = [...strip.children];
  assert.equal(panel.textContent, 'Ẩn bảng');
  assert.equal(stop.hidden, true);
  assert.deepEqual(items.map(item => dotIn(item).hidden), [true, true]);

  // A dot marks every running account, hidden or not, and the open panel keeps its own Stop controls.
  main.push({ running: ['a', 'b'] });
  assert.deepEqual(items.map(item => dotIn(item).hidden), [false, false]);
  assert.equal(stop.hidden, true);
  assert.deepEqual(strip.children, items);

  panel.click();
  assert.deepEqual(main.calls, [['setPanel', false]]);
  main.push({ panelOpen: false });
  assert.equal(panel.textContent, 'Hiện bảng');
  assert.equal(stop.hidden, false);
  stop.click();
  assert.deepEqual(main.calls.at(-1), ['stop', 'a']);

  // Only the selected account's routines count: another running account leaves Stop hidden.
  main.push({ running: ['b'] });
  assert.equal(stop.hidden, true);
  main.push({ selected: 'b' });
  assert.equal(stop.hidden, false);
  stop.click();
  assert.deepEqual(main.calls.at(-1), ['stop', 'b']);
  main.push({ running: [] });
  assert.equal(stop.hidden, true);
  assert.deepEqual(items.map(item => dotIn(item).hidden), [true, true]);

  panel.click();
  assert.deepEqual(main.calls.at(-1), ['setPanel', true]);
  main.push({ accounts: [], selected: null });
  assert.equal(panel.disabled, true);
});

test('Phím tắt opens the card under its button, and the hints name the keys of the system', async () => {
  const { document, main, byId } = await mount();
  document.documentElement = { clientWidth: 1000 };
  byId('shortcuts').getBoundingClientRect = () => ({ right: 700, bottom: 34 });
  byId('shortcuts').click();
  assert.deepEqual(main.calls, [['openShortcuts', 300, 40]]);
  assert.match(byId('panel').title, /\(Ctrl\+B\)/);
  assert.match(byId('stop').title, /\(Ctrl\+\.\)/);
});

test('an account whose connection is down, or that needs a login, says so on its dot', async () => {
  const { main, strip } = await mount();
  const dot = dotIn(strip.children[1]);
  main.push({ running: ['b'], links: { b: 'reconnecting' } });
  assert.deepEqual([dot.hidden, dot.title], [false, 'Đang kết nối lại']);
  main.push({ running: [], links: { b: 'login' } });
  assert.deepEqual([dot.hidden, dot.title], [false, 'Cần đăng nhập']);
  main.push({ running: ['b'], links: {} });
  assert.deepEqual([dot.hidden, dot.title], [false, 'Đang chạy']);
  main.push({ running: [] });
  assert.equal(dot.hidden, true);
});

test('a closed tab stays in place, marked, and a click asks main to open it again', async () => {
  const { main, strip, tabOf } = await mount();
  const items = [...strip.children];
  main.push({ closed: ['b'] });
  assert.deepEqual(strip.children, items);
  assert.deepEqual(items.map(item => item.dataset.closed), ['false', 'true']);
  assert.equal(tabOf(1).title, 'Account 2 - đã đóng, bấm để mở lại');
  tabOf(1).click();
  assert.deepEqual(main.calls, [['select', 'b']]);
  main.push({ closed: [] });
  assert.equal(items[1].dataset.closed, 'false');
  assert.equal(tabOf(1).title, 'Account 2 - nhấp đúp để đổi tên');
});
