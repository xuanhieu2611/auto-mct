const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../extension/runner/walk-back.mjs');
const home = { target: { origin: 'http://localhost:3100', characterId: 3 }, spot: { sceneId: 20005, sceneName: 'Tuyệt Tình Cốc', tx: 120, ty: 40 } };
const settings = { targetMode: 'monsters', range: 20 };

function fixture({ trips = [], resumed = '' } = {}) {
  const calls = [];
  let time = 0;
  return {
    calls,
    advance(ms) { time += ms; },
    goBack: async where => { calls.push(['goBack', where]); return trips.shift() ?? { arrived: true, message: 'Arrived.' }; },
    resume: async (session, where) => { calls.push(['resume', session, where]); return resumed; },
    now: () => time,
  };
}

test('walks back to the training spot, then trains again with the same settings', async () => {
  const { createWalkBack } = await load;
  const f = fixture();
  assert.equal(await createWalkBack(f).afterDeath(home, settings), '');
  assert.deepEqual(f.calls, [['goBack', home], ['resume', settings, home]]);
});

test('a trip that does not arrive ends the chain without training', async () => {
  const { createWalkBack } = await load;
  const f = fixture({ trips: [{ arrived: false, message: 'Approval expired. Nothing was sent.' }] });
  assert.equal(await createWalkBack(f).afterDeath(home, settings), 'Did not get back to the training spot. Approval expired. Nothing was sent.');
  assert.deepEqual(f.calls.map(([name]) => name), ['goBack']);
});

test('a restart that cannot happen says why', async () => {
  const { createWalkBack } = await load;
  const f = fixture({ resumed: 'Another routine is running, so training did not start again.' });
  assert.match(await createWalkBack(f).afterDeath(home, settings), /Another routine/);
});

test('stops walking back after 3 trips within 30 minutes, and a new session starts a new count', async () => {
  const { createWalkBack } = await load;
  const { WALK_BACK_WINDOW_MS } = await import('../../extension/routines/walk-back.mjs');
  const f = fixture();
  const walkBack = createWalkBack(f);
  for (let i = 0; i < 3; i++) {
    assert.equal(await walkBack.afterDeath(home, settings), '');
    f.advance(60_000);
  }
  assert.match(await walkBack.afterDeath(home, settings), /Sent to town 4 times within 30 minutes/);
  assert.equal(f.calls.filter(([name]) => name === 'goBack').length, 3);
  // The first trip falls out of the window.
  f.advance(WALK_BACK_WINDOW_MS - 3 * 60_000);
  assert.equal(await walkBack.afterDeath(home, settings), '');
  assert.match(await walkBack.afterDeath(home, settings), /not walking back/);
  walkBack.reset();
  assert.equal(await walkBack.afterDeath(home, settings), '');
});
