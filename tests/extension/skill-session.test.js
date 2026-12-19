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

test('a quote stays with the account that asked for it, and a later panel sees it', async () => {
  const a = await account('A');
  const b = await account('B');
  await a.session.check(true);
  a.session.select('100');
  await a.session.prepare(false);
  assert.deepEqual(a.prepared, [[a.target, 100, { allowTestChi: false }]]);
  const quoted = a.session.snapshot();
  assert.equal(quoted.plan.skillId, 100);
  assert.equal(quoted.readTarget, true);
  assert.equal(a.session.busy(), true, 'a quote holds the character for its approval');
  assert.equal(b.session.snapshot().plan, null);
  assert.equal(b.session.busy(), false);

  await b.session.approve();
  assert.deepEqual(b.sent, [], 'approving on another account sends nothing');
  await a.session.approve();
  assert.deepEqual(a.sent, [100]);
  const done = a.session.snapshot();
  assert.equal(done.message, 'Đã xác minh Chiến Ý lên cấp 51.');
  assert.equal(done.skills.skills[0].level, 51);
  assert.equal(done.skills.skills[0].details, 'unknown', 'the next level needs a fresh read');
  assert.equal(done.readTarget, false);
});

test('an uncertain upgrade locks only its own account', async () => {
  const a = await account('A', { submit: () => ({ kind: 'uncertain', message: 'Chưa xác minh được lần nâng.' }) });
  const b = await account('B');
  await a.session.check(true);
  a.session.select('100');
  await a.session.prepare(false);
  const seen = [];
  const detach = a.session.subscribe(snap => seen.push(snap));
  detach();
  await a.session.approve();
  assert.equal(seen.length, 0);
  const locked = a.session.snapshot();
  assert.equal(locked.locked, true);
  assert.equal(locked.upgrading, false);
  assert.equal(locked.message, 'Chưa xác minh được lần nâng.');

  assert.equal(b.session.snapshot().locked, false);
  await b.session.check(true);
  b.session.select('100');
  await b.session.prepare(false);
  assert.equal(b.session.snapshot().plan.skillId, 100, 'the other account can still upgrade');

  a.session.select('100');
  assert.equal(a.session.snapshot().message, null);
  assert.equal(a.session.snapshot().locked, true, 'a new choice keeps the lock');
});

test('the compatibility check keeps its result and cancelling a quote says nothing was sent', async () => {
  const a = await account('A');
  const checking = a.session.check(false);
  assert.equal(a.session.snapshot().checking, true);
  assert.equal(a.session.snapshot().compatMessage, 'Checking…');
  await checking;
  assert.equal(a.session.snapshot().capabilities.clientFound, true);
  assert.equal(a.session.snapshot().skills, null, 'the compatibility check reads no skills');

  await a.session.check(true);
  assert.equal(a.session.snapshot().capabilities, null);
  a.session.select('100');
  await a.session.prepare(false);
  a.session.cancel();
  assert.equal(a.session.snapshot().plan, null);
  assert.equal(a.session.snapshot().message, 'Đã hủy. Chưa gửi gì.');
  await a.session.approve();
  assert.deepEqual(a.sent, []);
});
