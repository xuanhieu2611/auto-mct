const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../extension/runner/pk-key.mjs');
const tick = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));

function fakePk({ tabKey = true, refuses = '' } = {}) {
  const listeners = new Set();
  const calls = [];
  let busy = false;
  let snap = { settings: { tabKey }, message: '' };
  const pk = {
    calls,
    snapshot: () => snap,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    busy: () => busy,
    async start() { calls.push('start'); if (refuses) snap = { ...snap, message: refuses }; else busy = true; },
    async stop() { calls.push('stop'); busy = false; },
    set(tabKey) { snap = { ...snap, settings: { tabKey } }; for (const listener of listeners) listener(snap); },
  };
  return pk;
}

// Each attach is one watch: what it said, and whether it was closed. `page.up` is whether a game page is there.
function fakePage() {
  const page = {
    up: true, watches: [],
    async attach({ onPress, onStop }) {
      if (!page.up) return null;
      const watch = { onPress, onStop, said: [], closed: false, isCurrent: true };
      page.watches.push(watch);
      return { close: () => { watch.closed = true; }, say: text => watch.said.push(text), hush: () => {}, current: async () => watch.isCurrent };
    },
    get last() { return page.watches.at(-1); },
  };
  return page;
}
const idle = { busy: () => false, snapshot: () => ({ routine: null }) };

async function mount({ pk = fakePk(), page = fakePage(), recovery = idle } = {}) {
  const { createPkKey } = await load;
  const key = createPkKey({ pk, recovery, attach: page.attach, retryMs: 5 });
  await tick();
  return { pk, page, key };
}

test('Tab starts Tự PK and stops it again', async () => {
  const { pk, page, key } = await mount();
  page.last.onPress();
  await tick();
  page.last.onPress();
  await tick();
  assert.deepEqual(pk.calls, ['start', 'stop']);
  assert.deepEqual(page.last.said, []);
  key.close();
  assert.equal(page.last.closed || (await tick(10), page.last.closed), true);
});

test('a start that is refused says why over the game', async () => {
  const { page, key } = await mount({ pk: fakePk({ refuses: 'Một chức năng khác đang chạy. Hãy dừng nó trước.' }) });
  page.last.onPress();
  await tick();
  assert.deepEqual(page.last.said, ['Một chức năng khác đang chạy. Hãy dừng nó trước.']);
  key.close();
});

test('while a routine waits to reconnect, Tab ends Tự PK’s wait and leaves another routine’s alone', async () => {
  for (const [routine, calls, said] of [['Tự PK', ['stop'], []], ['Tự Đánh', [], ['Tự Đánh đang chờ chạy tiếp. Hãy dừng nó trước.']]]) {
    const { pk, page, key } = await mount({ recovery: { busy: () => true, snapshot: () => ({ routine }) } });
    page.last.onPress();
    await tick();
    assert.deepEqual(pk.calls, calls, routine);
    assert.deepEqual(page.last.said, said, routine);
    key.close();
  }
});

test('the page is watched only while the setting is on, and again after a reload, a late game page, or another tab', async () => {
  const page = fakePage();
  page.up = false;
  const { pk, key } = await mount({ pk: fakePk({ tabKey: false }), page });
  await tick(15);
  assert.equal(page.watches.length, 0);
  pk.set(true);
  await tick(15);
  assert.equal(page.watches.length, 0, 'no game page yet');
  page.up = true;
  await tick(20);
  assert.equal(page.watches.length, 1);
  page.last.onStop('gone');
  await tick(20);
  assert.equal(page.watches.length, 2);
  page.last.isCurrent = false;
  await tick(20);
  assert.equal(page.watches.length, 3);
  assert.equal(page.watches[1].closed, true);
  pk.set(false);
  await tick(20);
  assert.equal(page.last.closed, true);
  assert.equal(page.watches.length, 3);
  key.close();
});
