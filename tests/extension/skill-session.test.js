const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../extension/runner/skill-session.mjs');
const origin = 'https://h5.mongchiton.vn';
const skill = { id: 100, name: 'Chiến Ý', level: 50, need: 51, copper: 400, chi: 0, details: 'available' };

const settle = async () => { for (let i = 0; i < 10; i++) await new Promise(resolve => setImmediate(resolve)); };

// One account's game: its own tab and character, notice watcher, and upgrade controller.
// `submit` decides what a sent upgrade turns out to be.
async function account(name, { submit = () => ({ kind: 'verified' }) } = {}) {
  const { createSkillSession } = await load;
  const target = { tabId: name.charCodeAt(0), documentId: name, characterId: name.charCodeAt(0), origin };
  const read = skills => ({ target, result: { clientFound: true, skillSnapshot: { skills, characterLevel: 60, copper: 2000 } } });
  // The skill is still training when first read, and fully trained when a notice makes it read again.
  const training = read([{ ...skill, chi: 5 }]);
  const game = read([skill]);
  const sent = [];
  const prepared = [];
  let handlers = null;
  let approval = null;
  const upgrades = {
    locked: false,
    clear() { approval = null; },
    async prepare(at, id, options) {
      prepared.push([at, id, options]);
      approval = { skillId: id, name: skill.name, level: skill.level, nextLevel: skill.level + 1, copperCost: skill.copper, chiCost: 0 };
      return { kind: 'preview', plan: approval };
    },
    async submit() {
      if (!approval) return { kind: 'blocked', message: 'Hãy xem giá nâng cấp trước.' };
      const plan = approval;
      approval = null;
      sent.push(plan.skillId);
      const outcome = submit(plan);
      if (outcome.kind === 'uncertain') upgrades.locked = true;
      return { plan, ...outcome };
    },
  };
  const session = createSkillSession({
    inspect: async () => training,
    readPinned: async pinned => {
      assert.equal(pinned, target, 'automatic upgrades read the tab they started on');
      return game;
    },
    watch: async (at, callbacks) => {
      assert.equal(at, target);
      handlers = callbacks;
      return () => { handlers = null; };
    },
    upgrades,
  });
  return { session, target, sent, prepared, upgrades, notice: value => handlers.onNotice(value), watching: () => Boolean(handlers) };
}

test('a skill notice reaches only the session that watches that account', async () => {
  const a = await account('A');
  const b = await account('B');
  a.session.setAuto(true);
  b.session.setAuto(true);
  await settle();
  assert.equal(a.watching() && b.watching(), true);

  a.notice(skill.name);
  await settle();
  assert.deepEqual(a.sent, [100]);
  assert.equal(a.prepared[0][0], a.target);
  assert.deepEqual(b.sent, [], 'the other account sends nothing');
  assert.equal(a.session.snapshot().auto.completed, 1);
  assert.equal(b.session.snapshot().auto.completed, 0);
  assert.equal(b.session.snapshot().auto.active, true);

  a.session.stopAuto();
  assert.equal(a.watching(), false);
  assert.equal(b.watching(), true, 'stopping one account leaves the other watching');
  b.session.stopAuto();
});

test('an uncertain upgrade locks only its own account', async () => {
  const a = await account('A', { submit: () => ({ kind: 'uncertain', message: 'Chưa xác minh được lần nâng.' }) });
  const b = await account('B');
  a.session.setAuto(true);
  b.session.setAuto(true);
  await settle();
  const seen = [];
  const detach = a.session.subscribe(snap => seen.push(snap));
  detach();
  a.notice(skill.name);
  await settle();
  assert.equal(seen.length, 0);
  assert.deepEqual(a.sent, [100]);
  const locked = a.session.snapshot();
  assert.equal(locked.locked, true);
  assert.equal(locked.auto.active, false);
  assert.equal(locked.auto.message, 'Tạm dừng tự nâng: Chưa xác minh được lần nâng.');

  assert.equal(b.session.snapshot().locked, false);
  b.notice(skill.name);
  await settle();
  assert.deepEqual(b.sent, [100], 'the other account can still upgrade');
  b.session.stopAuto();
});

test('the compatibility check holds the character while it runs and keeps its result', async () => {
  const a = await account('A');
  const checking = a.session.check();
  assert.equal(a.session.snapshot().checking, true);
  assert.equal(a.session.busy(), true);
  assert.equal(a.session.snapshot().compatMessage, 'Checking…');
  await checking;
  assert.equal(a.session.busy(), false);
  assert.equal(a.session.snapshot().capabilities.clientFound, true);
  assert.deepEqual(a.sent, []);
});

test('automatic upgrades never hold the character', async () => {
  const a = await account('A');
  a.session.setAuto(true);
  await settle();
  assert.equal(a.session.busy(), false);
  a.notice(skill.name);
  assert.equal(a.session.busy(), false);
  await settle();
  assert.deepEqual(a.sent, [100]);
  a.session.stopAuto();
});
