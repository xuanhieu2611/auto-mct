const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../extension/side-panel/scroll-area.mjs');

test('no bar when nothing scrolls', async () => {
  const { thumbMetrics } = await load;
  assert.equal(thumbMetrics({ scrollHeight: 500, clientHeight: 500, scrollTop: 0 }), null);
  assert.equal(thumbMetrics({ scrollHeight: 501, clientHeight: 500, scrollTop: 0 }), null);
  assert.equal(thumbMetrics({ scrollHeight: 300, clientHeight: 500, scrollTop: 0 }), null);
});

test('the bar is as tall as the visible share of the track, inset 4 px at each end', async () => {
  const { thumbMetrics } = await load;
  // Track 400 - 8 = 392, and half the content shows.
  assert.deepEqual(thumbMetrics({ scrollHeight: 800, clientHeight: 400, scrollTop: 0 }), { height: 196, top: 4 });
  assert.deepEqual(thumbMetrics({ scrollHeight: 800, clientHeight: 400, scrollTop: 400 }), { height: 196, top: 200 });
  assert.deepEqual(thumbMetrics({ scrollHeight: 800, clientHeight: 400, scrollTop: 200 }), { height: 196, top: 102 });
});

test('a long page keeps the bar at least 32 px tall and still reaches the bottom', async () => {
  const { thumbMetrics } = await load;
  const top = thumbMetrics({ scrollHeight: 100_000, clientHeight: 400, scrollTop: 0 });
  assert.deepEqual(top, { height: 32, top: 4 });
  const bottom = thumbMetrics({ scrollHeight: 100_000, clientHeight: 400, scrollTop: 99_600 });
  assert.equal(bottom.height, 32);
  assert.equal(bottom.top + bottom.height, 400 - 4);
});

test('overscroll past either end keeps the bar on the track', async () => {
  const { thumbMetrics } = await load;
  assert.equal(thumbMetrics({ scrollHeight: 800, clientHeight: 400, scrollTop: -50 }).top, 4);
  assert.equal(thumbMetrics({ scrollHeight: 800, clientHeight: 400, scrollTop: 900 }).top, 200);
});
