const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');

function fixture(combatPage, origin = 'http://localhost:3100') {
  let time = 1000;
  let tick;
  let pending = null;
  const listeners = new Map();
  const attempts = [];
  const player = { pkPeace: true, hp: 100, maxHp: 100, tx: 10, ty: 10 };
  const scene = { main: player, list: [], chars: new Map(), target: null };
  const known = (id, mode = 1, flags = 0) => ({ def: { id, name: `Skill ${id}`, mode, flags }, mpCost: 1, cdEnd: 0, sentAt: -300 });
  const game = {
    nowMs: time, sceneId: 1, self: { id: 3 }, canAct: true, auto: { state: { isStart: false } },
    skills: { model: { mp: 100 } }, setTarget(actor) { scene.target = actor; }, canAttack: actor => !actor.dead,
    skillBar: {
      bar: [{ known: known(1) }, { itemId: 7 }, { known: known(3, 0, 4) }, { known: known(4, 0) }, { known: known(5, 2) }],
      pending: () => Boolean(pending),
      cast(skill) {
        attempts.push([scene.target.id, skill.def.id]);
        if (Math.abs(scene.target.tx - player.tx) > 4) pending = skill;
        else skill.sentAt = time;
      },
    },
  };
  const dom = {
    scripts: [], visibilityState: 'visible', querySelectorAll: () => [],
    addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name),
  };
  const win = { vlcm: { game, scene, socket: { open: true } }, addEventListener: dom.addEventListener, removeEventListener: dom.removeEventListener };
  const invoke = runInNewContext(`(${combatPage.toString()})`, {
    window: win, document: dom, location: { origin, pathname: '/choi/' },
    performance: { now: () => time, getEntriesByName: () => [] },
    setInterval: fn => { tick = fn; return 1; }, clearInterval: () => { tick = null; },
  });
  return {
    step(ms = 80) { time += ms; game.nowMs = time; tick?.(); },
    command: (command, id = 'trial', targetMode) => invoke(command, origin, 3, id, targetMode),
    addMonster(id, tx, ty = 10, overrides = {}) {
      const actor = { id, kind: 3, mobType: 0, hp: 100, tx, ty, ...overrides };
      scene.list.push(actor);
      scene.chars.set(id, actor);
      return actor;
    },
    arrive(tx) { player.tx = tx; pending.sentAt = time; pending = null; },
    saveProgress() { invoke('status', origin, 3, 'trial'); },
    event(name, data) { listeners.get(name)?.(data); },
    game, player, scene, attempts, dom,
  };
}

const loadPage = import('../../extension/game/combat-page.mjs');

test('rotates available attack skills without waiting for damage and retains the current monster', async () => {
  const t = fixture((await loadPage).combatPage);
  const target = t.addMonster(11, 13);
  t.game.skillBar.bar[9] = { known: { def: { id: 10, mode: 1 }, mpCost: 0, cdEnd: 0, sentAt: -300 } };
  assert.equal(t.command('start').active, true);
  t.step();
  t.addMonster(12, 11);
  t.step();
  t.step();
  assert.deepEqual(t.attempts, [[11, 1], [11, 3], [11, 10]]);
  assert.equal(target.hp, 100);
  target.dead = true;
  t.step(300);
  assert.deepEqual(t.attempts.at(-1), [12, 1]);
  assert.equal(t.command('status').casts, 4);
});

test('uses the anchored square and lets a single queued cast walk into range', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(10, 31);
  t.addMonster(11, 30, 30);
  t.addMonster(12, 11, 10, { kind: 2 });
  t.command('start');
  t.step();
  t.player.moving = true;
  t.step(160);
  assert.deepEqual(t.attempts, [[11, 1]]);
  assert.equal(t.command('status').casts, 0);
  t.arrive(28);
  t.player.moving = false;
  t.step();
  assert.equal(t.command('status').casts, 2);
  assert.deepEqual(t.attempts, [[11, 1], [11, 3]]);
});

test('trains in PK mode without selecting nearby non-monster actors', async () => {
  const t = fixture((await loadPage).combatPage);
  t.player.pkPeace = false;
  const otherPlayer = t.addMonster(11, 11, 10, { kind: 2 });
  t.scene.target = otherPlayer;
  const monster = t.addMonster(12, 13);
  assert.equal(t.command('start').active, true);
  t.step();
  t.step();
  assert.equal(t.player.pkPeace, false);
  assert.equal(t.scene.target, monster);
  assert.deepEqual(t.attempts, [[12, 1], [12, 3]]);
});

test('all-target mode picks the nearest attackable actor without monster priority', async () => {
  const t = fixture((await loadPage).combatPage);
  t.player.pkPeace = false;
  t.addMonster(3, 10, 10, { kind: 2 }); // Same character ID is never a target.
  t.addMonster(6, 10, 10, { kind: 2, noHit: true });
  const ally = t.addMonster(7, 10, 10, { kind: 2 });
  const hostile = t.addMonster(8, 11, 10, { kind: 2 });
  const monster = t.addMonster(9, 13);
  t.game.canAttack = actor => actor !== ally && !actor.dead;
  assert.equal(t.command('start', 'trial', 'all').active, true);
  t.step();
  assert.equal(t.scene.target, hostile);
  const closer = t.addMonster(10, 10, 10, { mobType: 2 });
  t.step();
  assert.deepEqual(t.attempts, [[8, 1], [8, 3]]);
  t.game.canAttack = actor => actor !== ally && actor !== hostile && !actor.dead;
  t.step(300);
  assert.equal(t.scene.target, closer);
  closer.dead = true;
  t.step(300);
  assert.equal(t.scene.target, monster);
});

test('blocks invalid modes rather than silently broadening targeting', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  assert.match(t.command('start', 'trial', 'bad-value').message, /target mode/);
  t.step();
  assert.deepEqual(t.attempts, []);
});

test('obeys cooldown, action lock and MP; never tries quick items or buffs', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  t.game.skillBar.bar[0].known.cdEnd = 1400;
  t.command('start');
  t.game.canAct = false;
  t.step();
  assert.deepEqual(t.attempts, []);
  t.game.canAct = true;
  t.step();
  assert.deepEqual(t.attempts, [[11, 3]]);
  t.game.skills.model.mp = 0;
  t.step();
  assert.match(t.command('status').message, /Not enough MP/);
  assert.equal(t.attempts.length, 1);
});

test('does not start on an unknown live build or alongside the built-in mode', async () => {
  const { combatPage } = await loadPage;
  const t = fixture(combatPage, 'https://h5.mongchiton.vn');
  assert.match(t.command('start').message, /build/);
  t.dom.scripts.push({ src: 'https://cdn-mct.tepaylink.vn/h5/v/0d9fd47ae15f/src/main.js' });
  t.game.auto.state.isStart = true;
  assert.match(t.command('start').message, /built-in/);
  t.game.auto.state.isStart = false;
  assert.equal(t.command('start').active, true);
});

test('manual input, Stop, stale leases, and hidden tabs prevent new casts', async () => {
  const { combatPage } = await loadPage;
  const cases = [
    t => t.event('keydown', { isTrusted: true }),
    t => t.command('stop'),
    t => t.step(2000),
    t => { t.dom.visibilityState = 'hidden'; t.event('visibilitychange'); },
  ];
  for (const stop of cases) {
    const t = fixture(combatPage);
    t.addMonster(11, 12);
    t.command('start');
    t.step();
    assert.equal(t.attempts.length, 1);
    stop(t);
    t.step(160);
    assert.equal(t.command('status').active, false);
    assert.equal(t.attempts.length, 1);
  }
});

test('stops a stalled approach rather than submitting more attacks', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 28);
  t.command('start');
  t.step();
  t.player.moving = true;
  for (let i = 0; i < 10; i++) { t.step(1000); t.saveProgress(); }
  assert.match(t.command('status').message, /Could not reach the target/);
  assert.equal(t.attempts.length, 1);
});

test('stopping while attaching cancels the pending start', async () => {
  const { createCombatRun } = await import('../../extension/runner/combat-run.mjs');
  let prepared;
  const states = [];
  const run = createCombatRun({ prepare: () => new Promise(r => { prepared = r; }), command: () => assert.fail('Must not start') },
    state => states.push(state.phase));
  const starting = run.start();
  await run.stop();
  prepared({ target: {} });
  await starting;
  assert.deepEqual(states, ['starting', 'stopping', 'off']);
});
