const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { test } = require('node:test');
const { runInNewContext } = require('node:vm');

const source = readFileSync(`${__dirname}/../../tools/legacy/training-panel.js`, 'utf8');

async function fixture({ native = false, acknowledge = true } = {}) {
  let now = 0, toggleCalls = 0, pendingReply, launches = 0;
  const state = { ready: true, isStart: native };
  const game = { auto: { state }, attr: { level: 68, exp: 100 } };
  const window = { vlcm: { game, scene: { main: { pkPeace: true } } } };
  const toggle = { isConnected: true, click() {
    assert.equal(!!window.__autoTrain, false, 'custom must stop before sending the native toggle');
    toggleCalls++;
    pendingReply = !state.isStart;
  } };
  const document = {
    querySelector: s => s === '.hud-autofight' ? toggle : null, querySelectorAll: () => [],
    createElement: () => ({ style: {}, setAttribute() {}, append() {}, remove() {this.isConnected = false;} }),
    body: { append(el) {el.isConnected = true;} },
  };
  const startTrainer = opts => {
    assert.equal(state.isStart, false, 'native must confirm off before custom starts');
    assert.equal(opts.durationMs, Infinity);
    assert.equal(opts.maxCasts, Infinity);
    launches++;
    window.__autoTrain = { report: () => ({active: true}), stop: () => { delete window.__autoTrain; } };
  };
  await runInNewContext(`${source}\nopenTrainingPanel(startTrainer);`, {
    window, document, startTrainer, location: {origin: 'https://h5.mongchiton.vn', pathname: '/choi/'},
    performance: {now: () => now}, setInterval: () => 1, clearInterval() {},
    setTimeout(fn) { now += acknowledge ? 75 : 4000; if (acknowledge) state.isStart = pendingReply; fn(); },
  });
  return { panel: window.__trainingPanel, calls: () => toggleCalls, launches: () => launches };
}

test('alternates modes exclusively and leaves the panel visible after stopping', async () => {
  const { panel, calls, launches } = await fixture();
  assert.equal((await panel.switchTo('custom')).mode, 'custom');
  assert.equal((await panel.switchTo('native')).mode, 'native');
  assert.equal((await panel.switchTo('custom')).mode, 'custom');
  const off = await panel.switchTo('off');
  assert.equal(off.mode, 'off');
  assert.equal(off.panelVisible, true);
  assert.equal(calls(), 2);
  assert.equal(launches(), 2);
});

test('does not start custom or send another toggle when native off is unconfirmed', async () => {
  const { panel, calls, launches } = await fixture({native: true, acknowledge: false});
  const result = await panel.switchTo('custom');
  assert.match(result.note, /did not confirm/);
  assert.equal(result.nativeRunning, true);
  assert.equal(result.customRunning, false);
  await panel.switchTo('off');
  assert.equal(calls(), 1);
  assert.equal(launches(), 0);
});

test('closing stops native and removes the panel', async () => {
  const { panel, calls } = await fixture({native: true});
  const result = await panel.switchTo('close');
  assert.equal(result.mode, 'off');
  assert.equal(result.panelVisible, false);
  assert.equal(calls(), 1);
});
