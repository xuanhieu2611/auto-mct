const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const load = Promise.all([
  import('../../extension/game/demo-adapter.mjs'),
  import('../../extension/game/inspect.mjs'),
  import('../../extension/routines/skill-upgrade.mjs'),
  import('../../extension/runner/upgrade-runner.mjs'),
]);

async function setup(override = {}) {
  const [{ createDemoAdapter }, , { previewUpgrade }, { createUpgradeRunner }] = await load;
  const demo = createDemoAdapter();
  let submitted = 0;
  const adapter = {
    readSkill: override.readSkill ?? demo.readSkill,
    submitUpgrade: action => {
      submitted++;
      assert.equal(action.useItem, false);
      return (override.submitUpgrade ?? demo.submitUpgrade)(action);
    },
  };
  return { demo, runner: createUpgradeRunner(adapter), previewUpgrade, submitted: () => submitted };
}

function deferred() {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  return { pending, resolve };
}

test('dry run does not spend and approval verifies exactly one demo level', async () => {
  const { demo, runner, submitted } = await setup();
  const before = await demo.readSkill();
  await runner.dryRun();
  assert.equal(runner.getState().plan.copperCost, 400);
  assert.deepEqual(await demo.readSkill(), before);
  await Promise.all([runner.approveOnce(), runner.approveOnce()]);
  assert.equal(submitted(), 1);
  assert.equal((await demo.readSkill()).skill.level, 5);
  assert.equal((await demo.readSkill()).copper, 2600);
  assert.match(runner.getState().message, /Verified.*level 5/);
});

test('unknown and disallowed costs, ineligible levels, and missing IDs are blocked', async () => {
  const { demo, previewUpgrade } = await setup();
  for (const [statePatch, skillPatch] of [
    [{}, { id: undefined }], [{}, { id: 0 }], [{}, { copperCost: NaN }], [{}, { level: Number.MAX_SAFE_INTEGER }],
    [{}, { remainingTraining: 1 }], [{}, { remainingTraining: undefined }],
    [{}, { canUpgradeWithoutItem: undefined }], [{}, { atCap: true }],
    [{ characterLevel: 4 }, {}], [{ copper: 399 }, {}],
  ]) {
    const state = await demo.readSkill();
    assert.equal(previewUpgrade({ ...state, ...statePatch, skill: { ...state.skill, ...skillPatch } }).ok, false);
  }
});

test('a changed cost invalidates the approved preview and requires a new dry run', async () => {
  const { demo } = await setup();
  let increaseCost = false;
  const { runner, submitted } = await setup({ async readSkill() {
    const state = await demo.readSkill();
    if (increaseCost) state.skill.copperCost++;
    return state;
  } });
  await runner.dryRun();
  increaseCost = true;
  await runner.approveOnce();
  assert.equal(submitted(), 0);
  assert.equal(runner.getState().plan, null);
  assert.match(runner.getState().message, /preview changed/);
});

test('take over cancels pending revalidation before any action can be sent', async () => {
  const { demo } = await setup();
  const reading = deferred();
  let reads = 0;
  const { runner, submitted } = await setup({ async readSkill() {
    if (++reads === 2) await reading.pending;
    return demo.readSkill();
  } });
  await runner.dryRun();
  const run = runner.approveOnce();
  runner.takeOver();
  reading.resolve();
  await run;
  assert.equal(submitted(), 0);
  assert.match(runner.getState().message, /Nothing sent/);
});

test('take over after submission marks the outcome unknown and sends no retry', async () => {
  const submitting = deferred();
  const entered = deferred();
  const { runner, submitted } = await setup({ submitUpgrade() {
    entered.resolve();
    return submitting.pending;
  } });
  await runner.dryRun();
  const run = runner.approveOnce();
  await entered.pending;
  runner.takeOver();
  submitting.resolve();
  await run;
  assert.equal(submitted(), 1);
  assert.equal(runner.getState().locked, true);
  assert.match(runner.getState().message, /outcome unknown/);
});

test('an unchanged level or wrong charge is not verified and cannot be immediately repeated', async () => {
  for (const after of ['unchanged', 'wrong-charge']) {
    const { demo } = await setup();
    let applied = false;
    const { runner, submitted } = await setup({ async submitUpgrade() { applied = true; }, async readSkill() {
      const state = await demo.readSkill();
      if (applied && after === 'wrong-charge') { state.skill.level++; state.copper -= 399; }
      return state;
    } });
    await runner.dryRun();
    await runner.approveOnce();
    await runner.dryRun();
    await runner.approveOnce();
    assert.equal(submitted(), 1);
    assert.equal(runner.getState().locked, true);
    assert.match(runner.getState().message, /not verified/);
  }
});

test('compatibility probe skips injection on an unrelated active tab', async () => {
  const [, { inspectActiveTab }] = await load;
  for (const url of ['https://h5.mongchiton.vn.example.com/choi/', 'https://h5.mongchiton.vn/admin/', 'https://example.com/choi/']) {
    const result = await inspectActiveTab({ tabs: { query: async () => [{ id: 1, url }] }, scripting: {
      executeScript() { assert.fail('should not inject into this tab'); },
    } });
    assert.equal(result.result, undefined);
    assert.match(result.message, /không phải trang chơi game/);
  }
});

test('a hidden tab URL offers the optional H5 permission without injecting into that tab', async () => {
  const [, { inspectActiveTab, requestH5Access }] = await load;
  const origins = ['https://h5.mongchiton.vn/*'];
  let requested = 0;
  const api = {
    tabs: { query: async () => [{ id: 1 }] },
    scripting: { executeScript() { assert.fail('should not inject without a checked URL'); } },
    permissions: {
      async contains(access) { assert.deepEqual(access.origins, origins); return requested > 0; },
      async request(access) { assert.deepEqual(access.origins, origins); requested++; return true; },
    },
  };
  assert.equal((await inspectActiveTab(api)).needsH5Access, true);
  assert.equal(requested, 0);
  assert.equal(await requestH5Access(api), true);
  assert.equal((await inspectActiveTab(api)).needsH5Access, undefined);
});

test('a blocked injection on H5 also offers the optional permission', async () => {
  const [, { inspectActiveTab }] = await load;
  const result = await inspectActiveTab({
    tabs: { query: async () => [{ id: 7, url: 'https://h5.mongchiton.vn/choi/' }] },
    scripting: { executeScript() { throw new Error('Access denied'); } },
    permissions: { async contains() { return false; } },
  });
  assert.equal(result.needsH5Access, true);
});

test('compatibility probe returns only capability flags and never calls the action', async () => {
  const [, { inspectActiveTab }] = await load;
  const origin = 'https://h5.mongchiton.vn';
  const api = { tabs: { query: async () => [{ id: 9, url: `${origin}/choi/` }] }, scripting: {
    executeScript: async ({ target, world, func, args }) => {
      assert.equal(target.tabId, 9);
      assert.equal(world, 'MAIN');
      const context = { location: { origin, pathname: '/choi/' }, document: { documentElement: { classList: { contains: () => false } } } };
      vm.createContext(context);
      vm.runInContext(`window = {vlcm: {game: {
        attr: {level: 42, copper: 3000},
        skills: {model: {defs: new Map([[1, {}]]), known: new Map([[1, {}]]), up: new Map()}},
        skillPanels: {ui: {actions: {upgrade() { throw new Error('must not be called'); }}}}
      }}};`, context);
      const run = () => vm.runInContext(`(${func.toString()})(${JSON.stringify(args[0])})`, context);
      const result = run();
      context.location.pathname = '/';
      assert.equal(run(), null);
      return [{ result }];
    },
  } };
  const { result, message } = await inspectActiveTab(api);
  assert.equal(result.learnedSkillsReady, true);
  assert.equal(result.upgradeRecordsReady, false);
  assert.equal(result.upgradeCallbackExposed, true);
  assert.ok(Object.values(result).every(value => typeof value === 'boolean'));
  assert.match(message, /Không có thao tác nào trong game/);
});

test('read-only skill snapshot reports expected fields and does not guess missing costs', async () => {
  const [, { inspectActiveTab }] = await load;
  const origin = 'https://h5.mongchiton.vn';
  const context = vm.createContext({ location: { origin, pathname: '/choi/' }, document: { documentElement: { classList: { contains: () => false } } } });
  vm.runInContext(`
    const defs = new Map(), known = new Map(), up = new Map();
    for (const id of [1, 2, 3, 4, 5, 6, 7, 8]) {
      defs.set(id, { id, name: 'Skill ' + id, tab: id === 5 ? 5 : 2 });
      known.set(id, { level: 4 });
      up.set(id, { id, level: 4, need: 20, copper: 400, train: 25, total: 25, top: false });
    }
    up.get(2).train = 15;
    up.delete(3);
    up.get(4).top = true;
    up.get(6).level = 3;
    up.get(7).train = 26;
    up.get(8).id = 99;
    defs.set(9, { id: 9, name: 'Unlearned', tab: 2 });
    window = { vlcm: {
      game: { attr: { level: 21 }, skills: { model: { defs, known, up } },
        skillPanels: { ui: { actions: { upgrade() { throw new Error('must not be called'); } } } } },
      get socket() { throw new Error('must not inspect socket'); }
    } };
  `, context);
  const api = {
    tabs: { query: async () => [{ id: 12, url: `${origin}/choi/` }] },
    scripting: { executeScript: async ({ func, args }) => {
      assert.deepEqual(args, [origin, true]);
      return [{ result: vm.runInContext(`(${func.toString()})(...${JSON.stringify(args)})`, context) }];
    } },
  };
  const { result, message } = await inspectActiveTab(api, true);
  assert.match(message, /Đã đọc võ công. Không có thao tác nào trong game/);
  const { characterLevel, skills } = structuredClone(result.skillSnapshot);
  assert.equal(characterLevel, 21);
  assert.deepEqual(skills[0], { id: 1, name: 'Skill 1', level: 4, details: 'available', need: 20, copper: 400, chi: 0 });
  assert.equal(skills[1].chi, 10);
  assert.deepEqual(skills.slice(2).map(skill => [skill.details, skill.chi]), [
    ['unknown', null], ['capped', null], ['not-supported', null], ['unknown', null], ['unknown', null], ['unknown', null],
  ]);
});
