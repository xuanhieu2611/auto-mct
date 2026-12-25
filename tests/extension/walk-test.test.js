// TEMPORARY, with extension/runner/walk-test.mjs.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createDocument } = require('../fake-dom.js');

const load = import('../../extension/runner/walk-test.mjs');
const settle = () => new Promise(resolve => setImmediate(resolve));
function memory(data = {}) {
  return { data, get: async key => ({ [key]: data[key] }), set: async values => { Object.assign(data, structuredClone(values)); } };
}
const run = (phase, mode, ms, patch = {}) => ({
  phase, casts: 100, stats: { ms, copper: 0, exp: 1, walkTest: { mode, kills: 90, tiles: 200, activeMs: ms, stillMs: ms / 4 }, ...patch },
});

test('adds up the runs of each choice, saves them, and goes on after a reload', async () => {
  const { createWalkTest } = await load;
  const storage = memory();
  const first = createWalkTest(storage, () => {});
  await settle();
  first.observe(run('on', 'loop', 1000));
  first.observe(run('on', 'loop', 60_000));
  first.observe(run('off', 'loop', 60_000));
  assert.equal(first.observe({ phase: 'starting', casts: 0, stats: null }).loop.ms, 60_000, 'one run counts once');
  first.observe(run('on', 'nearest', 30_000));
  await settle();
  assert.equal(storage.data.walkTest.nearest.ms, 30_000, 'a run in progress is saved too');

  let loaded;
  const second = createWalkTest(storage, (totals) => { loaded = totals; });
  await settle();
  assert.equal(loaded.loop.kills, 90);
  const totals = second.observe(run('off', 'loop', 60_000, { exp: null }));
  assert.deepEqual([totals.loop.ms, totals.loop.kills, totals.loop.casts, totals.loop.exp], [120_000, 180, 200, null]);
  assert.deepEqual(second.reset(), {});
  await settle();
  assert.deepEqual(storage.data.walkTest, {});
});

test('Reset during a run clears everything and counts that run from there', async () => {
  const { createWalkTest } = await load;
  const storage = memory();
  const counter = createWalkTest(storage, () => {});
  await settle();
  counter.observe(run('off', 'nearest', 60_000));
  counter.observe(run('on', 'loop', 60_000));
  const cleared = counter.reset();
  assert.deepEqual([Object.keys(cleared), cleared.loop.ms, cleared.loop.kills], [['loop'], 0, 0]);
  const later = run('on', 'loop', 90_000, { exp: 3 });
  later.stats.walkTest.kills = 130;
  const { ms, kills, exp, casts } = counter.observe(later).loop;
  assert.deepEqual([ms, kills, exp, casts], [30_000, 40, 2, 0]);
  counter.observe({ ...later, phase: 'off' });
  counter.observe({ phase: 'starting', casts: 0, stats: null });
  assert.equal(counter.observe(run('on', 'loop', 10_000)).loop.ms, 40_000, 'the next run counts whole');
});

test('a run without walk numbers, like a boss outing, is not counted', async () => {
  const { createWalkTest } = await load;
  const counter = createWalkTest(memory(), () => {});
  assert.deepEqual(counter.observe({ phase: 'off', casts: 9, stats: { ms: 1000, copper: 0, exp: 1 } }), {});
});

test('the table shows rates per choice, and Reset asks for a reset', async () => {
  const { mountWalkTest } = await import('../../extension/side-panel/walk-test.mjs');
  const document = createDocument();
  let resets = 0;
  const table = mountWalkTest({ document, onReset: () => { resets++; } });
  table.render({});
  assert.equal(document.getElementById('walk-test').hidden, true);
  table.render({ nearest: { ms: 120_000, exp: 0.5, kills: 200, casts: 240, tiles: 300, activeMs: 100_000, stillMs: 40_000 } });
  assert.equal(document.getElementById('walk-test').hidden, false);
  assert.deepEqual(document.getElementById('walk-test-rows').children.map(row => row.children.map(cell => cell.textContent)), [
    ['Time', '-', '2:00', '-'], ['EXP/hour', '-', '15.00%', '-'], ['Kills/min', '-', '100', '-'],
    ['Casts/min', '-', '120', '-'], ['Tiles/min', '-', '150', '-'], ['Standing still', '-', '40%', '-'],
  ]);
  assert.match(table.lines().join(), /Tới quái gần nhất: Time 2:00 · EXP\/hour 15\.00%/);
  document.getElementById('walk-test-reset').click();
  assert.equal(resets, 1);
});
