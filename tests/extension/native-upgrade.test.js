const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const load = import('../../extension/game/native-upgrade.mjs');
const target = { tabId: 7, documentId: 'doc-game', characterId: 42, origin: 'https://h5.mongchiton.vn' };

async function setup({
  callback = true, applies = true, desktop = false, queue = true,
  chiCost = 0, chiBalance = 300, chiCharged = chiCost, copperReward = 0,
} = {}) {
  const { createNativeUpgrade } = await load;
  let activeId = target.tabId, time = Date.now(), submitted = 0;
  const context = vm.createContext({
    location: { origin: target.origin, pathname: '/choi/' },
    document: {
      visibilityState: 'visible', querySelectorAll: () => [],
      documentElement: { classList: { contains: name => name === 'vl-touch' && !desktop } },
    },
    onUpgrade(id, usePill) {
      assert.equal(id, 100);
      assert.equal(usePill, false);
      submitted++;
    },
    callback,
    applies,
    desktop,
    queue,
    chiCost,
    chiBalance,
    chiCharged,
    copperReward,
  });
  const run = js => vm.runInContext(js, context);
  run(`
    const model = {
      defs: new Map([[100, { id: 100, name: 'Fixture Skill', tab: 2 }]]),
      known: new Map([[100, { level: 4 }]]),
      up: new Map([[100, { id: 100, level: 4, top: false, need: 10, copper: 400, train: 30, total: 30 + chiCost }]]),
      zhenqi: chiBalance,
    };
    const game = { self: { id: 42 }, attr: { copper: 3000, level: 20 }, skills: { model } };
    function applyUpgrade(id) {
      if (!applies) return;
      model.known.get(id).level++;
      game.attr.copper += copperReward - 400;
      model.zhenqi -= chiCharged;
    }
    if (callback) game.skillPanels = { ui: { model, panelOpen: false, actions: {
      upgrade(id, usePill) {
        onUpgrade(id, usePill);
        applyUpgrade(id);
      }
    } } };
    const clientSender = { open: true, send(code, write) {
      if (code !== 1201) throw new Error('Wrong action');
      if (!queue) return false;
      const values = [];
      const writer = { i32(value) { values.push(['i32', value]); return writer; }, u8(value) { values.push(['u8', value]); return writer; } };
      write(writer);
      if (JSON.stringify(values) !== '[["i32",100],["u8",0]]') throw new Error('Wrong payload');
      onUpgrade(100, false);
      applyUpgrade(100);
      return true;
    } };
    window = { vlcm: { game, socket: desktop ? clientSender : { open: true } } };
  `);
  const api = {
    tabs: { query: async () => [{ id: activeId, url: `${target.origin}/choi/` }] },
    scripting: { executeScript: async ({ world, target: injectionTarget, func, args }) => {
      assert.equal(world, 'MAIN');
      assert.deepEqual(injectionTarget, { tabId: target.tabId, documentIds: [target.documentId] });
      return [{ documentId: target.documentId, result: run(`(${func.toString()})(...${JSON.stringify(args)})`) }];
    } },
  };
  const action = createNativeUpgrade(api, { sleep: async () => {}, now: () => time });
  return { action, run, submitted: () => submitted, expire: () => { time += 31000; }, switchTab: () => { activeId++; } };
}

test('normal action is called once only after approval and confirmed by level and balance', async () => {
  const { action, submitted } = await setup();
  const preview = await action.prepare(target, 100);
  assert.equal(preview.kind, 'preview');
  assert.equal(preview.plan.copperCost, 400);
  assert.equal(submitted(), 0);
  const [first, second] = await Promise.all([action.submit(), action.submit()]);
  assert.equal(first.kind, 'verified');
  assert.equal(second.kind, 'blocked');
  assert.equal(submitted(), 1);
});

test('auto-upgrade verifies the intended level despite racing loot rewards, but manual still checks the exact debit', async () => {
  const automatic = await setup({ copperReward: 50 });
  assert.equal((await automatic.action.prepare(target, 100, { automatic: true })).kind, 'preview');
  automatic.run('game.attr.copper += 15; game.attr.level++');
  assert.equal((await automatic.action.submit()).kind, 'verified');
  assert.equal(automatic.submitted(), 1);
  assert.equal(automatic.run('game.attr.copper'), 2665);

  const manual = await setup({ copperReward: 50 });
  assert.equal((await manual.action.prepare(target, 100)).kind, 'preview');
  assert.equal((await manual.action.submit()).kind, 'uncertain');
  assert.equal(manual.submitted(), 1);
});

test('automatic upgrades use the original document when another tab is active, but still block dialogs', async () => {
  for (const dialogOpen of [false, true]) {
    const f = await setup();
    f.switchTab();
    f.run('document.visibilityState = "hidden"');
    assert.equal((await f.action.prepare(target, 100)).kind, 'blocked');
    assert.equal((await f.action.prepare(target, 100, { automatic: true })).kind, 'preview');
    if (dialogOpen) f.run('document.querySelectorAll = selector => selector.includes(".it-prompt") ? [{ getClientRects: () => [1] }] : []');
    assert.equal((await f.action.submit()).kind, dialogOpen ? 'blocked' : 'verified');
    assert.equal(f.submitted(), dialogOpen ? 0 : 1);
  }
});

test('auto-upgrade still blocks nonzero chân khí, changed costs, and insufficient đồng', async () => {
  const positiveChi = await setup({ chiCost: 1 });
  assert.equal((await positiveChi.action.prepare(target, 100, { automatic: true, allowTestChi: true })).kind, 'blocked');
  assert.equal(positiveChi.submitted(), 0);
  for (const change of ['model.up.get(100).copper++', 'model.up.get(100).train--', 'game.attr.copper = 399']) {
    const { action, run, submitted } = await setup();
    assert.equal((await action.prepare(target, 100, { automatic: true })).kind, 'preview');
    run(change);
    assert.equal((await action.submit()).kind, 'blocked', change);
    assert.equal(submitted(), 0, change);
  }
});

test('auto-upgrade never retries if the level gain is not observed, even if the balance changed', async () => {
  const { action, run, submitted } = await setup({ applies: false });
  assert.equal((await action.prepare(target, 100, { automatic: true })).kind, 'preview');
  run('game.attr.copper -= 400');
  assert.equal((await action.submit()).kind, 'uncertain');
  assert.equal((await action.submit()).kind, 'blocked');
  assert.equal(submitted(), 1);
});

test('touch without the normal callback cannot prepare or send', async () => {
  const { action, submitted } = await setup({ callback: false });
  const preview = await action.prepare(target, 100);
  assert.equal(preview.kind, 'blocked');
  assert.match(preview.message, /không hỗ trợ/);
  assert.equal((await action.submit()).kind, 'blocked');
  assert.equal(submitted(), 0);
});

test('desktop auto-upgrade uses the existing sender once without checking the bundle version', async () => {
  const { action, submitted } = await setup({ callback: false, desktop: true });
  const preview = await action.prepare(target, 100, { automatic: true });
  assert.equal(preview.kind, 'preview');
  assert.equal(preview.route, 'desktop-client');
  assert.equal(submitted(), 0);
  assert.equal((await action.submit()).kind, 'verified');
  assert.equal(submitted(), 1);
});

test('a missing sender and a disconnected callback or sender report the actual blocker', async () => {
  for (const options of [{ callback: false, desktop: true }, { callback: true, desktop: false }]) {
    const { action, run, submitted } = await setup(options);
    run('window.vlcm.socket.open = false');
    const preview = await action.prepare(target, 100, { automatic: true });
    assert.equal(preview.kind, 'blocked');
    assert.match(preview.message, /Kết nối với game đã đóng/);
    assert.equal(submitted(), 0);
  }
  const { action, run, submitted } = await setup({ callback: false, desktop: true });
  run('delete clientSender.send');
  const preview = await action.prepare(target, 100, { automatic: true });
  assert.equal(preview.kind, 'blocked');
  assert.match(preview.message, /không hỗ trợ/);
  assert.equal(submitted(), 0);
});

test('the desktop action still blocks a lost sender, pending menus, or a closed connection at submit', async () => {
  for (const change of [
    'delete clientSender.send', 'clientSender.open = false',
    'document.querySelectorAll = selector => selector === ".skill-panel" ? [{ getClientRects: () => [1] }] : []',
  ]) {
    const { action, run, submitted } = await setup({ callback: false, desktop: true });
    assert.equal((await action.prepare(target, 100)).kind, 'preview');
    run(change);
    assert.equal((await action.submit()).kind, 'blocked', change);
    assert.equal(submitted(), 0, change);
  }
});

test('one-time test mode accepts 200 and 999 chân khí while the default still blocks both', async () => {
  for (const chiCost of [200, 999]) {
    const { action, submitted, run } = await setup({ callback: false, desktop: true, chiCost, chiBalance: chiCost });
    assert.equal((await action.prepare(target, 100)).kind, 'blocked');
    const preview = await action.prepare(target, 100, { allowTestChi: true });
    assert.equal(preview.kind, 'preview');
    assert.equal(preview.plan.chiCost, chiCost);
    assert.equal(submitted(), 0);
    assert.equal((await action.submit()).kind, 'verified');
    assert.equal(submitted(), 1);
    assert.equal(run('model.zhenqi'), 0);
  }
});

test('one-time test mode blocks costs of 1000 or more and insufficient or unknown chân khí', async () => {
  for (const fixture of [
    { chiCost: 1000, chiBalance: 1500 }, { chiCost: 1001, chiBalance: 1500 }, { chiCost: 999, chiBalance: 998 },
    { chiCost: 1, chiBalance: -1 }, { chiCost: 1, chiBalance: null },
  ]) {
    const { action, submitted } = await setup({ ...fixture, callback: false, desktop: true });
    assert.equal((await action.prepare(target, 100, { allowTestChi: true })).kind, 'blocked');
    assert.equal((await action.submit()).kind, 'blocked');
    assert.equal(submitted(), 0);
  }
});

test('a change in chân khí cost or balance invalidates the approval', async () => {
  for (const change of ['model.up.get(100).train++', 'model.up.get(100).total++', 'model.zhenqi++']) {
    const { action, submitted, run } = await setup({ callback: false, desktop: true, chiCost: 75 });
    assert.equal((await action.prepare(target, 100, { allowTestChi: true })).kind, 'preview');
    run(change);
    const result = await action.submit();
    assert.equal(result.kind, 'blocked', change);
    assert.equal(submitted(), 0, change);
  }
});

test('a level increase without the expected chân khí deduction is not verified or retried', async () => {
  const { action, submitted } = await setup({ callback: false, desktop: true, chiCost: 75, chiCharged: 74 });
  assert.equal((await action.prepare(target, 100, { allowTestChi: true })).kind, 'preview');
  assert.equal((await action.submit()).kind, 'uncertain');
  assert.equal(action.locked, true);
  assert.equal((await action.submit()).kind, 'blocked');
  assert.equal(submitted(), 1);
});

test('desktop sender rejection reports not queued rather than retrying', async () => {
  const { action, submitted } = await setup({ callback: false, desktop: true, queue: false });
  assert.equal((await action.prepare(target, 100)).kind, 'preview');
  const result = await action.submit();
  assert.equal(result.kind, 'blocked');
  assert.match(result.message, /không nhận lần nâng/);
  assert.equal(submitted(), 0);
});

test('in-page checks block changes to costs, character, access, or game UI', async () => {
  for (const change of [
    'model.up.get(100).copper++', 'model.up.get(100).train--', 'game.self.id++', 'game.attr.copper++',
    'game.skillPanels.ui.panelOpen = true', 'game.xserver = { onHost: true }', 'document.visibilityState = "hidden"',
    'document.querySelectorAll = () => [{ getClientRects: () => [1] }]',
    'delete game.skillPanels.ui.actions.upgrade',
  ]) {
    const { action, run, submitted } = await setup();
    assert.equal((await action.prepare(target, 100)).kind, 'preview');
    run(change);
    assert.equal((await action.submit()).kind, 'blocked', change);
    assert.equal(submitted(), 0, change);
  }
});

test('expired, cancelled, and wrong-tab approvals cannot send', async () => {
  for (const invalidate of ['expire', 'cancel', 'switchTab']) {
    const fixture = await setup();
    const { action, submitted } = fixture;
    assert.equal((await action.prepare(target, 100)).kind, 'preview');
    if (invalidate === 'cancel') action.clear();
    else fixture[invalidate]();
    assert.equal((await action.submit()).kind, 'blocked', invalidate);
    assert.equal(submitted(), 0);
  }
});

test('a missing result never retries the submitted action', async () => {
  const { action, submitted } = await setup({ applies: false });
  assert.equal((await action.prepare(target, 100)).kind, 'preview');
  assert.equal((await action.submit()).kind, 'uncertain');
  assert.equal(action.locked, true);
  assert.equal((await action.prepare(target, 100)).kind, 'blocked');
  assert.equal((await action.submit()).kind, 'blocked');
  assert.equal(submitted(), 1);
});
