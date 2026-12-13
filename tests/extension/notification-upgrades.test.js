const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const vm = require('node:vm');

const tick = () => new Promise(resolve => setImmediate(resolve));
const load = import('../../extension/runner/notification-upgrades.mjs');
const target = { tabId: 1, documentId: 'game', characterId: 42, origin: 'https://h5.mongchiton.vn' };
const first = { id: 100, name: 'Chiến Ý', level: 50, need: 51, copper: 400, chi: 0, details: 'available' };
const second = { ...first, id: 200, name: 'Thoát Bào' };

async function fixture({ skills = [first, second], backlog = false, prepare, submit } = {}) {
  const { createNotificationUpgrades } = await load;
  let handlers;
  let reads = 0, submits = 0, closed = 0, cleared = 0, time = 1000;
  const prepared = [];
  const game = { target, result: { skillSnapshot: { skills, characterLevel: 60, copper: 2000 } } };
  const controller = createNotificationUpgrades({
    readGame: async pinned => {
      assert.deepEqual(pinned, reads ? target : undefined);
      reads++;
      // Unless a test opts in, skills are still training at start and become ready via notices.
      if (reads > 1 || backlog) return game;
      const untrained = skills.map(skill => ({ ...skill, chi: skill.chi + 1 }));
      return { ...game, result: { skillSnapshot: { ...game.result.skillSnapshot, skills: untrained } } };
    },
    watch: async (watchTarget, callbacks) => {
      assert.deepEqual(watchTarget, target);
      handlers = callbacks;
      return () => { closed++; };
    },
    upgrades: {
      locked: false,
      clear() { cleared++; },
      async prepare(upgradeTarget, id, options) {
        assert.deepEqual(upgradeTarget, target);
        assert.deepEqual(options, { automatic: true }, 'automatic path must not set a chân khí override');
        prepared.push(id);
        if (prepare) return prepare(id);
        const { name, level, copper } = skills.find(skill => skill.id === id);
        return { kind: 'preview', plan: { skillId: id, name, level, nextLevel: level + 1, copperCost: copper, chiCost: 0 } };
      },
      async submit() { submits++; return submit ? submit() : { kind: 'verified' }; },
    },
    now: () => time,
    onState() {},
  });
  return { controller, game, reads: () => reads, submits: () => submits, closed: () => closed, cleared: () => cleared,
    prepared, notice: name => handlers.onNotice(name), disconnect: () => handlers.onStop('The game tab disconnected.'), advance: ms => { time += ms; } };
}

test('skills fully trained at start are upgraded once through the same checks', async () => {
  const f = await fixture({ skills: [first, { ...second, chi: 13 }], backlog: true });
  await f.controller.start();
  assert.deepEqual(f.controller.getState().ready, ['Chiến Ý']);
  f.notice(first.name);
  await tick();
  assert.equal(f.reads(), 2, 'the backlog skill is re-read before submitting');
  assert.deepEqual(f.prepared, [100]);
  assert.equal(f.submits(), 1);
  assert.equal(f.controller.getState().completed, 1);
  f.controller.stop();
  assert.equal(f.closed(), 1);
});

test('backlog skills are not dropped as stale while earlier upgrades run', async () => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  let calls = 0;
  const f = await fixture({ backlog: true, submit: () => (++calls === 1 ? pending : { kind: 'verified' }) });
  await f.controller.start();
  await tick();
  f.advance(30000);
  resolve({ kind: 'verified' });
  await tick();
  assert.deepEqual(f.prepared, [100, 200]);
  assert.equal(f.submits(), 2);
});

test('new notices upgrade the exact skill once and deduplicate repeated notices', async () => {
  const f = await fixture();
  await f.controller.start();
  f.notice('Chiến Ý'.normalize('NFD'));
  f.notice('Chiến Ý');
  await tick();
  f.notice('Chiến Ý');
  await tick();
  f.advance(12000);
  f.notice('Chiến Ý');
  await tick();
  assert.deepEqual(f.prepared, [100]);
  assert.equal(f.submits(), 1);
  assert.equal(f.controller.getState().completed, 1);
});

test('two notices wait for one verified action at a time', async () => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const f = await fixture({ submit: () => pending });
  await f.controller.start();
  f.notice(first.name);
  f.notice(second.name);
  await tick();
  assert.deepEqual(f.prepared, [100]);
  resolve({ kind: 'verified' });
  await tick();
  assert.deepEqual(f.prepared, [100, 200]);
  assert.equal(f.submits(), 2);
});

test('automatic upgrade skips positive chân khí and checks the prepared plan again', async () => {
  const f = await fixture({ skills: [{ ...first, chi: 13 }, second], prepare: () => ({ kind: 'preview', plan: {
    skillId: 200, name: second.name, level: second.level, copperCost: second.copper, chiCost: 1,
  } }) });
  await f.controller.start();
  f.notice(first.name);
  await tick();
  assert.deepEqual(f.prepared, []);
  f.notice(second.name);
  await tick();
  assert.equal(f.submits(), 0);
  assert.equal(f.controller.getState().active, false);
  assert.match(f.controller.getState().message, /cost changed/);
});

test('ambiguous name, unknown cost, and changed tab all stop before submission', async () => {
  for (const [skills, locationChanged] of [
    [[first, { ...second, name: first.name }], false],
    [[{ ...first, details: 'unknown' }], false],
    [[first], true],
  ]) {
    const f = await fixture({ skills });
    await f.controller.start();
    if (locationChanged) f.game.target = { ...target, documentId: 'new-document' };
    f.notice(first.name);
    await tick();
    assert.equal(f.controller.getState().active, false);
    assert.equal(f.submits(), 0);
  }
});

test('stop during preparation clears the queue and settles before the panel can restart', async () => {
  let resolve;
  const pending = new Promise(done => { resolve = done; });
  const f = await fixture({ prepare: () => pending });
  await f.controller.start();
  f.notice(first.name);
  f.notice(second.name);
  await tick();
  f.controller.stop();
  assert.equal(f.controller.getState().stopping, true);
  assert.equal(f.cleared(), 1);
  assert.equal(f.closed(), 1);
  resolve({ kind: 'preview' });
  await tick();
  assert.equal(f.controller.getState().stopping, false);
  assert.deepEqual(f.prepared, [100]);
  assert.equal(f.submits(), 0);
});

test('uncertain outcome stops immediately without retrying or sending the next notice', async () => {
  const f = await fixture({ submit: () => ({ kind: 'uncertain', message: 'No retry was sent.' }) });
  await f.controller.start();
  f.notice(first.name);
  f.notice(second.name);
  await tick();
  assert.equal(f.submits(), 1);
  assert.equal(f.controller.getState().active, false);
  assert.match(f.controller.getState().message, /No retry/);
});

test('DOM watcher ignores existing notices, watches in the background, and stops on pagehide', () => {
  const handlers = {};
  const messages = [];
  let onConnect, onMutations, disconnected = 0;
  const notice = name => ({ nodeType: 1, isConnected: true, matches: () => true, closest() { return this; },
    querySelectorAll: () => [], getClientRects: () => [1], textContent: `Độ luyện ${name} đã đạt tối đa, hãy thăng cấp!` });
  const old = notice('Already ready');
  const next = notice('Just trained');
  const document = { visibilityState: 'visible', documentElement: {}, querySelectorAll: () => [old],
  };
  const context = { document, window: { addEventListener(name, fn) { handlers[name] = fn; }, removeEventListener() {} },
    chrome: { runtime: { onConnect: { addListener(fn) { onConnect = fn; } } } },
    MutationObserver: class {
      constructor(fn) { onMutations = fn; }
      observe() {}
      disconnect() { disconnected++; }
    },
  };
  vm.runInNewContext(readFileSync(`${__dirname}/../../extension/game/skill-notices.js`, 'utf8'), context);
  onConnect({ name: 'mct-skill-notices', postMessage(message) { messages.push({ ...message }); }, onDisconnect: { addListener() {} } });
  document.visibilityState = 'hidden';
  onMutations([{ target: old, addedNodes: [old, next] }]);
  onMutations([{ target: next, addedNodes: [notice('Just trained')] }]);
  assert.equal(disconnected, 0);
  assert.deepEqual(messages, [{ type: 'ready' }, { type: 'notice', name: 'Just trained' }]);
  handlers.pagehide();
  assert.equal(disconnected, 1);
  assert.deepEqual(messages.at(-1), { type: 'stopped', reason: 'The game page was closed or navigated away from.' });
});
