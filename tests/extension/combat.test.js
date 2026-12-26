const test = require('node:test');
const assert = require('node:assert/strict');
const { runInNewContext } = require('node:vm');

function fixture(combatPage, origin = 'http://localhost:3100') {
  let time = 1000;
  let tick;
  let frameId = 0;
  const frames = new Map();
  let pending = null;
  // The walk H5 started for the queued shot. Walking any other route drops the shot on its next frame.
  let chaseRoute = null;
  const listeners = new Map();
  const gameEvents = new Map();
  const bus = {
    on: (name, fn) => gameEvents.set(name, fn),
    off: (name, fn) => { if (gameEvents.get(name) === fn) gameEvents.delete(name); },
    emit: (name, payload) => gameEvents.get(name)?.(payload),
  };
  const attempts = [];
  const picks = [];
  const submissions = [];
  const definitions = new Map();
  const requests = [];
  const routes = [];
  const jumps = [];
  let halts = 0;
  const player = { pkPeace: true, hp: 100, maxHp: 100, tx: 10, ty: 10 };
  // H5 pins party member IDs from team:state and keeps visible players' guild tags on the scene.
  const scene = {
    main: player, list: [], chars: new Map(), target: null, grid: { nearestWalkable: (tx, ty) => [tx, ty] },
    pins: new Map([['team', []]]), guildTags: new Map(),
  };
  const known = (id, mode = 1, flags = 0) => ({
    def: { id, name: `Skill ${id}`, mode, flags, range: 4, maxTargets: id === 3 ? 8 : 1 }, mpCost: 1, cdEnd: 0, sentAt: -300,
  });
  // Like H5's euclidean reach check, in tiles.
  const inReach = (actor, range) => (actor.tx - player.tx) ** 2 + (actor.ty - player.ty) ** 2 <= range ** 2;
  // Skill ID -> buff duration the server applies on cast. Unlisted support casts add nothing.
  const buffDurations = new Map();
  // H5's buff store also keeps every visible actor's buffs, one entry per actor ID.
  const actorBuffs = new Map();
  const buffs = { selfId: 3, own: [], holder: id => actorBuffs.has(id) ? { list: actorBuffs.get(id) } : undefined };
  const shield = (id, ...buffIds) => actorBuffs.set(id, buffIds.map(buffId => ({ id: buffId, endAt: time + 60_000 })));
  // How the server answers each send: 'cast' accepts it and broadcasts the Cast, which H5 emits as
  // combat:swing naming the skill; 'fail' refuses it with skill:fail; 'none' never answers.
  let answer = () => 'cast';
  const sendCast = (skill, targetId) => {
    skill.sentAt = time;
    const reply = answer(skill);
    if (reply === 'cast') bus.emit('combat:swing', { attackerId: 3, targetId, skill: skill.def.id, landAt: time });
    else if (reply === 'fail') bus.emit('skill:fail', { id: skill.def.id, reason: 7 });
  };
  const setBuff = (id, ms) => {
    buffs.own = buffs.own.filter(buff => buff.id !== id);
    buffs.own.push({ id, endAt: time + ms });
  };
  const game = {
    nowMs: time, sceneId: 1, self: { id: 3 }, canAct: true, auto: { state: { isStart: false } }, buffStore: buffs,
    skills: { model: { mp: 100 } }, canAttack: actor => !actor.dead,
    // Clearing the target also ends H5's own auto-attack.
    setTarget(actor) {
      scene.target = actor;
      if (!actor) game.autoAttack = false;
    },
    guild: { store: { known: true, self: { id: 0, name: '' } } },
    route: null,
    // A diagonal-then-straight tile path, like an open-field A* route.
    findRoute(tx, ty) {
      const path = [player.tx, player.ty];
      let x = player.tx;
      let y = player.ty;
      while (x !== tx || y !== ty) {
        x += Math.sign(tx - x);
        y += Math.sign(ty - y);
        path.push(x, y);
      }
      return game.typedRoutes ? Int16Array.from(path) : path;
    },
    // H5 flags a walk the player clicked or keyed as `tay`.
    startRoute(route, tay = false) {
      routes.push(route);
      game.route = route;
      player.path = route;
      player.pi = 1;
      player.moving = true;
      bus.emit('self:walk', { tay });
    },
    // H5 trims the route to the current tile and sends a stop.
    haltHere() {
      if (!player.path || player.path !== game.route) return;
      halts++;
      game.route = player.path = null;
      player.moving = false;
    },
    // H5's Khinh công: at most 20 tiles, 20 Thể lực, and the client flies the character at once.
    jump: {
      state: { permit: true, free: false, pp: 100 },
      flight: null,
      preview(tx, ty, out) {
        const dx = tx - player.tx, dy = ty - player.ty, d = Math.hypot(dx, dy);
        const scale = d > 20 ? 20 / d : 1;
        out.x = player.tx + Math.round(dx * scale);
        out.y = player.ty + Math.round(dy * scale);
        // H5 lands a jump of under sqrt(2) tiles on the character's own tile.
        if ((out.x - player.tx) ** 2 + (out.y - player.ty) ** 2 < 2) [out.x, out.y] = [player.tx, player.ty];
        out.lands = out.x !== player.tx || out.y !== player.ty;
        out.ok = out.lands && game.canAct && this.state.permit && (this.state.free || this.state.pp >= 20);
        return out;
      },
      // Unlike preview, a jump on the spot goes, as from H5's jump button.
      tryJump(tx, ty) {
        jumps.push([tx, ty]);
        const { x, y } = this.preview(tx, ty, {});
        if (!game.canAct || !this.state.permit || (!this.state.free && this.state.pp < 20)) return false;
        game.autoAttack = false;
        game.route = player.path = null;
        player.moving = false;
        bus.emit('self:jump', { tx: x, ty: y, tay: false });
        this.state.pp -= 20;
        this.flight = { x, y };
        player.jumping = true;
        return true;
      },
      isFlying: actor => actor === player && !!game.jump.flight,
      // Lands on the tile, or snaps back where it started when the server refuses.
      land(refused = false) {
        if (!refused) [player.tx, player.ty] = [this.flight.x, this.flight.y];
        this.flight = null;
        player.jumping = false;
      },
    },
    skillBar: {
      bar: [{ known: known(1) }, { itemId: 7 }, { known: known(3, 0, 4) }, { known: known(4, 0) }, { known: known(5, 2) }],
      pending: () => Boolean(pending),
      cast(skill) {
        const { mode, flags } = skill.def;
        if (mode !== 1 && (mode !== 0 || (flags & 4) === 0)) {
          // H5 sends non-attack skills at once with target 0, i.e. on the caster.
          attempts.push([0, skill.def.id]);
          sendCast(skill, 0);
          if (buffDurations.has(skill.def.id)) setBuff(skill.def.id, buffDurations.get(skill.def.id));
          return;
        }
        attempts.push([scene.target.id, skill.def.id]);
        if (game.holdCasts || player.moving || !inReach(scene.target, skill.def.range)) {
          // The live hotbar cuts a patrol to its next waypoint when the shot is in range.
          if (game.trimPatrolCasts && player.moving) {
            game.route = player.path = game.route.slice(0, (player.pi + 1) * 2);
          }
          bus.emit('self:walk', { tay: false });
          pending = skill;
          chaseRoute = game.route;
        } else sendCast(skill, scene.target.id);
      },
    },
  };
  const ground = {
    items: new Map(), want: 0, sentId: 0, sentAt: 0,
    waitLeft: id => ground.items.get(id)?.wait ?? 0,
    justSent: id => ground.sentId === id && time - ground.sentAt < 1000,
    goPick(id) {
      const drop = this.items.get(id);
      picks.push(id);
      if (drop.unreachable) return;
      this.want = id;
      if (player.tx === drop.tx && player.ty === drop.ty) this.arrived();
      else if (!drop.stalled) game.startRoute(drop.route ?? game.findRoute(drop.tx, drop.ty));
    },
    arrived() {
      const drop = this.items.get(this.want);
      if (drop?.tx !== player.tx || drop?.ty !== player.ty) return;
      this.want = 0;
      if (this.waitLeft(drop.id) || this.justSent(drop.id)) return;
      this.sentAt = time;
      this.sentId = drop.id;
      submissions.push(drop.id);
    },
  };
  game.items = { ground, store: { party: 2, def: id => definitions.get(id), askDefs: ids => requests.push(...ids) } };
  const dom = {
    scripts: [], visibilityState: 'visible', querySelectorAll: () => [],
    addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name),
  };
  const win = { vlcm: { game, scene, bus, socket: { open: true } }, addEventListener: dom.addEventListener, removeEventListener: dom.removeEventListener };
  // The page's Math.random, pinned so a jump around a player takes the first of its choices.
  let random = () => 0;
  const math = Object.create(Math);
  math.random = () => random();
  const invoke = runInNewContext(`(${combatPage.toString()})`, {
    Math: math, window: win, document: dom, location: { origin, pathname: '/choi/' },
    getComputedStyle: () => ({ visibility: 'visible' }),
    performance: { now: () => time, getEntriesByName: () => [] },
    setInterval: fn => { tick = fn; return 1; }, clearInterval: () => { tick = null; },
    requestAnimationFrame: fn => { frames.set(++frameId, fn); return frameId; },
    cancelAnimationFrame: id => frames.delete(id),
  });
  return {
    step(ms = 80, runTimer = true) {
      time += ms;
      game.nowMs = time;
      if (pending && player.moving && game.route !== chaseRoute) pending = null;
      if (runTimer) tick?.();
    },
    frame(ms = 16) {
      this.step(ms, false);
      for (const id of [...frames.keys()]) {
        const fn = frames.get(id);
        frames.delete(id);
        fn?.(time);
      }
    },
    get frameCount() { return frames.size; },
    command: (command, id = 'trial', targetMode, loot, range, revive, leaseMs, oneShot, elites) => invoke(command, origin, 3, id, { targetMode, loot, range, revive, leaseMs, oneShot, elites }),
    startOneShot(range = 6, loot) { return this.command('start', 'trial', 'monsters', loot, range, false, undefined, true); },
    startPlayers(range = 6, playerRange = 15, revive = false) {
      return invoke('start', origin, 3, 'trial', { targetMode: 'players', range, playerRange, revive });
    },
    startJumping(targetMode = 'players', range = 6, playerRange = 15) {
      return invoke('start', origin, 3, 'trial', { targetMode, range, playerRange, jumpToPlayers: true });
    },
    startWith(settings) { return invoke('start', origin, 3, 'trial', settings); },
    // The pvemore plugin's streak: game.combo's count, and its HUD bar, which the client hides once the streak's time runs out.
    streak(count, running = true) {
      game.combo = { count, level: 0 };
      const bar = { classList: { contains: name => name === 'hidden' && !running } };
      dom.querySelectorAll = selector => selector === '.pve-combo' ? [bar] : [];
    },
    startRevive(loot) { return this.command('start', 'trial', 'monsters', loot, 20, true); },
    // Clearing a phó bản on a map of the given size, with no area limit.
    startMap(map = {}, [w, h] = [160, 120], loot = null, oneShot = false, bossSpacing = false, revive = false, singleTarget = false) {
      Object.assign(scene.grid, { w, h });
      return invoke('start', origin, 3, 'trial', {
        targetMode: 'monsters', loot, oneShot, bossSpacing, revive, singleTarget,
        map: { sceneId: 1, name: 'Khu Liên Trảm', bossNames: ['Quan Liên Trảm'], normals: true, elites: false, idle: 'sweep', ...map },
      });
    },
    // The phó bản HUD lines, as H5 renders them. A hidden line has no client rects.
    hud(...lines) {
      const elements = lines.map(([text, shown = true]) => ({ textContent: text, getClientRects: () => shown ? [{}] : [] }));
      dom.querySelectorAll = selector => selector === '.pb-hud-line' ? elements : [];
    },
    // Returns the Hồi sinh click count; its `town` method counts Về thành clicks. `dungeon` shows the
    // phó bản's own panel, where `special` is its no-revive variant.
    revivePrompt({ disabled = false, special = false, hidden = false, town = 'Về thành', townDisabled = false, dungeon = false, onClick = () => {} } = {}) {
      let clicks = 0;
      let townClicks = 0;
      const rects = () => hidden ? [] : [{}];
      const button = { disabled, classList: { contains: () => false }, getClientRects: rects,
        click() { clicks++; onClick(); } };
      const townButton = { disabled: townDisabled, textContent: town, classList: { contains: () => false }, getClientRects: rects,
        click() { townClicks++; } };
      const prompt = { getClientRects: rects, matches: selector => selector.startsWith(dungeon ? '.pb-revive' : '.pk-revive') && !special,
        querySelector: selector => selector.includes(dungeon ? 'pb-revive-town' : 'pk-rv-town') ? townButton
          : selector.includes(dungeon ? 'pb-revive-here' : 'pk-rv-here') ? button : null };
      dom.querySelectorAll = selector => selector === '.pk-revive, .pb-revive' ? [prompt] : [];
      return Object.assign(() => clicks, { town: () => townClicks });
    },
    startLoot(loot, targetMode = 'monsters') { return this.command('start', 'trial', targetMode, loot); },
    drop(id, item, tx = 10, overrides = {}) {
      const drop = { id, item, tx, ty: 10, quality: 1, ...overrides };
      ground.items.set(id, drop);
      return drop;
    },
    arriveLoot(tx, ty = player.ty) { player.tx = tx; player.ty = ty; player.moving = false; game.route = player.path = null; ground.arrived(); },
    addMonster(id, tx, ty = 10, overrides = {}) {
      const actor = { id, kind: 3, mobType: 0, hp: 100, tx, ty, ...overrides };
      scene.list.push(actor);
      scene.chars.set(id, actor);
      return actor;
    },
    arrive(tx) { player.tx = tx; sendCast(pending, scene.target?.id ?? 0); pending = null; },
    // H5 casts a shot again after the server can't find its target: it holds the cast and walks closer.
    recast(skill, route) { pending = skill; this.chase(route); },
    // H5 walks a queued shot toward its target again, every 400 ms until it's in reach.
    chase(route) { game.startRoute(route); chaseRoute = route; },
    // Walk n tiles along the current route; the walk ends at its last tile.
    walk(n = Infinity) {
      const route = game.route;
      const at = route.findIndex((v, i) => i % 2 === 0 && v === player.tx && route[i + 1] === player.ty) / 2;
      const next = Math.min(at + n, route.length / 2 - 1);
      [player.tx, player.ty] = [route[next * 2], route[next * 2 + 1]];
      player.pi = Math.min(next + 1, route.length / 2 - 1);
      if (next === route.length / 2 - 1) { player.moving = false; game.route = player.path = null; }
    },
    get halts() { return halts; },
    set random(fn) { random = fn; },
    set answer(fn) { answer = fn; },
    saveProgress() { return invoke('status', origin, 3, 'trial'); },
    event(name, data) { listeners.get(name)?.(data); },
    equip(slot, id, overrides = {}) {
      const skill = { ...known(id, 0, 3), ...overrides };
      game.skillBar.bar[slot] = { known: skill };
      return skill;
    },
    setBuff, buffDurations, buffs, actorBuffs, shield,
    win, game, player, scene, attempts, routes, jumps, ground, picks, submissions, definitions, requests, dom, bus, gameEvents,
  };
}

const loadPage = import('../../extension/game/combat-page.mjs');

test('named PK intercept leaves normal training, chases outside its range, and keeps jumping while the corpse is visible', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(10, 11);
  assert.equal(t.startWith({ targetMode: 'players', range: 6, playerRange: 8, interceptName: 'Đối Thủ' }).active, true);
  t.step();
  assert.equal(t.scene.target, monster);
  const rival = t.addMonster(20, 32, 10, { kind: 1, name: 'Đối Thủ' });
  t.step(350);
  assert.equal(t.scene.target, rival);
  assert.ok(t.jumps.at(-1)[0] > 18, 'intercept jumps past both training boundaries even with general PK jumping off');
  t.game.jump.land();
  t.step(550);
  assert.ok(t.attempts.some(([id]) => id === rival.id));

  rival.hp = 0;
  if (t.game.jump.flight) t.game.jump.land();
  const jumps = t.jumps.length;
  const attacks = t.attempts.length;
  t.step(550);
  assert.match(t.saveProgress().message, /chờ Đối Thủ hồi sinh/);
  assert.equal(t.scene.target, null);
  assert.ok(t.jumps.length > jumps);
  t.game.jump.land();
  t.step(550);
  assert.ok(t.jumps.length > jumps + 1);
  assert.equal(t.attempts.length, attacks, 'neither the corpse nor another target is attacked');

  t.scene.chars.delete(rival.id); // A stale scene.list entry must not hold the intercept open.
  t.game.jump.land();
  t.step(550);
  assert.match(t.saveProgress().message, /quay về phạm vi luyện/);
  t.walk();
  t.step();
  assert.equal(t.saveProgress().intercepting, false);
});

test('monster mode fights only the named player, then goes back to monsters', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(10, 12);
  const other = t.addMonster(11, 11, 10, { kind: 1, name: 'đối Thủ' });
  const rival = t.addMonster(20, 11, 10, { kind: 1, name: 'Đối Thủ' });
  t.shield(rival.id, 80001);
  assert.equal(t.startWith({ targetMode: 'monsters', interceptName: rival.name }).active, true);
  t.bus.emit('combat:hit', { attackerId: other.id, targetId: 3 });
  t.step();
  assert.equal(t.scene.target, monster);

  t.shield(rival.id);
  t.step(550);
  assert.equal(t.scene.target, rival);
  assert.ok(t.attempts.some(([id]) => id === rival.id));

  if (t.game.jump.flight) t.game.jump.land();
  t.scene.chars.delete(rival.id);
  t.step(550);
  assert.equal(t.scene.target, monster);
  assert.ok(!t.attempts.some(([id]) => id === other.id));

  t.command('stop');
  t.scene.chars.set(rival.id, rival);
  assert.equal(t.startWith({ targetMode: 'monsters', interceptName: rival.name, spare: { names: [rival.name] } }).active, true);
  t.step();
  assert.equal(t.scene.target, monster, 'the named player can still be spared');
});

test('intercept holds one listed character at a time and switches when they become protected or leave', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(10, 12);
  t.addMonster(11, 11, 10, { kind: 1, name: 'tên Hai' });
  const first = t.addMonster(20, 12, 10, { kind: 1, name: 'Tên Một' });
  t.shield(first.id, 80001);
  assert.equal(t.startWith({ targetMode: 'monsters', interceptName: 'Tên Một,\nTên Hai', leaseMs: 5000 }).active, true);
  t.step();
  assert.equal(t.scene.target, monster);

  const second = t.addMonster(21, 11, 10, { kind: 1, name: 'Tên Hai' });
  t.step(550);
  assert.equal(t.scene.target, second);
  t.shield(first.id);
  t.step(550);
  assert.equal(t.scene.target, second, 'a newly eligible name does not steal the current target');
  t.shield(second.id, 80001);
  t.step(550);
  assert.equal(t.scene.target, first, 'a protected target gives way to another eligible name');
  if (t.game.jump.flight) t.game.jump.land();
  t.scene.chars.delete(first.id);
  t.step(550);
  assert.equal(t.scene.target, monster);
});

test('named PK intercept wins over retaliation but respects exact names, spares, and revive protection', async () => {
  const t = fixture((await loadPage).combatPage);
  const other = t.addMonster(10, 11, 10, { kind: 1, name: 'đối Thủ' });
  const rival = t.addMonster(20, 12, 10, { kind: 1, name: 'Đối Thủ' });
  t.shield(rival.id, 80001);
  t.startWith({ targetMode: 'players', range: 6, playerRange: 8, interceptName: 'Đối Thủ' });
  t.step();
  assert.equal(t.scene.target, other);
  assert.equal(t.saveProgress().intercepting, false);
  t.bus.emit('combat:hit', { attackerId: other.id, targetId: 3 });
  t.shield(rival.id);
  t.step(80);
  assert.equal(t.scene.target, rival);
  rival.dead = true;
  t.step(80);
  assert.equal(t.saveProgress().intercepting, true);
  rival.dead = false;
  t.step(80);
  assert.equal(t.scene.target, rival, 'an attackable revive re-engages');
  rival.dead = true;
  t.step(80);
  rival.dead = false;
  t.shield(rival.id, 80001);
  t.step(80);
  assert.equal(t.saveProgress().intercepting, false);
  assert.equal(t.scene.target, other, 'a protected revive resumes normal targeting');

  for (const spare of [{ names: [rival.name] }, { party: true }]) {
    t.command('stop');
    t.scene.pins.set('team', [rival.id]);
    t.shield(rival.id);
    t.startWith({ targetMode: 'all', interceptName: rival.name, spare });
    t.step();
    assert.equal(t.saveProgress().intercepting, false);
    assert.equal(t.scene.target, other);
  }
});

function moneyFloorFixture(combatPage) {
  const f = fixture(combatPage);
  f.scene.info = { id: 20062, trans: [{ x: 86, y: 29, closed: true }] };
  f.game.sceneId = 20062;
  Object.assign(f.scene.grid, { w: 160, h: 120 });
  const start = () => f.startWith({ moneyFirst: true, loot: { categories: ['money'], minLevel: 0, minQuality: 0, ownSect: false },
    map: { sceneId: 20062, name: 'Doanh Trại', gate: { tx: 86, ty: 29 }, bossNames: [], normals: true, elites: true, idle: 'sweep' } });
  return { ...f, start };
}

test('money floor holds the next attack after a kill until its drops are picked up', async () => {
  const f = moneyFloorFixture((await loadPage).combatPage);
  const first = f.addMonster(11, 11);
  f.addMonster(12, 13);
  assert.equal(f.start().active, true);
  f.step();
  assert.equal(f.scene.target, first);
  const casts = f.attempts.length;
  first.dead = true;
  f.step(300);
  assert.equal(f.attempts.length, casts, 'the drop has time to land');
  assert.equal(f.command('status').progress.looting, true);
  f.drop(101, -1, 11);
  f.step(300);
  assert.deepEqual(f.picks, [101]);
  assert.equal(f.attempts.length, casts);
});

test('money floor attacks with its single-target skill, and with what there is without one', async () => {
  const { combatPage } = await loadPage;
  for (const [ids, expected] of [[[3, 1], 1], [[3], 3]]) {
    const f = moneyFloorFixture(combatPage);
    const bar = f.game.skillBar.bar;
    f.game.skillBar.bar = ids.map(id => bar.find(slot => slot.known?.def.id === id));
    f.addMonster(11, 11);
    assert.equal(f.start().active, true);
    f.step();
    assert.equal(f.attempts[0][1], expected);
  }
});

test('opt-in training continues at low HP and resumes after an automatic revive', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 13);
  assert.equal(t.startRevive().active, true);
  t.player.hp = 30;
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
  Object.assign(t.player, { hp: 0, dead: true });
  t.game.canAct = false;
  play(t, 7000);
  assert.match(t.command('status').message, /Đang chờ bảng Hồi sinh/);
  const clicks = t.revivePrompt();
  t.step();
  t.step();
  assert.equal(clicks(), 1);
  assert.equal(t.attempts.length, 1);
  Object.assign(t.player, { hp: 100, dead: false });
  t.step();
  assert.equal(t.attempts.length, 1);
  t.addMonster(12, 11);
  t.game.canAct = true;
  t.step();
  assert.deepEqual(t.attempts.at(-1), [12, 3]);
  Object.assign(t.player, { hp: 0, dead: true });
  t.step();
  assert.equal(clicks(), 2, 'a later death gets its own attempt');
});

test('without auto-revive, training waits for a manual revive and resumes', async () => {
  const { combatPage } = await loadPage;
  const t = fixture(combatPage);
  const clicks = t.revivePrompt();
  assert.equal(t.command('start').active, true);
  Object.assign(t.player, { hp: 0, dead: true });
  play(t, 40000);
  assert.match(t.command('status').message, /Hãy hồi sinh tại đây để luyện tiếp/);
  assert.equal(clicks(), 0);
  assert.equal(t.attempts.length, 0);
  assert.equal(t.command('status').active, true);
  Object.assign(t.player, { hp: 100, dead: false });
  t.addMonster(11, 11);
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
});

test('cannot start while dead, and a death that ends on another map reports the trip to town', async () => {
  const { combatPage } = await loadPage;
  const t = fixture(combatPage);
  assert.equal(t.command('start').active, true);
  assert.equal(t.command('status').sentToTown, false);
  Object.assign(t.player, { hp: 0, dead: true });
  t.step();
  // The load can start before the map changes. The session waits it out.
  t.game.loading = true;
  t.step();
  assert.equal(t.command('status').active, true);
  assert.match(t.command('status').message, /Đang tải bản đồ/);
  t.game.sceneId++;
  t.game.loading = false;
  t.step();
  const ended = t.command('status');
  assert.equal(ended.active, false);
  assert.equal(ended.sentToTown, true);
  assert.match(ended.message, /Đã về thành sau khi chết/);
  assert.match(t.startRevive().message, /Hãy hồi sinh nhân vật/);
});

test('a map change while alive is not a trip to town', async () => {
  const t = fixture((await loadPage).combatPage);
  assert.equal(t.command('start').active, true);
  t.game.sceneId++;
  t.step();
  const ended = t.command('status');
  assert.match(ended.message, /bản đồ đã thay đổi/);
  assert.equal(ended.sentToTown, false);
});

test('a host that keeps hidden pages at full speed can start training on a hidden page', async () => {
  const { combatPage } = await loadPage;
  const t = fixture(combatPage);
  t.dom.visibilityState = 'hidden';
  assert.match(t.command('start').message, /Hãy mở tab game/);
  assert.equal(t.startWith({ runsHidden: true }).active, true);
});

test('training can start and keep casting at low HP without auto-revive', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 13);
  t.player.hp = 39;
  assert.equal(t.command('start').active, true);
  t.step();
  t.player.hp = 1;
  t.step();
  assert.equal(t.command('status').active, true);
  assert.deepEqual(t.attempts, [[11, 1], [11, 3]]);
});

test('auto-revive leaves disabled or special prompts to the player, and waits out hidden ones', async () => {
  const { combatPage } = await loadPage;
  for (const [options, message] of [
    [{ disabled: true }, /Không còn Hoa Hồng\. Hãy hồi sinh tại đây/],
    [{ special: true }, /không hỗ trợ/],
    [{ hidden: true }, /Đang chờ bảng Hồi sinh/],
  ]) {
    const t = fixture(combatPage);
    const clicks = t.revivePrompt(options);
    t.startRevive();
    Object.assign(t.player, { hp: 0, dead: true });
    t.step();
    for (let i = 0; i < 5; i++) { t.saveProgress(); t.step(1000); }
    assert.equal(t.command('status').active, true);
    assert.match(t.command('status').message, message);
    assert.equal(clicks(), 0);
    Object.assign(t.player, { hp: 100, dead: false });
    t.addMonster(11, 11);
    t.step();
    assert.deepEqual(t.attempts, [[11, 1]]);
  }
});

test('a phó bản run presses the phó bản Hồi sinh once per death only when asked, and clears on after', async () => {
  const { combatPage } = await loadPage;
  const t = fixture(combatPage);
  t.addMonster(11, 13);
  assert.equal(t.startMap({}, undefined, null, false, false, true).active, true);
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
  const clicks = t.revivePrompt({ dungeon: true });
  Object.assign(t.player, { hp: 0, dead: true });
  t.step();
  t.step();
  assert.equal(clicks(), 1);
  assert.equal(clicks.town(), 0);
  assert.match(t.command('status').message, /Đang hồi sinh bằng Hoa Hồng/);
  Object.assign(t.player, { hp: 100, dead: false });
  t.step();
  assert.equal(t.command('status').active, true);
  assert.equal(t.attempts.at(-1)[0], 11, 'clears on from where the game stood the character up');
  Object.assign(t.player, { hp: 0, dead: true });
  t.step();
  assert.equal(clicks(), 2, 'a later death gets its own attempt');

  for (const [start, options, message] of [
    [t => t.startMap(), { dungeon: true }, /^Nhân vật đã chết\. Hãy hồi sinh tại đây/],
    [t => t.startMap({}, undefined, null, false, false, true), { dungeon: true, disabled: true }, /^Không còn Hoa Hồng\. Hãy hồi sinh tại đây/],
    [t => t.startMap({}, undefined, null, false, false, true), { dungeon: true, special: true }, /không hỗ trợ tự hồi sinh bằng Hoa Hồng/],
    [t => t.startRevive(), { dungeon: true }, /không hỗ trợ tự hồi sinh bằng Hoa Hồng/],
  ]) {
    const other = fixture(combatPage);
    const unclicked = other.revivePrompt(options);
    assert.equal(start(other).active, true);
    Object.assign(other.player, { hp: 0, dead: true });
    other.step();
    other.step();
    assert.match(other.command('status').message, message);
    assert.deepEqual([unclicked(), unclicked.town()], [0, 0]);
  }
});

test('auto-revive asks once per death, resumes inside the area, and walks back from outside it', async () => {
  const { combatPage } = await loadPage;
  for (const [outcome, resumes] of [['still dead', null], ['nearby', true], ['outside', null], ['new map', false]]) {
    const t = fixture(combatPage);
    const clicks = t.revivePrompt();
    t.startRevive();
    t.addMonster(11, 14);
    Object.assign(t.player, { hp: 0, dead: true });
    t.step();
    for (let i = 0; i < 5; i++) { t.saveProgress(); t.step(1000); }
    if (outcome === 'nearby') Object.assign(t.player, { hp: 100, dead: false, tx: 11 });
    if (outcome === 'outside') Object.assign(t.player, { hp: 100, dead: false, tx: 40 });
    if (outcome === 'new map') t.game.sceneId++;
    t.step();
    assert.equal(clicks(), 1, outcome);
    assert.equal(t.command('status').active, resumes !== false, outcome);
    assert.equal(t.attempts.length, resumes ? 1 : 0, outcome);
    if (outcome === 'outside') assert.deepEqual(t.routes.at(-1).slice(-2), [30, 10], 'walks back to the edge');
  }
});

test('choosing town or Stop while waiting prevents any automatic revive', async () => {
  const { combatPage } = await loadPage;
  const stopped = fixture(combatPage);
  stopped.startRevive();
  Object.assign(stopped.player, { hp: 0, dead: true });
  stopped.step();
  const unclicked = stopped.revivePrompt();
  stopped.command('stop');
  stopped.step();
  assert.equal(stopped.command('status').active, false);
  assert.equal(unclicked(), 0);

  // Về thành: the session waits for the game to move the character, then ends as a trip to town.
  const t = fixture(combatPage);
  t.startRevive();
  Object.assign(t.player, { hp: 0, dead: true });
  t.step();
  const clicks = t.revivePrompt();
  t.event('click', { isTrusted: true, button: 0, target: { closest: selector => selector.includes('button.pk-rv-here') ? null : {} } });
  for (let i = 0; i < 5; i++) { t.saveProgress(); t.step(1000); }
  assert.equal(clicks(), 0);
  assert.equal(t.command('status').active, true);
  assert.match(t.command('status').message, /Đang về thành/);
  t.game.sceneId++;
  t.step();
  assert.equal(t.command('status').sentToTown, true);
});

test('with the walk back on, a death that Hoa Hồng will not revive presses Về thành once', async () => {
  const { combatPage } = await loadPage;
  for (const [settings, options, message] of [
    [{ revive: false }, {}, null],
    [{ revive: true }, { disabled: true }, /^Không còn Hoa Hồng\. Đang về thành/],
  ]) {
    const t = fixture(combatPage);
    const clicks = t.revivePrompt(options);
    t.startWith({ range: 20, townOnDeath: true, ...settings });
    Object.assign(t.player, { hp: 0, dead: true });
    for (let i = 0; i < 5; i++) { t.saveProgress(); t.step(1000); }
    assert.equal(clicks(), 0);
    assert.equal(clicks.town(), 1, 'one Về thành per death');
    assert.match(t.command('status').message, message ?? /^Đang về thành/);
    t.game.sceneId++;
    t.step();
    assert.equal(t.command('status').sentToTown, true);
  }

  // Roses still come first.
  const roses = fixture(combatPage);
  const roseClicks = roses.revivePrompt();
  roses.startWith({ range: 20, revive: true, townOnDeath: true });
  Object.assign(roses.player, { hp: 0, dead: true });
  roses.step();
  assert.deepEqual([roseClicks(), roseClicks.town()], [1, 0]);
});

test('Về thành is left to the player in special modes, a relabelled or disabled button, or with the walk back off', async () => {
  const { combatPage } = await loadPage;
  for (const [settings, options, message] of [
    [{}, {}, /^Nhân vật đã chết\. Hãy hồi sinh tại đây/],
    [{ townOnDeath: true }, { special: true }, /không hỗ trợ tự về thành/],
    [{ townOnDeath: true }, { town: 'Hồi thành' }, /Không bấm được nút Về thành/],
    [{ townOnDeath: true }, { townDisabled: true }, /Không bấm được nút Về thành/],
  ]) {
    const t = fixture(combatPage);
    const clicks = t.revivePrompt(options);
    t.startWith({ range: 20, ...settings });
    Object.assign(t.player, { hp: 0, dead: true });
    for (let i = 0; i < 5; i++) { t.saveProgress(); t.step(1000); }
    assert.deepEqual([clicks(), clicks.town()], [0, 0]);
    assert.match(t.command('status').message, message);
  }
});

test('rotates available attack skills without waiting for damage and retains the current monster', async () => {
  const t = fixture((await loadPage).combatPage);
  const target = t.addMonster(11, 13);
  t.game.skillBar.bar[9] = { known: { def: { id: 10, mode: 1, range: 4 }, mpCost: 0, cdEnd: 0, sentAt: -300 } };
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

test('the rotation favors the attack cast longest ago, wherever it sits on the hotbar', async () => {
  const t = fixture((await loadPage).combatPage);
  t.game.skillBar.bar[9] = { known: { def: { id: 10, mode: 1, range: 2 }, mpCost: 0, cdEnd: 0, sentAt: -300 } };
  const monster = t.addMonster(11, 13);
  assert.equal(t.command('start').active, true);
  t.step();
  t.step();
  t.step(300);
  assert.deepEqual(t.attempts, [[11, 1], [11, 3], [11, 1]], 'slot 10 is out of reach');
  monster.tx = 12;
  t.step(300);
  t.step(300);
  t.step(300);
  assert.deepEqual(t.attempts.slice(3), [[11, 10], [11, 3], [11, 1]]);
});

test('with every attack ready and none cast yet, the rotation goes by hotbar slot, not skill ID', async () => {
  const t = fixture((await loadPage).combatPage);
  t.game.skillBar.bar[6] = { known: { def: { id: 20, mode: 1, range: 4 }, mpCost: 0, cdEnd: 0, sentAt: -300 } };
  t.game.skillBar.bar[8] = { known: { def: { id: 8, mode: 1, range: 4 }, mpCost: 0, cdEnd: 0, sentAt: -300 } };
  t.addMonster(11, 13);
  assert.equal(t.command('start').active, true);
  for (let i = 0; i < 4; i++) t.step();
  assert.deepEqual(t.attempts, [[11, 1], [11, 3], [11, 20], [11, 8]]);
});

// Slots 1, 3, and 10 are each cast once; 3 and 10 then cool down while slot 1 is sent again and
// gets the given answer. Once all three are ready, returns the attack sent next.
async function afterUnansweredCast(reply) {
  const t = fixture((await loadPage).combatPage);
  const later = [t.game.skillBar.bar[2].known, { def: { id: 10, mode: 1, range: 4 }, mpCost: 0, cdEnd: 0, sentAt: -300 }];
  t.game.skillBar.bar[9] = { known: later[1] };
  t.addMonster(11, 13);
  assert.equal(t.command('start').active, true);
  t.step();
  t.step();
  t.step();
  assert.deepEqual(t.attempts, [[11, 1], [11, 3], [11, 10]]);
  for (const known of later) known.cdEnd = t.game.nowMs + 400;
  t.answer = skill => skill.def.id === 1 ? reply : 'cast';
  t.step(300);
  assert.deepEqual(t.attempts.at(-1), [11, 1], 'slot 1 is sent again while the others cool down');
  t.answer = () => 'cast';
  t.step(300);
  return t.attempts.slice(4);
}

test('a skill the server refused keeps its turn ahead of skills accepted more recently', async () => {
  assert.deepEqual(await afterUnansweredCast('fail'), [[11, 1]]);
});

test('a send with no answer does not count as a cast either', async () => {
  assert.deepEqual(await afterUnansweredCast('none'), [[11, 1]]);
});

test('an accepted cast sends the skill behind the others, so the next ready one goes', async () => {
  assert.deepEqual(await afterUnansweredCast('cast'), [[11, 3]]);
});

test('fires a ready, affordable ranged attack instead of walking for the next short-range skill', async () => {
  const t = fixture((await loadPage).combatPage);
  t.game.skillBar.bar[2].known.def.range = 16;
  const monster = t.addMonster(11, 20);
  assert.equal(t.command('start').active, true);
  t.step();
  assert.deepEqual(t.attempts, [[11, 3]]);
  assert.deepEqual(t.routes, []);
  monster.tx = 13;
  t.step();
  assert.deepEqual(t.attempts, [[11, 3], [11, 1]], 'rotation continues after the ranged cast');
});

test('drops an active chase for an immediate shot, but not when all affordable attacks are cooling down', async () => {
  const t = fixture((await loadPage).combatPage);
  const chased = t.addMonster(11, 20);
  t.command('start');
  t.step();
  assert.equal(t.routes.length, 1);
  const nearby = t.addMonster(12, 12);
  t.game.skillBar.bar[0].known.cdEnd = 1300;
  t.game.skillBar.bar[2].known.mpCost = 101;
  t.step();
  assert.equal(t.scene.target, chased);
  assert.deepEqual(t.attempts, []);
  t.step(200);
  assert.equal(t.scene.target, nearby);
  assert.equal(t.halts, 1);
  assert.deepEqual(t.attempts, [[12, 1]]);
  assert.equal(t.routes.length, 1, 'no new walk is needed for the shot');
});

test('prefers an immediately hittable new target even if another is closer in tile distance', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 13, 13); // Four-tile skills cannot hit this diagonal.
  t.addMonster(12, 14);
  t.command('start');
  t.step();
  assert.deepEqual(t.attempts, [[12, 1]]);
  assert.deepEqual(t.routes, []);
});

test('uses the anchored square and walks to a tile inside skill range before casting', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(10, 31);
  t.addMonster(11, 30, 30);
  t.addMonster(12, 11, 10, { kind: 2 });
  t.command('start');
  t.step();
  t.step(160);
  assert.deepEqual(t.attempts, [], 'no cast is queued for the client to chase');
  assert.equal(t.routes.length, 1);
  assert.deepEqual(t.routes[0].slice(-2), [28, 28], 'stops a tile inside the 4-tile range');
  assert.match(t.command('status').message, /Đang tới gần/);
  t.walk();
  t.step();
  t.step();
  assert.deepEqual(t.attempts, [[11, 1], [11, 3]]);
  assert.equal(t.command('status').casts, 2);
});

test('a target that leaves the area mid-approach is dropped, never followed out', async () => {
  const t = fixture((await loadPage).combatPage);
  const runner = t.addMonster(11, 28);
  const other = t.addMonster(12, 10, 30);
  t.command('start');
  t.step();
  assert.deepEqual(t.routes[0].slice(-2), [25, 10]);
  t.walk(5);
  runner.tx = 31;
  t.step();
  assert.equal(t.routes.length, 2, 'switches straight to the next target inside the area');
  assert.deepEqual(t.routes[1].slice(0, 2), [15, 10]);
  assert.deepEqual(t.routes[1].slice(-2), [10, 27]);
  t.walk(2);
  other.ty = 31;
  t.step();
  assert.equal(t.halts, 1, 'halts when no target is left inside the area');
  assert.equal(t.player.moving, false);
  assert.deepEqual([t.player.tx, t.player.ty], [13, 12]);
  assert.match(t.command('status').message, /Đang chờ/);
  assert.deepEqual(t.attempts, []);
});

test('re-plans toward a target moving inside the area at most every 400 ms', async () => {
  const t = fixture((await loadPage).combatPage);
  const target = t.addMonster(11, 28);
  t.command('start');
  t.step();
  t.walk(2);
  target.tx = 26;
  t.step();
  assert.equal(t.routes.length, 1);
  t.step(400);
  assert.equal(t.routes.length, 2);
  assert.deepEqual(t.routes[1].slice(-2), [23, 10]);
  t.step(400);
  assert.equal(t.routes.length, 2, 'a target that stopped moving keeps the current route');
});

test('one-shot farming chains ready shots without a forced step and retries survivors after the grace window', async () => {
  const t = fixture((await loadPage).combatPage);
  const first = t.addMonster(11, 11);
  const second = t.addMonster(12, 12);
  assert.equal(t.startOneShot().active, true);
  t.step();
  assert.deepEqual(t.routes, [], 'a ready shot wins over walking');
  t.frame();
  assert.deepEqual(t.attempts, [[11, 1], [12, 3]]);
  assert.equal(first.hp, 100, 'did not wait for the first hit');
  assert.deepEqual(t.routes[0], [10, 10, 11, 10, 12, 10], 'starts walking when there is no fresh shot');
  second.dead = true;
  t.walk();
  t.step(1450);
  assert.equal(t.routes.length, 2, 'patrols while all living monsters are still skipped');
  t.walk(1);
  t.frame(40);
  assert.deepEqual(t.attempts, [[11, 1], [12, 3], [11, 1]], 'a surviving monster becomes eligible again');
});

test('Tinh Anh are monsters by default, and turning them off skips them in both modes', async () => {
  const { combatPage } = await loadPage;
  let t = fixture(combatPage);
  t.addMonster(11, 12, 10, { mobType: 2 });
  t.addMonster(12, 11, 10, { mobType: 5 });
  t.command('start');
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
  for (const mode of ['monsters', 'all']) {
    t = fixture(combatPage);
    t.addMonster(11, 12, 10, { mobType: 2 });
    t.command('start', 'trial', mode, undefined, 20, false, undefined, false, false);
    t.step();
    assert.deepEqual(t.attempts, [], mode);
  }
  assert.match(t.command('start', 'other', 'monsters', undefined, 20, false, undefined, false, 'yes').message, /Tinh Anh/);
});

test('training never targets a Chuột, but a mission for them and a map being cleared do', async () => {
  const { combatPage } = await loadPage;
  for (const targetMode of ['monsters', 'all', 'players']) {
    for (const oneShot of [false, true]) {
      const t = fixture(combatPage);
      t.addMonster(11, 11, 10, { cfgId: 5003, name: 'Chuột' });
      t.addMonster(12, 11, 10, { cfgId: 5003, name: 'Chuột'.normalize('NFD'), mobType: 2 });
      const monster = t.addMonster(13, 13, 10, { name: 'Sói' });
      assert.equal(t.startWith({ targetMode, range: 20, playerRange: 20, oneShot }).active, true);
      t.step();
      t.step(1500);
      assert.ok(t.attempts.length > 0, targetMode);
      monster.dead = true;
      t.step(1500);
      t.step(1500);
      assert.ok(t.attempts.every(([id]) => id === 13), `${targetMode}, oneShot ${oneShot}`);
    }
  }
  const mission = fixture(combatPage);
  mission.addMonster(11, 11, 10, { cfgId: 5003, name: 'Chuột' });
  mission.startWith({ targetMode: 'monsters', range: 20, quarry: { cfgId: 5003, name: 'Chuột' } });
  mission.step();
  assert.deepEqual(mission.attempts.map(([id]) => id), [11]);
  const clearing = fixture(combatPage);
  clearing.addMonster(11, 12, 10, { name: 'Chuột' });
  clearing.startMap();
  clearing.step();
  assert.deepEqual(clearing.attempts.map(([id]) => id), [11]);
});

test('a mission quarry is the only target, whatever its mobType', async () => {
  const { combatPage } = await loadPage;
  const t = fixture(combatPage);
  t.addMonster(11, 11, 10, { cfgId: 1840 });
  t.addMonster(12, 12, 10, { cfgId: 1830, mobType: 2 });
  const quarry = { cfgId: 1830, name: 'Thích Khách Tầm Thù' };
  assert.match(t.startWith({ targetMode: 'monsters', range: 20, quarry }).message, /Thích Khách Tầm Thù/);
  t.step();
  assert.deepEqual(t.attempts.map(([id]) => id), [12]);
  for (const settings of [
    { targetMode: 'all', range: 20, quarry }, { targetMode: 'monsters', wholeMap: true, quarry },
    { targetMode: 'monsters', range: 20, quarry: { cfgId: 0, name: 'x' } }, { targetMode: 'monsters', range: 20, quarry: { cfgId: 1830 } },
  ]) {
    assert.match(fixture(combatPage).startWith(settings).message, /quái nhiệm vụ không hợp lệ/);
  }
});

test('a Thích Khách prey is the only target, and no other player is fought back; deaths are counted', async () => {
  const { combatPage } = await loadPage;
  const t = fixture(combatPage);
  t.addMonster(11, 11);
  const other = t.addMonster(12, 12, 10, { kind: 1, name: 'Người Qua Đường' });
  t.addMonster(14, 14, 10, { kind: 1, name: 'Kẻ Thù' });
  const prey = { id: 14, name: 'Kẻ Thù' };
  assert.match(t.startWith({ targetMode: 'playersOnly', range: 20, prey }).message, /Kẻ Thù/);
  t.step();
  assert.deepEqual(t.attempts.map(([id]) => id), [14]);
  t.bus.emit('combat:swing', { attackerId: other.id, targetId: 3 });
  t.step(300);
  assert.ok(t.attempts.every(([id]) => id === 14), 'never fights back another player');
  assert.equal(t.command('status').deaths, 0);
  Object.assign(t.player, { hp: 0, dead: true });
  t.step();
  assert.equal(t.command('status').deaths, 1);
  for (const settings of [
    { targetMode: 'players', range: 20, prey }, { targetMode: 'playersOnly', wholeMap: true, prey },
    { targetMode: 'playersOnly', range: 20, prey: { id: 0, name: 'x' } }, { targetMode: 'playersOnly', range: 20, prey: { id: 14 } },
  ]) {
    assert.match(fixture(combatPage).startWith(settings).message, /mục tiêu Thích Khách không hợp lệ/);
  }
});

test('a Tinh Anh in reach takes over from nearer monsters and keeps every shot until it dies', async () => {
  const t = fixture((await loadPage).combatPage);
  const near = t.addMonster(11, 11);
  t.command('start');
  t.step();
  assert.equal(t.scene.target, near);
  const elite = t.addMonster(12, 13, 10, { mobType: 2 });
  t.addMonster(13, 10, 11);
  t.step(300);
  t.step(300);
  t.step(300);
  assert.deepEqual(t.attempts, [[11, 1], [12, 3], [12, 1], [12, 3]]);
  elite.dead = true;
  t.step(300);
  assert.notEqual(t.scene.target, elite);
  assert.equal(t.routes.length, 0, 'never walks to reach a Tinh Anh ahead of a normal target');
});

test('Liên trảm thứ 10 saves the 10th kill of a running streak for the toughest normal monster in reach', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11, 10, { hp: 100 });
  t.addMonster(12, 13, 10, { hp: 500 });
  t.addMonster(13, 18, 10, { hp: 9000 }); // Out of every skill's reach.
  t.addMonster(14, 12, 10, { hp: 5000, mobType: 2 });
  // HP the client shows multiplied, as for the target bar: 50 here is 1,000.
  t.addMonster(15, 10, 12, { hp: 50, cfgId: 7053 });
  t.scene.mobHpK = new Map([[7053, 20]]);
  t.streak(9);
  assert.equal(t.startWith({ targetMode: 'monsters', range: 20, tenthKill: true }).active, true);
  t.step();
  assert.deepEqual(t.attempts, [[15, 1]], 'not the nearer monster, the Tinh Anh, or the one out of reach');
  // Another monster that grows tougher doesn't pull the saved shot away while the count holds.
  t.scene.chars.get(11).hp = 5000;
  t.step(300);
  assert.deepEqual(t.attempts.at(-1), [15, 3]);
  t.streak(10);
  t.step(300);
  assert.equal(t.attempts.at(-1)[0], 14, 'the usual choice takes over after the 10th kill');
});

test('Liên trảm thứ 10 leaves the usual choice outside a running 9th kill, with the switch off, and on a player', async () => {
  const { combatPage } = await loadPage;
  for (const [count, running, tenthKill] of [[9, false, true], [8, true, true], [19, true, false]]) {
    const t = fixture(combatPage);
    t.addMonster(11, 11, 10, { hp: 100 });
    t.addMonster(12, 13, 10, { hp: 500 });
    t.streak(count, running);
    t.startWith({ targetMode: 'monsters', range: 20, tenthKill });
    t.step();
    assert.deepEqual(t.attempts, [[11, 1]], `count ${count}, running ${running}, switch ${tenthKill}`);
  }
  const t = fixture(combatPage);
  const rival = t.addMonster(11, 11, 10, { kind: 1, name: 'Đối Thủ' });
  t.streak(0);
  t.startWith({ targetMode: 'all', range: 20, tenthKill: true });
  t.step();
  assert.equal(t.scene.target, rival);
  t.addMonster(12, 13, 10, { hp: 500 });
  t.streak(9);
  t.step(300);
  assert.ok(t.attempts.every(([id]) => id === 11), 'a player being fought keeps every shot');
});

test('Liên trảm thứ 10 needs a boolean, monsters to fight, and a readable streak', async () => {
  const { combatPage } = await loadPage;
  let t = fixture(combatPage);
  t.streak(0);
  assert.match(t.startWith({ targetMode: 'monsters', range: 20, tenthKill: 'yes' }).message, /Liên trảm thứ 10 không hợp lệ/);
  assert.match(t.startWith({ targetMode: 'playersOnly', range: 20, tenthKill: true }).message, /chỉ dành cho quái/);
  t = fixture(combatPage);
  assert.match(t.startWith({ targetMode: 'monsters', range: 20, tenthKill: true }).message, /Chưa đọc được Liên trảm/);
  assert.equal(t.startWith({ targetMode: 'monsters', range: 20 }).active, true, 'off, the streak is never read');
});

test('one-shot farming keeps firing at a Tinh Anh in reach instead of skipping it after each shot', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  const elite = t.addMonster(12, 12, 10, { mobType: 2 });
  t.startOneShot();
  t.step();
  t.frame();
  assert.deepEqual(t.attempts, [[12, 1], [12, 3]], 'the follow-up shot goes to the same Tinh Anh');
  // With every attack cooling down, the gap still takes a short patrol step as before.
  t.step(300);
  t.frame();
  const later = t.attempts.slice(2).map(([id]) => id);
  assert.ok(later.length && later.every(id => id === 12), 'no 1.5 s skip hands the next shot to the normal monster');
  elite.dead = true;
  t.walk();
  t.arrive(t.player.tx);
  t.step(300);
  t.frame();
  assert.equal(t.attempts.at(-1)[0], 11, 'normal one-shot farming resumes once it dies');
});

test('one-shot farming lets H5 queue a safe shot during a typed patrol and resumes only after send', async () => {
  const t = fixture((await loadPage).combatPage);
  t.game.typedRoutes = t.game.trimPatrolCasts = true;
  const first = t.addMonster(11, 12);
  t.startOneShot();
  t.step();
  assert.deepEqual(t.routes[0], Int16Array.of(10, 10, 11, 10, 12, 10));
  t.addMonster(12, 12);
  t.frame();
  assert.deepEqual(t.attempts, [[11, 1], [12, 3]], 'requests the shot while still walking');
  assert.deepEqual(t.game.route, Int16Array.of(10, 10, 11, 10), 'H5 trims the rest of the walk');
  assert.equal(t.command('status').casts, 1, 'the second shot is still queued');
  t.frame();
  assert.equal(t.routes.length, 1, 'does not replace the route during a queued cast');
  t.walk();
  t.arrive(11);
  t.frame();
  assert.equal(t.command('status').casts, 2);
  assert.equal(first.hp, 100, 'did not wait for damage');
  assert.equal(t.routes.length, 2, 'resumes on the first frame after the cast is sent');
});

test('one-shot farming halts H5 turning a queued patrol shot into a chase and keeps training', async () => {
  const t = fixture((await loadPage).combatPage);
  t.game.trimPatrolCasts = true;
  t.addMonster(11, 12);
  t.startOneShot();
  t.step();
  t.addMonster(12, 12);
  t.frame();
  t.chase(Int16Array.of(10, 10, 9, 10));
  t.frame();
  assert.equal(t.halts, 1);
  const status = t.command('status');
  assert.equal(status.active, true);
  assert.match(status.events.at(-1).text, /đuổi theo một chiêu đang chờ/);
  assert.equal(status.events.at(-1).session, false);
  assert.deepEqual(t.attempts, [[11, 1], [12, 3]]);
});

test('one-shot farming does not walk or start the grace window until a queued cast is sent', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  t.addMonster(12, 12);
  t.game.holdCasts = true;
  t.startOneShot();
  t.step();
  t.step(1600);
  assert.deepEqual(t.attempts, [[11, 1]]);
  assert.deepEqual(t.routes, []);
  assert.equal(t.command('status').casts, 0);
  t.arrive(10);
  t.game.holdCasts = false;
  t.frame();
  assert.deepEqual(t.attempts, [[11, 1], [12, 3]], 'the grace window begins on send, not on queue');
  assert.equal(t.command('status').casts, 2);
  assert.deepEqual(t.routes[0], [10, 10, 11, 10, 12, 10]);
});

test('patrol frame checks respect cooldowns and Stop cancels pending frame checks', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 12);
  t.addMonster(12, 13);
  t.game.skillBar.bar[2].known.cdEnd = 1400;
  t.startOneShot();
  t.step();
  t.walk();
  t.frame();
  assert.deepEqual(t.attempts, [[11, 1]], 'neither skill is ready');
  t.walk();
  t.step(320);
  assert.equal(t.frameCount, 1, 'the next shot schedules a patrol check');
  t.command('stop');
  assert.equal(t.frameCount, 0);
  t.walk();
  t.frame();
  assert.deepEqual(t.attempts, [[11, 1], [12, 3]]);
});

test('one-shot farming patrols a loop inside the area and skips unsafe routes', async () => {
  const t = fixture((await loadPage).combatPage);
  const straight = t.game.findRoute;
  t.game.findRoute = (tx, ty) => tx === 13 && ty === 10 ? [10, 10, 14, 10, 13, 10] : straight(tx, ty);
  t.addMonster(11, 14, 10); // Just beyond training range, even when in skill range.
  t.startOneShot(3);
  const endpoints = [[13, 13], [10, 13], [7, 13], [7, 10], [7, 7], [10, 7], [13, 7], [13, 13]];
  for (const end of endpoints) {
    t.step();
    const route = t.routes.at(-1);
    assert.deepEqual([...route.slice(-2)], end);
    assert.ok(route.every(v => v >= 7 && v <= 13), 'every tile stays in the training square');
    t.walk();
  }
  assert.deepEqual(t.attempts, []);
  assert.equal(t.command('status').active, true);
});

const seeking = { targetMode: 'monsters', range: 6, oneShot: true, oneShotWalk: 'nearest' };

test('Tới quái gần nhất walks toward the nearest monster not yet hit after a shot, and shoots it on the way', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  t.addMonster(12, 9);
  const far = t.addMonster(13, 5);
  assert.equal(t.startWith(seeking).active, true);
  t.step();
  t.frame();
  assert.deepEqual(t.attempts, [[11, 3], [12, 1]], 'ready shots still come before walking');
  assert.deepEqual(t.routes, [[10, 10, 9, 10, 8, 10]], 'left toward the unhit monster, not right along the loop');
  assert.match(t.command('status').message, /Đang tới quái tiếp theo/);
  t.walk(1);
  t.step(320);
  assert.deepEqual(t.attempts.at(-1), [13, 3], 'shot once a skill is ready and it is in reach');
  assert.equal(far.hp, 100);
});

test('Tới quái gần nhất heads for an unhit monster already in reach while every skill cools down', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 7);
  const [a, , b] = t.game.skillBar.bar;
  a.known.cdEnd = b.known.cdEnd = 5000;
  t.startWith(seeking);
  t.step();
  assert.deepEqual(t.attempts, []);
  assert.deepEqual(t.routes, [[10, 10, 9, 10, 8, 10, 7, 10]]);
  t.walk(2);
  t.walk();
  t.step();
  assert.equal(t.routes.length, 1, 'waits once beside it');
  assert.match(t.command('status').message, /Đang chờ chiêu cho/);
});

test('Tới quái gần nhất casts a ready area skill that reaches the monster before the rest of the rotation', async () => {
  const { combatPage } = await loadPage;
  const firstShots = (settings, monster) => {
    const t = fixture(combatPage);
    t.addMonster(11, ...monster);
    t.addMonster(12, ...monster);
    t.game.skillBar.bar[0].known.def.range = 5;
    Object.assign(t.scene.grid, { w: 64, h: 64 });
    assert.equal(t.startWith({ ...seeking, ...settings }).active, true);
    t.step();
    return t.attempts;
  };
  assert.deepEqual(firstShots({ oneShotWalk: 'loop' }, [11, 10])[0], [11, 1], 'the loop goes by the rotation');
  assert.deepEqual(firstShots({}, [11, 10])[0], [11, 3]);
  assert.deepEqual(firstShots({}, [15, 10])[0], [11, 1], 'never waits for an area skill out of reach');
  assert.deepEqual(firstShots({ wholeMap: true }, [11, 10])[0], [11, 1], 'only in a training area');
});

test('Tới quái gần nhất walks the loop with no monster in the area', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 17); // Outside the training range.
  t.startWith(seeking);
  t.step();
  assert.deepEqual([...t.routes[0].slice(-2)], [16, 10]);
  assert.match(t.command('status').message, /Đang tuần quanh/);
  t.walk();
  t.addMonster(12, 10, 5);
  t.step();
  assert.deepEqual([...t.routes[1].slice(-2)], [10, 5], 'back to monsters as soon as the leg ends');
});

test('Tới quái gần nhất never leaves the area to reach a monster, and still shoots it in reach', async () => {
  const t = fixture((await loadPage).combatPage);
  const straight = t.game.findRoute;
  t.game.findRoute = (tx, ty) => tx === 5 ? [10, 10, 10, 17, 5, 10] : straight(tx, ty);
  const walled = t.addMonster(11, 5);
  t.startWith(seeking);
  t.step();
  assert.deepEqual(t.routes, [], 'the only route leaves the area');
  t.step();
  assert.deepEqual([...t.routes[0].slice(-2)], [16, 10], 'the loop takes over');
  walled.tx = 9;
  t.step();
  t.step();
  assert.deepEqual(t.attempts, [[11, 3]], 'skipped for walking only');
});

test('the walk between shots is the loop by default, needs one-shot farming, and must be a known choice', async () => {
  const { combatPage } = await loadPage;
  let t = fixture(combatPage);
  t.addMonster(11, 5);
  t.startOneShot();
  t.step();
  assert.deepEqual([...t.routes[0].slice(-2)], [16, 10], 'the current mode keeps its loop');
  t = fixture(combatPage);
  t.startWith({ ...seeking, oneShot: false });
  t.step();
  assert.deepEqual(t.routes, [], 'normal mode still waits');
  assert.match(fixture(combatPage).startWith({ ...seeking, oneShotWalk: 'yes' }).message, /Cách đi giữa các chiêu không hợp lệ/);
});

test('one-shot farming interrupts a patrol for a ready attack and resumes the same leg', async () => {
  const t = fixture((await loadPage).combatPage);
  const fresh = t.addMonster(11, 15);
  const [a, , b] = t.game.skillBar.bar;
  a.known.cdEnd = b.known.cdEnd = 1220;
  t.startOneShot();
  t.step();
  t.walk(1);
  t.step();
  assert.deepEqual(t.attempts, []);
  assert.equal(t.halts, 0, 'keeps walking while all skills cool down');
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
  assert.equal(t.halts, 1);
  assert.equal(t.player.tx, 11, 'does not finish the leg before casting');
  t.step();
  assert.equal(t.routes.length, 2);
  assert.deepEqual([...t.routes[1]], [11, 10, 12, 10, 13, 10]);
  assert.equal(fresh.hp, 100, 'does not wait for the hit to resume the walk');
  t.walk();
  t.step();
  assert.deepEqual([...t.routes[2].slice(-2)], [16, 10], 'continues the same leg when there is no shot');
});

test('one-shot farming waits only for the current step and rechecks cast range after stopping', async () => {
  const t = fixture((await loadPage).combatPage);
  t.game.haltHere = () => {
    t.game.route = t.player.path = [t.player.tx, t.player.ty, t.player.tx + 1, t.player.ty];
  };
  t.startOneShot();
  t.step();
  const monster = t.addMonster(11, 6);
  t.step();
  assert.deepEqual(t.attempts, [], 'does not queue a cast while finishing the current step');
  assert.deepEqual(t.game.route, [10, 10, 11, 10], 'cuts the rest of the patrol');
  t.walk();
  t.step();
  assert.deepEqual(t.attempts, [], 'rechecks if the target is still in range');
  monster.tx = 7;
  t.step();
  t.walk();
  // Let a fresh target come into range at the edge; halting can finish another step if needed.
  monster.tx = 13;
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
});

test('one-shot farming still interrupts the patrol to heal and yields to bạn tự di chuyển', async () => {
  const t = fixture((await loadPage).combatPage);
  t.equip(4, 52006);
  t.startOneShot();
  t.step();
  t.player.hp = 50;
  t.step();
  assert.equal(t.halts, 1);
  assert.deepEqual(t.attempts, [[0, 52006]]);
  t.step();
  assert.equal(t.routes.length, 2);
  t.bus.emit('self:walk', { tay: true });
  assert.match(t.command('status').message, /Tạm dừng: bạn tự di chuyển/);
});

test('one-shot farming is opt-in', async () => {
  const t = fixture((await loadPage).combatPage);
  assert.equal(t.command('start').active, true);
  t.step();
  assert.deepEqual(t.routes, [], 'normal mode does not patrol an empty area');
});

test('all-target one-shot farming does not skip or start a patrol after player attacks', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  t.addMonster(12, 12, 10, { kind: 1 });
  assert.equal(t.command('start', 'trial', 'all', null, 6, false, undefined, true).active, true);
  t.step();
  t.frame();
  t.step(320);
  assert.deepEqual(t.attempts, [[11, 1], [12, 3], [12, 1]], 'ordinary player targeting is retained');
  assert.deepEqual(t.routes, []);
});

test('player retaliation can cut the patrol short after a monster shot', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  t.addMonster(12, 12, 10, { kind: 1 });
  t.game.skillBar.bar[2].known.cdEnd = 1200;
  t.command('start', 'trial', 'all', null, 6, false, undefined, true);
  t.step();
  t.bus.emit('combat:hit', { attackerId: 12, targetId: 3 });
  t.step(160);
  t.step(320);
  assert.deepEqual(t.attempts, [[11, 1], [12, 3], [12, 1]]);
  assert.equal(t.routes.length, 1, 'the walk started in the cooldown gap');
  assert.equal(t.halts, 1, 'halted to retaliate');
  assert.match(t.command('status').message, /Đánh trả/);
});

test('one-shot farming can use a nearby tile when patrol waypoints are blocked', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  const straight = t.game.findRoute;
  t.game.findRoute = (tx, ty) => tx === 11 && ty === 10 ? straight(tx, ty) : null;
  t.startOneShot();
  t.step();
  t.step();
  assert.deepEqual([...t.routes[0]], [10, 10, 11, 10]);
});

test('a blocked patrol does not prevent the next shot', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  t.game.findRoute = () => null;
  t.startOneShot();
  t.step();
  assert.deepEqual(t.routes, []);
  t.addMonster(12, 12);
  t.frame();
  assert.deepEqual(t.attempts, [[11, 1], [12, 3]]);
});

test('skips a target whose only route leaves the area', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 28);
  t.addMonster(12, 10, 29);
  const straight = t.game.findRoute;
  t.game.findRoute = (tx, ty) => tx === 28 ? [10, 10, 20, 31, 25, 10] : straight(tx, ty);
  t.command('start');
  t.step();
  assert.deepEqual(t.routes, []);
  t.step();
  assert.deepEqual(t.routes[0].slice(-2), [10, 26]);
  assert.equal(t.command('status').active, true);
});

test('halts any route that would cross the boundary, including pickups and client approaches', async () => {
  const { combatPage } = await loadPage;
  let t = fixture(combatPage);
  t.addMonster(11, 12);
  t.drop(101, -1, 29, { route: [10, 10, 20, 36, 29, 10] });
  t.startLoot(lootSettings(['money']));
  t.step();
  assert.deepEqual([t.picks, t.halts, t.ground.want], [[101], 1, 0]);
  assert.deepEqual([t.player.tx, t.player.ty], [10, 10]);
  t.step();
  assert.equal(t.attempts.length, 1, 'fights on without retrying the drop');
  assert.deepEqual(t.picks, [101]);

  t = fixture(combatPage);
  t.addMonster(11, 13);
  t.game.typedRoutes = true;
  t.game.holdCasts = true;
  t.command('start');
  t.step();
  t.game.startRoute(t.game.findRoute(33, 10)); // H5 re-paths a queued cast toward its target.
  t.step();
  assert.equal(t.halts, 1);
  assert.equal(t.command('status').active, true);

  t = fixture(combatPage);
  delete t.game.haltHere;
  assert.match(t.command('start').message, /điều khiển chiến đấu/);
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

test('fights back against a player who attacks us in all-target mode', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(11, 11);
  const first = t.addMonster(20, 12, 10, { kind: 1, name: 'Ke Xau' });
  const second = t.addMonster(21, 12, 10, { kind: 1 });
  t.command('start', 'trial', 'all');
  t.step();
  assert.equal(t.scene.target, monster);
  t.bus.emit('combat:swing', { attackerId: 20, targetId: 3 });
  t.step();
  assert.equal(t.scene.target, first);
  assert.deepEqual(t.attempts.at(-1), [20, 3]);
  assert.match(t.command('status').message, /Đánh trả Ke Xau/);
  t.bus.emit('combat:hit', { attackerId: 21, targetId: 3, dmg: 5 });
  t.step(300);
  assert.equal(t.scene.target, first, 'keeps the first attacker while it is valid');
  first.dead = true;
  t.step(300);
  assert.equal(t.scene.target, monster, 'a later hit was not remembered');
  t.bus.emit('combat:hit', { attackerId: 21, targetId: 3, dmg: 5 });
  t.step(300);
  assert.equal(t.scene.target, second);
});

test('fights back as soon as a hit arrives, without waiting for the tick timer', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(11, 11);
  const attacker = t.addMonster(20, 12, 10, { kind: 1, name: 'Ke Xau' });
  t.command('start', 'trial', 'all');
  t.step();
  assert.equal(t.scene.target, monster);
  const tries = t.attempts.length;
  t.bus.emit('combat:swing', { attackerId: 20, targetId: 3 });
  t.bus.emit('combat:hit', { attackerId: 20, targetId: 3, dmg: 5 });
  assert.equal(t.scene.target, monster, 'never runs inside the client handler');
  await Promise.resolve();
  assert.equal(t.scene.target, attacker, 'retargeted with no timer tick');
  assert.deepEqual(t.attempts.slice(tries), [[20, 3]], 'one step for repeated hits');
  t.bus.emit('combat:hit', { attackerId: 20, targetId: 3, dmg: 5 });
  await Promise.resolve();
  assert.equal(t.attempts.length, tries + 1, 'a hit from the current aggressor adds no step');
});

test('all-target mode still approaches an aggressor over a monster it could hit immediately', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  const aggressor = t.addMonster(20, 20, 10, { kind: 1 });
  t.command('start', 'trial', 'all');
  t.bus.emit('combat:swing', { attackerId: 20, targetId: 3 });
  t.step();
  assert.equal(t.scene.target, aggressor);
  assert.equal(t.routes.length, 1);
  assert.deepEqual(t.attempts, []);
});

test('monster mode never fights back against players', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(11, 11);
  t.addMonster(20, 12, 10, { kind: 1 });
  t.command('start');
  t.step();
  t.bus.emit('combat:swing', { attackerId: 20, targetId: 3 });
  t.bus.emit('combat:hit', { attackerId: 20, targetId: 3, dmg: 5 });
  t.step(300);
  assert.equal(t.scene.target, monster);
  assert.ok(t.attempts.every(([target]) => target === 11));
});

test('ignores hits on others, monster attackers, and players we cannot or should not reach', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(10, 10);
  t.addMonster(12, 16, 10, { kind: 3, mobType: 2 }); // Out of reach, so Tinh Anh priority doesn't apply.
  t.addMonster(20, 12, 10, { kind: 1 });
  t.addMonster(21, 12, 10, { kind: 1, safe: true });
  t.addMonster(22, 40, 10, { kind: 1 });
  t.game.canAttack = actor => !actor.dead && !actor.safe;
  t.command('start', 'trial', 'all');
  t.step();
  for (const event of [{ attackerId: 20, targetId: 11 }, { attackerId: 12, targetId: 3 },
    { attackerId: 21, targetId: 3 }, { attackerId: 22, targetId: 3 }, { attackerId: 3, targetId: 3 }]) {
    t.bus.emit('combat:hit', event);
    t.step(300);
    assert.equal(t.scene.target, monster, JSON.stringify(event));
  }
  assert.equal(t.command('status').active, true);
});

// A party member (20), a guildmate (21), and a player from another guild (22).
function friendsAndRival(t) {
  const monster = t.addMonster(10, 10);
  const party = t.addMonster(20, 11, 10, { kind: 1 });
  const guildmate = t.addMonster(21, 11, 10, { kind: 1 });
  const rival = t.addMonster(22, 12, 10, { kind: 1, name: 'Bang Khac' });
  t.scene.pins.set('team', [3, 20]);
  t.game.guild.store.self = { id: 9, name: 'Thien Ha' };
  t.scene.guildTags.set(3, '[Bang hội]Thien Ha').set(21, '[Bang hội]Thien Ha').set(22, '[Bang hội]Dia Nguc');
  return { monster, party, guildmate, rival };
}

test('PK toàn thể targeting hits party members and guildmates by default', async () => {
  const t = fixture((await loadPage).combatPage);
  const { party, guildmate } = friendsAndRival(t);
  assert.equal(t.startWith({ targetMode: 'players', range: 6, playerRange: 15 }).active, true);
  t.step();
  assert.equal(t.scene.target, party, 'the nearest player, whoever they are');
  party.dead = true;
  t.step(300);
  assert.equal(t.scene.target, guildmate);
});

test('sparing a guild or party skips only those players, even when they attack', async () => {
  const { combatPage } = await loadPage;
  for (const [spare, kept, hit] of [['guild', 21, 20], ['party', 20, 21]]) {
    const t = fixture(combatPage);
    const { monster, rival, ...friends } = friendsAndRival(t);
    assert.equal(t.startWith({ targetMode: 'players', range: 6, playerRange: 15, spare }).active, true);
    t.step();
    const other = Object.values(friends).find(actor => actor.id === hit);
    assert.equal(t.scene.target, other, `${spare}: the other friend is fair game`);
    other.dead = true;
    t.step(300);
    assert.equal(t.scene.target, rival);
    rival.dead = true;
    t.step(300);
    assert.equal(t.scene.target, monster);
    t.bus.emit('combat:hit', { attackerId: kept, targetId: 3, dmg: 5 });
    t.step(300);
    assert.equal(t.scene.target, monster, `${spare}: does not fight back`);
    assert.ok(t.attempts.every(([target]) => target !== kept));
  }
});

test('combined spare rules skip guild, party, spouse and exact names, including when they attack', async () => {
  const t = fixture((await loadPage).combatPage);
  const { party, guildmate, rival } = friendsAndRival(t);
  const spouse = t.addMonster(23, 11, 10, { kind: 1 });
  const named = t.addMonster(24, 11, 10, { kind: 1, name: ' Tên Chính ' });
  rival.name = 'tên Chính';
  t.scene.pins.set('spouse', [spouse.id]);
  assert.equal(t.startWith({ targetMode: 'playersOnly', spare: {
    guild: true, party: true, spouse: true, names: ['  Tên Chính '],
  } }).active, true);
  t.step();
  assert.equal(t.scene.target, rival, 'spared names are exact and case sensitive');
  assert.ok(t.attempts.some(([target]) => target === rival.id));
  rival.dead = true;
  for (const actor of [party, guildmate, spouse, named]) {
    t.bus.emit('combat:hit', { attackerId: actor.id, targetId: 3, dmg: 5 });
    t.step(300);
    assert.match(t.command('status').message, /Đang chờ người chơi/);
  }
  assert.ok(t.attempts.every(([target]) => target === rival.id));
});

test('a player who joins the spared party or guild mid-fight stops being a target', async () => {
  for (const [spare, join] of [
    ['party', t => t.scene.pins.set('team', [3, 20])],
    ['guild', t => { t.game.guild.store.self = { id: 9, name: 'Thien Ha' }; t.scene.guildTags.set(20, '[Bang hội]Thien Ha'); }],
  ]) {
    const t = fixture((await loadPage).combatPage);
    const monster = t.addMonster(11, 11);
    const rival = t.addMonster(20, 12, 10, { kind: 1 });
    t.startWith({ targetMode: 'all', spare });
    t.bus.emit('combat:swing', { attackerId: 20, targetId: 3 });
    t.step();
    assert.equal(t.scene.target, rival);
    join(t);
    t.step(300);
    assert.equal(t.scene.target, monster, spare);
  }
});

test('sparing needs a readable list, and spares every player if it goes missing', async () => {
  const { combatPage } = await loadPage;
  for (const [flag, hide, message] of [
    ['party', t => t.scene.pins.delete('team'), /danh sách tổ đội/],
    ['guild', t => { t.game.guild.store.known = false; }, /danh sách bang hội/],
    ['guild', t => { delete t.scene.guildTags; }, /danh sách bang hội/],
    ['spouse', t => t.scene.pins.delete('spouse'), /thông tin phu thê/],
  ]) {
    const t = fixture(combatPage);
    t.scene.pins.set('spouse', []);
    hide(t);
    assert.match(t.startWith({ targetMode: 'players', range: 6, playerRange: 15, spare: { [flag]: true } }).message, message);
    assert.equal(t.startWith({ targetMode: 'all' }).active, true, 'Đánh tất cả does not need it');
  }
  for (const hide of [t => t.scene.pins.delete('team'), t => { delete t.game.guild; }, t => t.scene.pins.delete('spouse')]) {
    const t = fixture(combatPage);
    const monster = t.addMonster(11, 11);
    const rival = t.addMonster(20, 12, 10, { kind: 1 });
    t.scene.pins.set('spouse', []);
    assert.equal(t.startWith({ targetMode: 'all', spare: { guild: true, party: true, spouse: true } }).active, true);
    t.bus.emit('combat:swing', { attackerId: 20, targetId: 3 });
    t.step();
    assert.equal(t.scene.target, rival, 'readable empty lists are accepted');
    hide(t);
    t.step(300);
    assert.equal(t.scene.target, monster, 'one missing list is enough to drop a player');
  }
  assert.match(fixture(combatPage).startWith({ targetMode: 'all', spare: 'both' }).message, /chừa người chơi không hợp lệ/);
});

test('players-only mode fights only players and waits when none is left', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(10, 10);
  t.addMonster(11, 11, 10, { mobType: 2 });
  const far = t.addMonster(20, 13, 10, { kind: 1 });
  const near = t.addMonster(21, 12, 10, { kind: 1, name: 'Ke Thu' });
  assert.equal(t.startWith({ targetMode: 'playersOnly', range: 6 }).active, true);
  t.step();
  assert.equal(t.scene.target, near, 'the nearest player, over a nearer monster and a Tinh Anh in reach');
  assert.match(t.command('status').message, /Đang đánh Ke Thu/);
  near.dead = true;
  t.step(300);
  assert.equal(t.scene.target, far);
  far.dead = true;
  t.step(300);
  t.bus.emit('combat:hit', { attackerId: 10, targetId: 3, dmg: 5 });
  t.step(300);
  assert.match(t.command('status').message, /Đang chờ người chơi/);
  assert.equal(t.routes.length, 0);
  assert.ok(t.attempts.every(([target]) => target >= 20), 'never casts at a monster, even one that attacks');
});

test('players-only mode fights back an attacker and spares the chosen players', async () => {
  const t = fixture((await loadPage).combatPage);
  const { rival, party } = friendsAndRival(t);
  // Next to us, so the attacker's 0.35 weight beats the current target's 0.6 (see the PK order tests).
  const attacker = t.addMonster(23, 11, 11, { kind: 1 });
  assert.equal(t.startWith({ targetMode: 'playersOnly', range: 6, spare: 'party' }).active, true);
  t.step();
  t.bus.emit('combat:swing', { attackerId: 23, targetId: 3 });
  t.step(300);
  assert.equal(t.scene.target, attacker);
  attacker.dead = true;
  t.step(300);
  assert.notEqual(t.scene.target, party);
  assert.ok(t.attempts.every(([target]) => target !== party.id));
  assert.ok([rival.id, 21].includes(t.scene.target.id));
});

test('players-only mode refuses one-shot farming', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(21, 12, 10, { kind: 1 });
  assert.match(t.startWith({ targetMode: 'playersOnly', oneShot: true }).message, /Một chiêu một quái chỉ dành cho quái/);
});

test('players-first mode hits a player in the area before monsters and Tinh Anh', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(10, 10);
  t.addMonster(11, 11, 10, { mobType: 2 });
  const rival = t.addMonster(20, 12, 10, { kind: 1, name: 'Tranh Quai' });
  assert.equal(t.startPlayers().active, true);
  t.step();
  assert.equal(t.scene.target, rival);
  assert.deepEqual(t.attempts, [[20, 1]]);
  assert.match(t.command('status').message, /Đang đánh Tranh Quai/);
  t.step(300);
  assert.equal(t.scene.target, rival, 'keeps the player while it is valid');
  rival.dead = true;
  t.step(300);
  assert.notEqual(t.scene.target, rival);
  assert.equal(t.scene.target.kind, 3, 'goes back to monsters once the player falls');
  assert.ok([monster.id, 11].includes(t.scene.target.id));
});

test('players-first mode chases a player outside the training area but inside the player range, then walks back', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(11, 15);
  const rival = t.addMonster(20, 24, 10, { kind: 1, name: 'Keo Quai' });
  t.addMonster(21, 26, 10, { kind: 1 }); // 16 tiles away, past the player range.
  assert.equal(t.startPlayers(6, 15).active, true);
  t.step();
  assert.equal(t.scene.target, rival, 'outranks a monster in reach');
  assert.deepEqual(t.attempts, []);
  assert.equal(t.routes.at(-1).at(-2), 21, 'walks out until the player is in skill range');
  t.walk();
  t.step();
  assert.deepEqual(t.attempts, [[20, 1]]);
  assert.equal(t.command('status').active, true, 'standing past the training range is allowed');
  rival.dead = true;
  t.step(300);
  assert.equal(t.routes.length, 2);
  assert.deepEqual([...t.routes.at(-1)].slice(-2), [16, 10], 'stops at the first tile back inside');
  assert.match(t.command('status').message, /Đang quay về phạm vi luyện/);
  assert.equal(t.attempts.length, 1, 'the monster is not chased from outside');
  t.walk();
  t.step();
  assert.equal(t.scene.target, monster);
  assert.equal(t.attempts.at(-1)[0], 11);
});

test('players-first mode revives with Hoa Hồng outside the training area, then walks back', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(11, 15);
  const rival = t.addMonster(20, 24, 10, { kind: 1 });
  t.startPlayers(6, 15, true);
  t.step();
  t.walk();
  t.step();
  assert.deepEqual(t.attempts, [[20, 1]]);
  assert.equal(t.player.tx, 21);
  Object.assign(t.player, { hp: 0, dead: true });
  t.game.canAct = false;
  rival.dead = true;
  const clicks = t.revivePrompt();
  play(t, t.game.nowMs + 3000);
  assert.equal(clicks(), 1, 'one Hoa Hồng revive, at the death tile outside the training area');
  assert.equal(t.command('status').active, true);
  Object.assign(t.player, { hp: 100, dead: false });
  t.game.canAct = true;
  t.step();
  assert.equal(t.routes.length, 2);
  assert.deepEqual([...t.routes.at(-1)].slice(-2), [16, 10], 'walks back to the first tile inside');
  t.walk();
  t.step();
  assert.equal(t.scene.target, monster);
  assert.equal(t.attempts.at(-1)[0], 11);
});

test('players-first mode walks back after ending up past the player range edge', async () => {
  const t = fixture((await loadPage).combatPage);
  const rival = t.addMonster(20, 24, 10, { kind: 1 });
  t.startPlayers(6, 15);
  t.step();
  t.player.moving = false;
  t.game.route = t.player.path = null;
  t.player.tx = 26;
  rival.tx = 40;
  t.step();
  const status = t.command('status');
  assert.equal(status.active, true);
  assert.match(status.events.find(event => /ngoài phạm vi luyện/.test(event.text)).text, /26, 10/);
  assert.deepEqual(t.routes.at(-1).slice(-2), [16, 10], 'walks back to the training area edge');
  t.walk();
  t.step();
  assert.equal(t.command('status').active, true);
});

test('player range applies only to players-first mode and must cover the training range', async () => {
  const { combatPage } = await loadPage;
  let t = fixture(combatPage);
  assert.match(t.startPlayers(10, 9).message, /phạm vi người chơi/);
  t = fixture(combatPage);
  t.addMonster(20, 24, 10, { kind: 1 });
  assert.equal(t.command('start', 'trial', 'all', null, 6).active, true);
  t.step();
  assert.equal(t.scene.target, null, 'all-target mode keeps players to the training range');
});

test('players-first mode skips players the PK rules protect and still fights back first', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(11, 11);
  t.addMonster(20, 10, 10, { kind: 1, safe: true });
  const near = t.addMonster(21, 12, 10, { kind: 1 });
  const attacker = t.addMonster(22, 14, 10, { kind: 1 });
  t.game.canAttack = actor => !actor.dead && !actor.safe;
  t.command('start', 'trial', 'players', null, 6);
  t.step();
  assert.equal(t.scene.target, near, 'the protected player is skipped');
  t.bus.emit('combat:hit', { attackerId: 22, targetId: 3 });
  t.step(300);
  assert.equal(t.scene.target, attacker, 'an attacker outranks a closer player');
  attacker.dead = true;
  near.dead = true;
  t.step(300);
  assert.equal(t.scene.target, monster);
});

const peaceRefusal = { type: 7, text: 'Trạng thái hòa bình, không thể tấn công', srv: true };

test('a player the server refuses for Trạng thái hòa bình is skipped for 30 minutes', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(11, 11);
  const rival = t.addMonster(20, 12, 10, { kind: 1, name: 'Tranh Quai' });
  t.startWith({ targetMode: 'players', range: 6, playerRange: 15, leaseMs: 3_600_000 });
  t.step();
  assert.deepEqual(t.attempts, [[20, 1]]);
  t.bus.emit('notice', peaceRefusal);
  t.bus.emit('notice', peaceRefusal);
  await Promise.resolve();
  assert.equal(t.scene.target, monster, 'retargets right after the notice');
  const notes = t.command('status').events.filter(event => /hòa bình/.test(event.text));
  assert.equal(notes.map(({ text, count }) => `${text} x${count}`).join('\n'),
    'Tranh Quai đang ở Trạng thái hòa bình. Bỏ qua người này 30 phút. x1', 'a repeated notice adds nothing');
  t.step(30 * 60_000 - 1000);
  assert.equal(t.scene.target, monster, 'still skipped just before 30 minutes');
  t.step(1000);
  assert.equal(t.scene.target, rival, 'a target again after 30 minutes');
});

test('the Trạng thái hòa bình skip outlasts the session, and ends when that player attacks', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(11, 11);
  const rival = t.addMonster(20, 12, 10, { kind: 1 });
  t.startPlayers();
  t.step();
  t.bus.emit('notice', peaceRefusal);
  t.step();
  assert.equal(t.scene.target, monster);
  t.command('stop');
  t.startPlayers();
  t.step();
  assert.equal(t.scene.target, monster, 'a restart on the same page keeps the skip');
  t.bus.emit('combat:hit', { attackerId: 20, targetId: 3, dmg: 5 });
  t.step();
  assert.equal(t.scene.target, rival, 'attacking ended their Trạng thái hòa bình');
});

test('a Trạng thái hòa bình notice is blamed only on the one player just shot, and only from the server', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(11, 11);
  const first = t.addMonster(20, 12, 10, { kind: 1 });
  const second = t.addMonster(21, 12, 12, { kind: 1 });
  t.startWith({ targetMode: 'players', range: 6, playerRange: 15, leaseMs: 60_000 });
  t.step();
  assert.equal(t.scene.target, first);
  t.bus.emit('notice', { ...peaceRefusal, srv: false });
  t.bus.emit('notice', { ...peaceRefusal, text: 'Trạng thái bảo vệ không thể tấn công' });
  t.step();
  assert.equal(t.scene.target, first, 'a client notice or another text skips no one');
  first.dead = true;
  t.step(300);
  assert.equal(t.scene.target, second);
  first.dead = false;
  t.bus.emit('notice', peaceRefusal);
  t.step();
  assert.match(t.command('status').events.at(-1).text, /nhiều hơn một người/);
  t.step(5000);
  t.bus.emit('notice', peaceRefusal);
  t.step();
  assert.equal(t.scene.target, first, 'once the first shot has aged out, the second player is blamed');
  t.bus.emit('notice', peaceRefusal);
  t.step();
  assert.equal(t.scene.target, monster, 'then the first');
});

test('in a Liên Đấu 3vs3 match a Trạng thái hòa bình refusal skips that player for 5 s', async () => {
  const { combatPage } = await loadPage;
  for (const sceneId of [20215, 20222]) {
    const t = fixture(combatPage);
    t.game.sceneId = sceneId;
    const monster = t.addMonster(11, 11);
    const rival = t.addMonster(20, 12, 10, { kind: 1, name: 'Tranh Quai' });
    t.startWith({ targetMode: 'players', range: 6, playerRange: 15, leaseMs: 3_600_000 });
    t.step();
    assert.deepEqual(t.attempts, [[20, 1]]);
    t.bus.emit('notice', peaceRefusal);
    t.step();
    assert.equal(t.scene.target, monster, sceneId);
    assert.equal(t.command('status').events.filter(event => /hòa bình/.test(event.text)).map(event => event.text).join('\n'),
      'Tranh Quai đang ở Trạng thái hòa bình. Đánh người khác hoặc chờ 5 giây.', sceneId);
    t.step(5000 - 200);
    assert.equal(t.scene.target, monster, `${sceneId}: still skipped just before 5 s`);
    t.step(200);
    assert.equal(t.scene.target, rival, `${sceneId}: a target again after 5 s`);
  }
});

test('a Trạng thái hòa bình skip set before a match counts there only for 5 s after it was set', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(11, 11);
  const rival = t.addMonster(20, 12, 10, { kind: 1, name: 'Tranh Quai' });
  const settings = { targetMode: 'players', range: 6, playerRange: 15, leaseMs: 3_600_000 };
  t.startWith(settings);
  t.step();
  t.bus.emit('notice', peaceRefusal);
  t.step();
  assert.match(t.command('status').events.at(-1).text, /Bỏ qua người này 30 phút\.$/, 'off the arena, 30 minutes as before');
  t.command('stop');
  t.game.sceneId = 20222;
  t.startWith(settings);
  t.step();
  assert.equal(t.scene.target, monster, 'still skipped in the first 5 s');
  t.step(5000);
  assert.equal(t.scene.target, rival, 'then a target in the match');
});

test('in a match, players only fights another player while one is refused, else waits for them on the spot', async () => {
  const t = fixture((await loadPage).combatPage);
  Object.assign(t.scene.grid, { w: 64, h: 64 });
  t.game.sceneId = 20222;
  const rival = t.addMonster(20, 12, 10, { kind: 1, name: 'Tranh Quai' });
  const other = t.addMonster(21, 30, 30, { kind: 1, name: 'Nguoi Khac' });
  t.startWith({ targetMode: 'playersOnly', wholeMap: true, leaseMs: 3_600_000 });
  t.step();
  assert.equal(t.scene.target, rival);
  t.bus.emit('notice', peaceRefusal);
  t.step();
  assert.equal(t.scene.target, other, 'switches to the other player, though farther');
  other.dead = true;
  const routes = t.routes.length;
  t.walk();
  t.step(300);
  assert.equal(t.command('status').message, 'Đang chờ Tranh Quai hết Trạng thái hòa bình…');
  t.step(300);
  assert.equal(t.routes.length, routes, 'no hunt or sweep while waiting');
  assert.ok(t.attempts.every(([id], i) => id !== 20 || i === 0), 'no cast at the refused player');
  t.step(5000);
  assert.equal(t.scene.target, rival, 'fights them once the 5 s are up');
});

test('in a match, players only waits for a shield that ends within 10 s, and hunts past a longer one', async () => {
  const { combatPage } = await loadPage;
  for (const [left, waits] of [[8000, true], [60_000, false]]) {
    const t = fixture(combatPage);
    Object.assign(t.scene.grid, { w: 64, h: 64 });
    t.game.sceneId = 20215;
    t.addMonster(20, 12, 10, { kind: 1, name: 'Vua Hoi Sinh' });
    t.actorBuffs.set(20, [{ id: 80004, endAt: t.game.nowMs + left }]);
    t.startWith({ targetMode: 'playersOnly', wholeMap: true, leaseMs: 3_600_000 });
    t.step();
    t.step(300);
    const { message } = t.command('status');
    if (waits) {
      assert.equal(message, 'Đang chờ Vua Hoi Sinh hết Trạng thái hòa bình…');
      assert.equal(t.routes.length, 0, 'stands still');
    } else assert.notEqual(message, 'Đang chờ Vua Hoi Sinh hết Trạng thái hòa bình…', 'a long shield is left');
    assert.equal(t.attempts.length, 0, `${left}: never casts at the shielded player`);
  }
});

test('off the arena, a refused player is not waited for', async () => {
  const t = fixture((await loadPage).combatPage);
  Object.assign(t.scene.grid, { w: 64, h: 64 });
  t.addMonster(20, 12, 10, { kind: 1, name: 'Tranh Quai' });
  t.startWith({ targetMode: 'playersOnly', wholeMap: true, leaseMs: 3_600_000 });
  t.step();
  t.bus.emit('notice', peaceRefusal);
  t.step();
  t.step(300);
  assert.doesNotMatch(t.command('status').message, /Đang chờ/);
});

const shieldNotes = t => t.command('status').events.filter(event => /bảo vệ hoặc vô địch/.test(event.text));

test('a player holding a protection or invincibility buff is passed over for a farther one, with one note', async () => {
  const { combatPage } = await loadPage;
  for (const targetMode of ['players', 'playersOnly']) {
    const t = fixture(combatPage);
    t.addMonster(20, 11, 10, { kind: 1, name: 'Duoc Bao Ve' });
    const far = t.addMonster(21, 13, 10, { kind: 1 });
    t.shield(20, 4001);
    assert.equal(t.startWith({ targetMode, range: 6, playerRange: 15 }).active, true);
    t.step();
    t.step(300);
    t.step(300);
    assert.equal(t.scene.target, far, targetMode);
    assert.ok(t.attempts.every(([id]) => id !== 20), `${targetMode}: never casts at the shielded player`);
    assert.equal(shieldNotes(t).map(({ text, count }) => `${text} x${count}`).join('\n'),
      'Duoc Bao Ve đang được bảo vệ hoặc vô địch. Bỏ qua người này. x1', `${targetMode}: one note`);
  }
});

test('a target whose shield appears mid-fight is dropped on the next step, and is a target again once it ends', async () => {
  const t = fixture((await loadPage).combatPage);
  const rival = t.addMonster(20, 11, 10, { kind: 1, name: 'Doi Thu' });
  const other = t.addMonster(21, 13, 10, { kind: 1 });
  t.startWith({ targetMode: 'playersOnly', range: 6 });
  t.step();
  assert.equal(t.scene.target, rival);
  t.shield(20, 80001);
  t.step(300);
  assert.equal(t.scene.target, other, 'Trạng thái hòa bình drops the target');
  const tries = t.attempts.length;
  t.step(300);
  assert.ok(t.attempts.slice(tries).every(([id]) => id === 21));
  other.dead = true;
  t.actorBuffs.delete(20);
  t.step(300);
  assert.equal(t.scene.target, rival, 'the shield ending makes them a target again');
  t.shield(20, 4011);
  t.step(300);
  assert.equal(shieldNotes(t).at(-1).count, 2, 'a new shield gets its own note');
});

test('a shielded player who attacks us is not fought back', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(11, 11);
  t.addMonster(20, 12, 10, { kind: 1 });
  t.shield(20, 4004);
  t.command('start', 'trial', 'all');
  t.step();
  t.bus.emit('combat:swing', { attackerId: 20, targetId: 3 });
  t.step(300);
  t.bus.emit('combat:hit', { attackerId: 20, targetId: 3, dmg: 5 });
  t.step(300);
  assert.equal(t.scene.target, monster);
  assert.ok(t.attempts.every(([id]) => id === 11));
});

test('a buff store without per-actor buffs keeps today\'s targeting', async () => {
  const t = fixture((await loadPage).combatPage);
  const near = t.addMonster(20, 11, 10, { kind: 1 });
  t.addMonster(21, 13, 10, { kind: 1 });
  t.shield(20, 4001);
  delete t.buffs.holder;
  t.startWith({ targetMode: 'playersOnly', range: 6 });
  t.step();
  assert.equal(t.scene.target, near);
  assert.equal(shieldNotes(t).length, 0);
});

test('the Thích Khách prey is attacked even while shielded', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(14, 14, 10, { kind: 1, name: 'Kẻ Thù' });
  t.shield(14, 80001, 4001);
  t.startWith({ targetMode: 'playersOnly', range: 20, prey: { id: 14, name: 'Kẻ Thù' } });
  t.step();
  assert.deepEqual(t.attempts.map(([id]) => id), [14]);
  assert.equal(shieldNotes(t).length, 0);
});

// Euclidean tiles from a jump's landing to an actor, and the length of a jump's flight.
const tilesFrom = ([x, y], actor) => Math.hypot(x - actor.tx, y - actor.ty);

test('jumping to players flies inside the reach instead of walking, then fights and walks back', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(11, 15);
  const rival = t.addMonster(20, 24, 10, { kind: 1, name: 'Keo Quai' });
  assert.equal(t.startJumping().active, true);
  t.step();
  assert.deepEqual(t.jumps, [], 'waits until the server has seen the character stand still');
  t.step(300);
  assert.deepEqual(t.jumps, [[22, 10]], 'lands 2 tiles inside the 4-tile reach, not at its edge');
  assert.deepEqual(t.routes, [], 'does not walk');
  assert.equal(t.command('status').active, true, 'its own jump is not bạn tự di chuyển');
  assert.match(t.command('status').message, /Đang nhảy tới Keo Quai/);
  t.step(300);
  assert.deepEqual(t.attempts, [], 'nothing out of reach is cast in the air');
  t.step(300);
  t.game.jump.land();
  t.step();
  assert.deepEqual(t.attempts, [[20, 1]]);
  assert.deepEqual(t.jumps.at(-1), [23, 9], 'then jumps around the player, within the player range');
  assert.equal(t.command('status').active, true, 'landing past the training range is allowed');
  rival.dead = true;
  t.step(300);
  assert.equal(t.routes.length, 0, 'does not walk in the air');
  t.step(300);
  t.game.jump.land();
  t.step();
  assert.deepEqual([...t.routes.at(-1)].slice(-2), [16, 9], 'walks back to the first tile inside');
  t.walk();
  t.step();
  assert.equal(t.scene.target, monster);
  assert.deepEqual(t.jumps.length, 2, 'monsters are walked to');
});

test('jumping to players keeps jumping around a player in reach, casting in the air', async () => {
  const t = fixture((await loadPage).combatPage);
  const rival = t.addMonster(20, 12, 10, { kind: 1, name: 'Keo Quai' });
  t.startJumping();
  t.step();
  assert.deepEqual(t.attempts, [[20, 1]]);
  assert.deepEqual(t.jumps, [], 'waits until the server has seen the character stand still');
  t.step(300);
  assert.deepEqual(t.attempts.at(-1), [20, 3]);
  assert.deepEqual(t.jumps, [[11, 9]], 'right after the cast, inside 2 tiles of the player');
  assert.equal(t.command('status').active, true);
  t.step(300);
  assert.deepEqual(t.attempts.at(-1), [20, 1], 'a ready skill fires in the air');
  assert.equal(t.jumps.length, 1);
  t.step(300);
  t.game.jump.land();
  t.frame();
  assert.equal(t.jumps.length, 2, 'jumps again on the landing frame, like holding Shift+click');
  assert.deepEqual(t.jumps[1], [11, 11], 'to another tile, not back where it took off');
  assert.ok(tilesFrom(t.jumps[1], rival) <= 2);
  t.step(500);
  t.game.jump.land();
  t.step();
  assert.equal(t.jumps.length, 3, 'with or without a ready skill');
  t.saveProgress();
  t.step(500);
  t.game.jump.land();
  t.game.jump.state.pp = 20;
  t.step();
  assert.equal(t.jumps.length, 4, 'spends Thể lực down to the last jump');
  t.step(500);
  t.game.jump.land();
  const casts = t.attempts.length;
  play(t, t.game.nowMs + 1000);
  assert.equal(t.jumps.length, 4, 'fights from the ground once Thể lực runs out');
  assert.ok(t.attempts.length > casts, 'keeps casting from the ground');
  t.game.jump.state.pp = 100;
  t.step();
  assert.equal(t.jumps.length, 5, 'jumps again on the step after Thể lực is back');
  assert.ok(tilesFrom(t.jumps[4], rival) <= 2);
});

test('jumping to players picks at random among hops of at most 6 tiles around the player', async () => {
  const page = (await loadPage).combatPage;
  const landing = random => {
    const t = fixture(page);
    const rival = t.addMonster(20, 12, 10, { kind: 1 });
    t.game.skillBar.bar[0].known.def.range = 10;
    t.game.skillBar.bar[2].known.def.range = 10;
    t.random = () => random;
    t.startJumping();
    t.step(400);
    assert.equal(t.jumps.length, 1);
    const [x, y] = t.jumps[0];
    assert.ok(tilesFrom([x, y], rival) <= 8, 'inside 8 tiles of the player');
    assert.ok(Math.hypot(x - 10, y - 10) <= 6, 'a short hop, though the circle has room for a longer one');
    return [x, y];
  };
  assert.deepEqual(landing(0.999), [16, 10], 'the last of the hops');
  assert.notDeepEqual(landing(0), landing(0.999));
});

test('jumping to players rules out a landing a wall would shorten', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(20, 12, 10, { kind: 1 });
  const { preview } = t.game.jump;
  t.game.jump.preview = function (tx, ty, out) {
    preview.call(this, tx, ty, out);
    if (tx === 11 && ty === 9) out.x = 10;
    return out;
  };
  t.startJumping();
  t.step(400);
  assert.deepEqual(t.jumps, [[11, 11]], 'the first hop hits a wall, so the next one goes');
});

test('jumping to players hops between tiles next to the player with a melee bar', async () => {
  const t = fixture((await loadPage).combatPage);
  const rival = t.addMonster(20, 11, 10, { kind: 1 });
  t.game.skillBar.bar[0].known.def.range = 2;
  t.game.skillBar.bar[2].known.def.range = 2;
  t.startJumping();
  t.step(400);
  for (let i = 1; i <= 3; i++) {
    assert.equal(t.jumps.length, i);
    assert.equal(tilesFrom(t.jumps.at(-1), rival), 1, 'lands a tile from the player');
    t.step(500);
    t.game.jump.land();
    t.step();
  }
  assert.deepEqual(t.jumps.slice(0, 3), [[11, 9], [11, 11], [10, 10]]);
});

test('Lùi giữ tầm backs off to the second-longest affordable attack, rounding inside its reach', async () => {
  const t = fixture((await loadPage).combatPage);
  const rival = t.addMonster(20, 13, 13, { kind: 1 });
  t.game.skillBar.bar[0].known.def.range = 8;
  t.game.skillBar.bar[2].known.def.range = 10;
  t.equip(5, 6, { def: { id: 6, mode: 1, range: 12 }, mpCost: 1000 });
  t.startWith({ targetMode: 'playersOnly', range: 20, jumpToPlayers: true, pkJumpStyle: 'retreat' });
  t.step(400);
  assert.deepEqual(t.jumps, [[7, 8]], 'backs away rather than rounding out of reach at [7, 7]');
  assert.ok(tilesFrom(t.jumps[0], rival) <= 8 && tilesFrom(t.jumps[0], rival) > 7.5);
});

test('Lùi giữ tầm approaches targets outside its reach and caps its retreat at 20 tiles', async () => {
  const page = (await loadPage).combatPage;
  for (const [x, ranges, landing] of [[25, [8, 10], [17, 10]], [22, [24, 28], [2, 10]]]) {
    const t = fixture(page);
    t.addMonster(20, x, 10, { kind: 1 });
    t.game.skillBar.bar[0].known.def.range = ranges[0];
    t.game.skillBar.bar[2].known.def.range = ranges[1];
    t.startWith({ targetMode: 'playersOnly', range: 30, jumpToPlayers: true, pkJumpStyle: 'retreat' });
    t.step(400);
    assert.deepEqual(t.jumps, [landing]);
  }
});

test('Lùi giữ tầm falls back to Quanh mục tiêu with fewer than two affordable ranged attacks', async () => {
  const page = (await loadPage).combatPage;
  const firstLanding = pkJumpStyle => {
    const t = fixture(page);
    t.addMonster(20, 11, 10, { kind: 1 });
    t.game.skillBar.bar[0].known.def.range = 2;
    t.game.skillBar.bar[2].known.def.range = 10;
    t.startWith({ targetMode: 'playersOnly', range: 20, jumpToPlayers: true, pkJumpStyle });
    t.step(400);
    return t.jumps;
  };
  assert.deepEqual(firstLanding(), [[11, 9]]);
  assert.deepEqual(firstLanding('retreat'), firstLanding('around'));
});

test('Lùi giữ tầm respects the area, wall preview, stamina and jumping permit', async () => {
  const page = (await loadPage).combatPage;
  for (const block of ['area', 'wall', 'stamina', 'permit']) {
    const t = fixture(page);
    t.addMonster(20, 13, 10, { kind: 1 });
    t.game.skillBar.bar[0].known.def.range = 8;
    t.game.skillBar.bar[2].known.def.range = 10;
    if (block === 'wall') t.game.jump.preview = () => ({ ok: true, x: 9, y: 10 });
    if (block === 'stamina') t.game.jump.state.pp = 19;
    if (block === 'permit') t.game.jump.state.permit = false;
    t.startWith({ targetMode: 'playersOnly', range: block === 'area' ? 4 : 20, jumpToPlayers: true, pkJumpStyle: 'retreat' });
    t.step(400);
    if (block === 'area') {
      assert.equal(t.jumps.length, 1, 'hops around instead of backing off past the area');
      assert.ok(t.jumps[0].every(tile => Math.abs(tile - 10) <= 4), 'inside the area');
    } else if (block === 'wall') {
      assert.deepEqual(t.jumps, [[9, 10]], 'only the tile the wall lets it land on');
    } else assert.deepEqual(t.jumps, [], block);
  }
});

test('jumping to players retries a refused jump, and pauses for 1 s after three in a row', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(20, 12, 10, { kind: 1 });
  t.startJumping();
  t.step(400);
  assert.equal(t.jumps.length, 1);
  for (let refusals = 1; refusals <= 3; refusals++) {
    t.game.jump.land(true);
    t.saveProgress();
    t.step();
    assert.equal(t.jumps.length, refusals, 'waits for the server after a refusal');
    t.step(300);
    if (refusals < 3) assert.equal(t.jumps.length, refusals + 1, 'then tries again');
  }
  assert.equal(t.jumps.length, 3);
  t.step(600);
  assert.equal(t.jumps.length, 3, 'no jumps for 1 s');
  t.step(100);
  assert.equal(t.jumps.length, 4);
  t.game.jump.state.pp = 100;
  t.step(500);
  t.game.jump.land();
  t.step();
  assert.equal(t.jumps.length, 5, 'a landed jump clears the count');
});

test('jumping to players keeps jumping with drops in sight, and picks them up once the fight is over', async () => {
  const t = fixture((await loadPage).combatPage);
  const rival = t.addMonster(20, 12, 10, { kind: 1 });
  t.startWith({ targetMode: 'players', range: 6, playerRange: 15, jumpToPlayers: true, loot: lootSettings(['money']) });
  t.step();
  t.drop(101, -1, 8);
  t.step(300);
  assert.equal(t.jumps.length, 1, 'a drop in sight does not keep the character on the ground');
  assert.deepEqual(t.picks, []);
  t.step(500);
  t.game.jump.land();
  rival.dead = true;
  t.step();
  assert.deepEqual(t.picks, [101]);
  assert.equal(t.jumps.length, 1);
});

test('jumping to players walks without Thể lực, halts that walk to jump once it can, and walks after three refused jumps', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(20, 24, 10, { kind: 1 });
  t.game.jump.state.pp = 10;
  t.startJumping();
  t.step(400);
  assert.equal(t.routes.length, 1, 'walks while a jump costs more than it has');
  assert.deepEqual(t.jumps, []);
  t.game.jump.state.pp = 100;
  t.step();
  assert.equal(t.halts, 1, 'stops the walk first');
  t.step();
  assert.deepEqual(t.jumps, []);
  t.step(300);
  assert.deepEqual(t.jumps, [[22, 10]]);
  for (let refusals = 1; refusals <= 2; refusals++) {
    t.game.jump.land(true);
    t.saveProgress();
    t.step();
    assert.equal(t.routes.length, 1, 'does not walk after a refused jump');
    assert.equal(t.jumps.length, refusals, 'waits for the server after a refusal');
    t.step(300);
    assert.equal(t.jumps.length, refusals + 1, 'then jumps again');
  }
  t.game.jump.land(true);
  t.step();
  assert.equal(t.routes.length, 2, 'walks after the third refusal in a row');
  t.step(500);
  assert.equal(t.jumps.length, 3, 'does not retry the jump right away');
  assert.equal(t.command('status').active, true);
});

test('jumping to players jumps to a player out of reach, landing 2 tiles inside the reach', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(20, 14, 12, { kind: 1 });
  t.startJumping();
  t.step(400);
  assert.deepEqual(t.jumps, [[12, 11]], 'not at the edge of the reach, [11, 11]');
  assert.deepEqual(t.routes, []);
});

test('jumping to players never jumps at a monster', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 12);
  t.addMonster(12, 16);
  t.startJumping();
  t.step(400);
  t.step(300);
  assert.deepEqual(t.attempts.map(([id]) => id), [11, 11]);
  assert.deepEqual(t.jumps, [], 'not around a monster in reach');
  t.scene.chars.get(11).dead = true;
  t.step(300);
  assert.equal(t.routes.length, 1, 'walks to a monster out of reach');
  assert.deepEqual(t.jumps, []);
});

test('jumping to players waits out a jump that never lands and yields to a jump it did not send', async () => {
  const { combatPage } = await loadPage;
  let t = fixture(combatPage);
  t.addMonster(20, 24, 10, { kind: 1 });
  t.startJumping();
  t.step(400);
  assert.equal(t.jumps.length, 1);
  play(t, t.game.nowMs + 4500);
  assert.equal(t.command('status').active, true, 'a long flight is still in the air');
  play(t, t.game.nowMs + 1000);
  let status = t.command('status');
  assert.equal(status.active, true);
  assert.match(status.events.at(-1).text, /nhảy chưa đáp sau 5 giây/);
  t.game.jump.land();
  t.step();
  t.step(400);
  status = t.command('status');
  assert.equal(status.active, true);
  assert.equal(t.jumps.length, 1, 'walks instead of jumping for a while');

  t = fixture(combatPage);
  t.addMonster(20, 24, 10, { kind: 1 });
  t.startJumping();
  t.bus.emit('self:jump', { tx: 12, ty: 12, tay: true });
  assert.match(t.command('status').message, /Tạm dừng: bạn tự nhảy/);
});

test('jumping to players needs the client jump controls, and monster training never jumps', async () => {
  const { combatPage } = await loadPage;
  let t = fixture(combatPage);
  delete t.game.jump;
  assert.match(t.startJumping().message, /không cho nhảy/);
  t = fixture(combatPage);
  delete t.game.jump;
  t.addMonster(11, 15);
  assert.equal(t.startJumping('monsters').active, true);
  t.step(400);
  assert.equal(t.routes.length, 1, 'walks to monsters');
  t = fixture(combatPage);
  t.addMonster(20, 24, 10, { kind: 1 });
  t.startPlayers();
  t.step(400);
  assert.deepEqual(t.jumps, [], 'off by default');
  assert.equal(t.routes.length, 1);
});

test('training range defaults to 20 tiles and bounds targets and non-pickup movement', async () => {
  const { combatPage } = await loadPage;
  let t = fixture(combatPage);
  t.addMonster(11, 35);
  t.command('start');
  t.step();
  assert.deepEqual(t.attempts, [], 'a monster 25 tiles away is outside the default area');

  t = fixture(combatPage);
  t.addMonster(11, 16);
  t.command('start', 'trial', 'monsters', lootSettings(['money']), 5);
  t.step();
  assert.deepEqual(t.attempts, [], 'enabling pickup does not widen the target area');
  t.player.tx = 16;
  t.step();
  assert.equal(t.command('status').active, true);
  assert.deepEqual(t.routes.at(-1).slice(-2), [15, 10], 'walks back when outside the combat area without a pickup');

  t = fixture(combatPage);
  t.addMonster(11, 35);
  t.command('start', 'trial', 'monsters', null, 30);
  t.step();
  assert.deepEqual(t.routes[0].slice(-2), [32, 10]);
  t.walk();
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);

  for (const range of [0, 101, 2.5, '20', null]) {
    assert.match(fixture(combatPage).command('start', 'trial', 'monsters', null, range).message, /phạm vi từ 1 đến 100/, String(range));
  }
});

test('blocks invalid modes rather than silently broadening targeting', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  assert.match(t.command('start', 'trial', 'bad-value').message, /chọn mục tiêu/);
  t.step();
  assert.deepEqual(t.attempts, []);
});

test('obeys cooldown, action lock and MP; never tries quick items or unlisted support skills', async () => {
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
  play(t, 22000);
  assert.match(t.command('status').message, /Đang chờ hồi MP/);
  assert.equal(t.command('status').active, true);
  assert.equal(t.attempts.length, 1);
  t.game.skills.model.mp = 1;
  t.step();
  assert.equal(t.attempts.length, 2);
});

function play(t, until) {
  while (t.game.nowMs < until) { t.step(500); t.saveProgress(); }
}
const castsOf = (t, id) => t.attempts.filter(([, skill]) => skill === id).length;

test('keeps listed buffs up on self and recasts only when they are about to expire', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  t.buffDurations.set(52008, 58000).set(52009, 55000);
  t.equip(6, 52008);
  t.equip(7, 52009);
  t.setBuff(52009, 30000);
  t.command('start');
  t.step();
  assert.deepEqual(t.attempts, [[0, 52008]]);
  t.step();
  t.step();
  assert.deepEqual(t.attempts.slice(1), [[11, 1], [11, 3]]);
  t.event('keydown', { isTrusted: true, code: 'Digit7' });
  play(t, 20000);
  assert.ok(!t.command('status').events.some(event => /Paused/.test(event.text)), 'pressing a support key is not a bạn tự đánh');
  assert.deepEqual([castsOf(t, 52008), castsOf(t, 52009)], [1, 0]);
  play(t, 30000);
  assert.deepEqual([castsOf(t, 52008), castsOf(t, 52009)], [1, 1]);
  play(t, 60000);
  assert.deepEqual([castsOf(t, 52008), castsOf(t, 52009)], [2, 1]);
  assert.equal(t.command('status').active, true);
});

test('heals on self below 80% HP before attacking, then waits for HP to update', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  const single = t.equip(8, 52006);
  t.equip(9, 52007);
  t.player.hp = 85;
  t.command('start');
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
  t.player.hp = 70;
  t.step();
  assert.deepEqual(t.attempts.at(-1), [0, 52006]);
  single.cdEnd = t.game.nowMs + 5000;
  t.step();
  assert.deepEqual(t.attempts.at(-1), [11, 3]);
  t.step(1000);
  t.saveProgress();
  assert.deepEqual(t.attempts.at(-1), [0, 52007]);
  t.player.hp = 100;
  t.step(1000);
  assert.deepEqual(t.attempts.at(-1), [11, 1]);
  assert.equal(t.command('status').casts, 5);
});

test('retries a cast buff that never appears later, backing off, instead of paying for it every cooldown', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  t.equip(6, 58001);
  t.command('start');
  t.step();
  assert.deepEqual(t.attempts, [[0, 58001]]);
  play(t, 7000);
  const status = t.command('status');
  assert.equal(status.active, true);
  assert.match(status.events.at(-1).text, /Skill 58001 chưa có hiệu lực\. Thử lại sau 10 giây/);
  assert.equal(castsOf(t, 58001), 1);
  assert.ok(castsOf(t, 1) + castsOf(t, 3) > 0, 'keeps attacking meanwhile');
  play(t, 17000);
  assert.equal(castsOf(t, 58001), 2, 'tries again after 10 s');
  t.buffDurations.set(58001, 60000);
  play(t, 85000);
  assert.equal(castsOf(t, 58001), 3, 'then after a minute, and it applies');
  play(t, 142000);
  assert.equal(castsOf(t, 58001), 4, 'a buff that applied is recast before it runs out');
});

test('waits a short gap after the last cast before casting a buff', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  t.command('start');
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
  t.equip(6, 58001);
  t.buffDurations.set(58001, 60000);
  t.step();
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]], 'attacks hold while the buff waits');
  t.step(1000);
  assert.deepEqual(t.attempts.at(-1), [0, 58001]);
});

test('requires the client buff state for this character', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  t.buffs.selfId = 4;
  assert.match(t.command('start').message, /điều khiển chiến đấu/);
  t.buffs.selfId = 3;
  t.command('start');
  t.step();
  t.game.buffStore = { selfId: 3, own: [] };
  t.step();
  assert.match(t.command('status').message, /Game hoặc bản đồ đã thay đổi/);
});

test('allows an unknown live build but not alongside the built-in mode', async () => {
  const { combatPage } = await loadPage;
  const t = fixture(combatPage, 'https://h5.mongchiton.vn');
  t.game.auto.state.isStart = true;
  assert.match(t.command('start').message, /Tự Đánh của game/);
  t.game.auto.state.isStart = false;
  assert.equal(t.command('start').active, true);
});

test('bag and profile shortcuts, UI clicks, and chat typing do not interrupt training', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 12);
  t.command('start');
  t.step();
  for (const code of ['KeyB', 'KeyC', 'KeyM', 'Escape', 'Digit2', 'Digit9']) t.event('keydown', { isTrusted: true, code });
  t.event('keydown', { isTrusted: true, code: 'Digit1', ctrlKey: true });
  t.event('keydown', { isTrusted: false, code: 'Digit1' });
  t.event('click', { isTrusted: true, button: 0, target: { closest: () => null } });
  t.dom.activeElement = { closest: () => ({}) };
  t.event('keydown', { isTrusted: true, code: 'Digit1' });
  t.event('keydown', { isTrusted: true, code: 'ArrowLeft' });
  t.step();
  assert.equal(t.command('status').active, true);
  assert.equal(t.attempts.length, 2);
});

test('both training modes keep casting with a pop-up open and wait if the game blocks actions', async () => {
  const { combatPage } = await loadPage;
  for (const oneShot of [false, true]) {
    const t = fixture(combatPage);
    t.addMonster(11, 12);
    t.addMonster(12, 13);
    const open = new Set(['.cp-char', '.skill-panel']);
    t.dom.querySelectorAll = selector => selector.split(', ').filter(part => open.has(part))
      .map(() => ({ getClientRects: () => [{}] }));
    assert.equal((oneShot ? t.startOneShot() : t.command('start')).active, true);
    t.step();
    assert.equal(t.attempts.length, 1);
    open.add('.it-prompt');
    t.game.canAct = false;
    t.step();
    assert.equal(t.command('status').active, true);
    assert.equal(t.attempts.length, 1);
    t.game.canAct = true;
    t.step();
    assert.equal(t.command('status').active, true);
    assert.equal(t.attempts.length, 2, 'casts again even though the pop-up is still open');
  }
});

test('a pop-up stops training with the x2 pill on and says so, but not once the pill is turned off', async () => {
  for (const off of [false, true]) {
    const t = fixture((await loadPage).combatPage);
    t.addMonster(11, 12);
    assert.equal(t.startWith({ expPill: true }).active, true);
    if (off) t.win[Symbol.for('auto-mct.combat-run')].expOff();
    t.dom.querySelectorAll = selector => (selector.includes('.it-prompt') ? [{ getClientRects: () => [{}] }] : []);
    t.step();
    assert.equal(t.command('status').active, off);
    assert.equal(t.command('status').promptStopped, off ? undefined : true);
  }
});

test('an open confirmation still blocks starting a new session and automatic revival', async () => {
  const t = fixture((await loadPage).combatPage);
  const reviveClicks = t.revivePrompt();
  const findRevive = t.dom.querySelectorAll;
  let popup = true;
  t.dom.querySelectorAll = selector => popup && selector.includes('.it-prompt')
    ? [{ getClientRects: () => [{}] }] : findRevive(selector);
  assert.match(t.startRevive().message, /hộp thoại/);
  popup = false;
  assert.equal(t.startRevive().active, true);
  popup = true;
  t.player.dead = true;
  t.step();
  assert.equal(t.command('status').active, true);
  assert.match(t.command('status').message, /Hãy đóng hộp thoại trong game để tự hồi sinh/);
  assert.equal(reviveClicks(), 0);
  popup = false;
  t.step();
  assert.equal(reviveClicks(), 1);
});

test('movement and attacks pause training, which carries on by itself once they stop', async () => {
  const cases = [
    [t => t.event('keydown', { isTrusted: true, code: 'ArrowLeft' }), /Tạm dừng: bạn tự di chuyển/],
    [t => t.bus.emit('self:walk', { tay: true }), /Tạm dừng: bạn tự di chuyển/],
    [t => t.bus.emit('self:walk', { tay: false }), /Tạm dừng: có bước đi không do Tự Đánh/],
    [t => t.event('keydown', { isTrusted: true, code: 'Digit1' }), /Tạm dừng: bạn tự đánh/],
    [t => t.event('click', { isTrusted: true, button: 0, target: { closest: () => ({ dataset: { slot: '3' } }) } }), /Tạm dừng: bạn tự đánh/],
    [t => t.bus.emit('pad:act', { kind: 'attack' }), /Tạm dừng: bạn tự đánh/],
    [t => t.bus.emit('pad:act', { kind: 'jump' }), /Tạm dừng: bạn tự nhảy/],
    [t => { t.game.autoAttack = true; }, /Tạm dừng: có đòn đánh không do Tự Đánh/],
  ];
  for (const [action, message] of cases) {
    const t = fixture((await loadPage).combatPage);
    t.addMonster(11, 12);
    t.command('start');
    t.step();
    action(t);
    t.step(300);
    let status = t.command('status');
    assert.equal(status.active, true);
    assert.match(status.message, message);
    t.step(1000);
    t.saveProgress();
    assert.equal(t.attempts.length, 1, 'nothing is cast while paused');
    t.step(500);
    assert.ok(!t.game.autoAttack, 'the game’s own attack is cleared');
    t.step();
    status = t.command('status');
    assert.equal(t.attempts.length, 2);
    assert.match(status.message, /Đang đánh/);
    assert.equal(status.events.at(-1).text, 'Tiếp tục.');
  }
});

test('each new input keeps training paused, and a running jump lands first', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 12);
  t.command('start');
  t.step();
  t.event('keydown', { isTrusted: true, code: 'ArrowLeft' });
  t.step(1000);
  t.saveProgress();
  t.event('keydown', { isTrusted: true, code: 'ArrowLeft' });
  t.step(1000);
  t.saveProgress();
  assert.match(t.command('status').message, /Tạm dừng: bạn tự di chuyển. Tiếp tục sau 0,5 giây/);
  // A jump the game makes by itself doesn't push the end back, but training waits for it to land.
  t.game.jump.tryJump(14, 10);
  t.step(600);
  t.saveProgress();
  assert.match(t.command('status').message, /Tiếp tục khi nhảy xong/);
  assert.equal(t.attempts.length, 1);
  t.game.jump.land();
  t.step();
  t.step();
  assert.equal(t.attempts.length, 2);
  const pauses = t.command('status').events.filter(event => /Tạm dừng/.test(event.text));
  assert.equal(pauses.map(event => event.text).join('\n'), 'Tạm dừng: bạn tự di chuyển.');
});

test('training takes back a walk the player clicked and walks back into the training area', async () => {
  const t = fixture((await loadPage).combatPage);
  t.command('start', 'trial', 'monsters', null, 6);
  t.step();
  t.game.startRoute(t.game.findRoute(30, 10), true);
  t.walk(12);
  t.step(800);
  t.saveProgress();
  t.step(800);
  assert.equal(t.halts, 1, 'the clicked walk is halted');
  assert.deepEqual([t.player.tx, t.player.ty], [22, 10]);
  t.step();
  t.step();
  const back = t.routes.at(-1);
  assert.deepEqual([...back.slice(-2)], [16, 10], 'walks back to the edge of the area');
  assert.match(t.command('status').events.map(event => event.text).join('\n'), /Tiếp tục\.\nBị ra ngoài phạm vi luyện ở 22, 10/);
});

test('click-to-move pauses an already queued approach, which starts over after', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 17);
  t.command('start');
  t.step();
  assert.equal(t.routes.length, 1);
  t.bus.emit('self:walk', { tay: true });
  assert.match(t.command('status').message, /Tạm dừng: bạn tự di chuyển/);
  t.step(800);
  t.saveProgress();
  t.step(800);
  assert.equal(t.halts, 1);
  t.step();
  assert.equal(t.routes.length, 2);
  assert.match(t.command('status').message, /Đang tới gần/);
});

test('a shot the game casts again after the server refused it is not manual input', async () => {
  const { combatPage } = await loadPage;
  let t = fixture(combatPage);
  const monster = t.addMonster(11, 12);
  t.command('start');
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
  monster.ty = 16;
  t.step(200);
  t.recast(t.game.skillBar.bar[0].known, t.game.findRoute(11, 13));
  t.step();
  let status = t.command('status');
  assert.equal(status.active, true);
  assert.match(status.message, /Đang tới gần/);
  assert.match(status.events.at(-1).text, /Máy chủ từ chối một chiêu/);
  t.arrive(11);
  t.step();
  status = t.command('status');
  assert.equal(status.casts, 2);
  assert.ok(!status.events.some(event => /Paused/.test(event.text)));

  // H5 only casts again for 2.5 s after the shot.
  t = fixture(combatPage);
  const late = t.addMonster(11, 12);
  t.command('start');
  t.step();
  late.dead = true;
  t.step(1300);
  t.saveProgress();
  t.step(1300);
  t.recast(t.game.skillBar.bar[0].known, t.game.findRoute(11, 13));
  assert.match(t.command('status').message, /Tạm dừng: có bước đi không do Tự Đánh/);
});

test('a shot the game chases out of the training area is dropped, not halted at the edge again and again', async () => {
  const t = fixture((await loadPage).combatPage);
  const monster = t.addMonster(11, 12);
  t.command('start', 'trial', 'monsters', null, 5);
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
  monster.ty = 20;
  t.step(200);
  t.recast(t.game.skillBar.bar[0].known, t.game.findRoute(11, 17));
  t.step();
  assert.equal(t.halts, 0, 'a halt alone would leave the shot queued');
  assert.deepEqual([...t.routes.at(-1)], [10, 10, 11, 11], 'walks the first step of the chase itself');
  t.step();
  assert.equal(t.game.skillBar.pending(), false, 'the game dropped the shot');
  t.walk();
  t.step();
  t.step();
  const status = t.command('status');
  assert.equal(status.active, true);
  assert.doesNotMatch(status.message, /Đang tới gần|Tạm dừng|Đang dừng/);
  assert.match(status.events.at(-1).text, /đuổi theo một chiêu ra ngoài phạm vi luyện\. Đã bỏ chiêu đó\./);
  assert.ok(!status.events.some(event => /cứ đi quá mép|không ra được chiêu/.test(event.text)));
});

test('players first lets the game chase a player within the player range, then drops the chase and walks back', async () => {
  const t = fixture((await loadPage).combatPage);
  const rival = t.addMonster(20, 12, 12, { kind: 1, name: 'Ke Xau' });
  t.startPlayers(5, 15);
  t.step();
  assert.deepEqual(t.attempts, [[20, 1]]);
  // The rival walks past, and the server refuses the shot.
  rival.ty = 24;
  t.step(200, false);
  t.recast(t.game.skillBar.bar[0].known, t.game.findRoute(12, 21));
  t.step();
  t.walk();
  t.step();
  assert.deepEqual([t.player.tx, t.player.ty], [12, 21], 'followed the rival out of the training area');
  assert.equal(t.halts, 0);
  let status = t.command('status');
  assert.equal(status.active, true);
  assert.ok(!status.events.some(event => /Bị ra ngoài|cứ đi quá mép/.test(event.text)));

  // Past the player range, the game's chase is dropped with a step back toward the starting tile.
  rival.ty = 30;
  t.step(400);
  t.chase(t.game.findRoute(12, 27));
  t.step();
  assert.deepEqual([...t.routes.at(-1)], [12, 21, 11, 20]);
  t.step();
  assert.equal(t.game.skillBar.pending(), false);
  t.walk();
  t.step();
  assert.deepEqual([...t.routes.at(-1).slice(-2)], [11, 15], 'walks back to the edge of the training area');
  status = t.command('status');
  assert.equal(status.active, true);
  assert.match(status.message, /Đang quay về phạm vi luyện/);
  assert.equal(status.events.filter(event => /Đã bỏ chiêu đó/.test(event.text)).length, 1);
  assert.ok(!status.events.some(event => /Bị ra ngoài|cứ đi quá mép|không ra được chiêu/.test(event.text)));
});

test('the game’s own auto-jump holds training until it is turned off', async () => {
  const { combatPage } = await loadPage;
  let flags = 1 << 1;
  const assist = { general: { on: flag => (flags & (1 << flag)) !== 0 } };
  let t = fixture(combatPage);
  t.game.trochien = assist;
  t.addMonster(11, 12);
  assert.match(t.command('start').message, /Hãy tắt Tự động nhảy \(F4\) của game trước/);
  flags = 0;
  assert.equal(t.command('start').active, true);
  t.step();
  flags = 1 << 1;
  t.step(300);
  const status = t.command('status');
  assert.equal(status.active, true);
  assert.match(status.message, /Hãy tắt Tự động nhảy \(F4\) của game để luyện tiếp/);
  assert.equal(t.attempts.length, 1);
  flags = 0;
  t.step();
  assert.equal(t.attempts.length, 2);

  // Tự nhảy trong Doanh Trại only jumps on a Doanh Trại floor.
  flags = 1 << 2;
  t = fixture(combatPage);
  t.game.trochien = assist;
  assert.equal(t.command('start').active, true);
  t = fixture(combatPage);
  t.game.trochien = assist;
  t.game.sceneId = 20061;
  assert.match(t.command('start').message, /Hãy tắt Tự nhảy trong Doanh Trại của game trước/);
});

test('Stop, stale leases, and hidden tabs prevent new casts', async () => {
  const { combatPage } = await loadPage;
  const cases = [
    t => t.command('stop'),
    t => t.step(2000),
    t => t.event('pagehide'),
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

test('background training survives delayed timers but stops without a panel heartbeat', async () => {
  const { combatPage, COMBAT_LEASE_MS } = await loadPage;
  const t = fixture(combatPage);
  t.addMonster(11, 12);
  assert.equal(t.command('start', 'trial', undefined, undefined, undefined, undefined, COMBAT_LEASE_MS).active, true);
  t.step();
  t.dom.visibilityState = 'hidden';
  t.step(60_000, false);
  assert.equal(t.command('status').active, true);
  assert.equal(t.attempts.length, 2, 'the heartbeat can drive a throttled page');
  assert.equal(t.command('status').casts, 2, 'a second poll does not double-tick');
  t.step(COMBAT_LEASE_MS);
  assert.match(t.command('status').message, /Bảng điều khiển đã ngắt/);
  assert.equal(t.attempts.length, 2);
});

test('only Start requires the game to be the active tab, and commands stay on the original document', async () => {
  const { createCombatAdapter } = await import('../../extension/game/combat-adapter.mjs');
  const target = { tabId: 7, origin: 'http://localhost:3100', documentId: 'game-doc', characterId: 4 };
  const injections = [];
  let doc = target.documentId;
  const adapter = createCombatAdapter({
    tabs: { query: async () => [{ id: 8, url: 'https://example.com/' }] },
    scripting: { executeScript: async request => {
      injections.push(request);
      return [{ documentId: doc, result: { active: request.args[0] === 'status' } }];
    } },
  });
  await assert.rejects(adapter.command(target, 'run', 'start'), /no longer active/);
  assert.equal((await adapter.command(target, 'run', 'status')).active, true);
  assert.equal((await adapter.command(target, 'run', 'stop')).active, false);
  assert.deepEqual(injections.map(request => request.target), Array(2).fill({ tabId: 7, documentIds: ['game-doc'] }));
  doc = 'other-doc';
  await assert.rejects(adapter.command(target, 'run', 'status'), /document changed/);
});

test('halts a stalled approach and retargets without stopping training', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 28);
  t.command('start');
  play(t, 10000);
  assert.equal(t.halts, 1);
  assert.equal(t.routes.length, 1);
  assert.equal(t.attempts.length, 0);
  assert.equal(t.command('status').active, true);
  t.addMonster(12, 11);
  t.step();
  assert.deepEqual(t.attempts, [[12, 1]]);
});

test('keeps waiting past two minutes without targets, then attacks a new monster', async () => {
  const t = fixture((await loadPage).combatPage);
  t.command('start');
  play(t, 130000);
  assert.equal(t.command('status').active, true);
  assert.match(t.command('status').message, /Đang chờ quái/);
  assert.deepEqual(t.attempts, []);
  t.addMonster(11, 11);
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
});

const lootSettings = (categories, rules = {}) => ({ categories, minLevel: 0, minQuality: 0, ownSect: false, ...rules });
const everyCategory = ['money', 'equip', 'task', 'drug', 'material', 'other'];

test('loot is off by default and the nearest eligible drop takes priority when enabled', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 12);
  const farther = t.drop(101, -1, 13);
  const nearest = t.drop(102, 201, 11);
  t.drop(103, -1, 10, { wait: 20 });
  t.drop(104, 210, 17);
  t.command('start');
  t.step();
  assert.deepEqual(t.picks, []);
  assert.equal(t.attempts.length, 1);
  t.command('stop');
  assert.equal(t.startLoot(lootSettings(everyCategory), 'all').active, true);
  t.step();
  assert.deepEqual(t.picks, [102]);
  assert.equal(t.attempts.length, 1, 'starts the loot walk before fighting');
  t.arriveLoot(11);
  t.step();
  assert.deepEqual(t.submissions, [102]);
  t.ground.items.delete(nearest.id);
  t.step();
  t.step(320);
  assert.deepEqual(t.picks, [102, farther.id]);
});

// A Liên Đấu 3vs3 match with Nhặt đồ trong trận on; the character starts at (10, 10).
const startMatchLoot = (t, settings = {}) => {
  Object.assign(t.scene.grid, { w: 64, h: 64 });
  t.game.sceneId = 20222;
  return t.startWith({
    targetMode: 'playersOnly', wholeMap: true, leaseMs: 3_600_000, loot: lootSettings(everyCategory), lootAside: { reach: 10 }, ...settings,
  });
};

test('in a match, items within reach are picked up, and farther ones are left', async () => {
  const t = fixture((await loadPage).combatPage);
  t.drop(101, 201, 21);
  const near = t.drop(102, 201, 15);
  assert.equal(startMatchLoot(t).active, true);
  t.step();
  assert.deepEqual(t.picks, [102]);
  t.arriveLoot(15);
  t.step();
  assert.deepEqual(t.submissions, [102]);
  t.ground.items.delete(near.id);
  t.step();
  t.step(320);
  assert.deepEqual(t.picks, [102, 101], 'now within 10 tiles');
});

test('in a match, items come before an enemy close by, with or without jumping, then the fight goes on', async () => {
  for (const jumpToPlayers of [false, true]) {
    const t = fixture((await loadPage).combatPage);
    const rival = t.addMonster(20, 15, 10, { kind: 1, name: 'Dich' });
    const drop = t.drop(102, 201, 13);
    assert.equal(startMatchLoot(t, { jumpToPlayers }).active, true);
    t.step();
    assert.deepEqual(t.picks, [102]);
    assert.equal(t.attempts.length, 0, 'walks before the first shot');
    assert.equal(t.command('status').looting, true);
    t.arriveLoot(13);
    t.step();
    assert.deepEqual(t.submissions, [102]);
    t.ground.items.delete(drop.id);
    for (let i = 0; i < 3; i++) t.step(320);
    assert.equal(t.scene.target, rival);
    assert.ok(t.attempts.length > 0);
    assert.equal(t.command('status').looting, false);
    t.command('stop');
  }
});

test('in a match, it fires on the way to an item, but never twice from one tile while it can walk', async () => {
  const t = fixture((await loadPage).combatPage);
  t.equip(2, 2, { range: 20 });
  t.equip(3, 3, { range: 20 });
  t.addMonster(20, 14, 10, { kind: 1, name: 'Dich' });
  t.drop(102, 201, 16);
  startMatchLoot(t);
  t.step();
  assert.deepEqual([t.picks, t.attempts.length], [[102], 0]);
  const shotsFrom = [];
  for (let n = 0; n < 3; n++) {
    t.walk(1);
    const before = t.attempts.length;
    for (let i = 0; i < 4; i++) t.step();
    assert.equal(t.attempts.length, before + 1, 'one shot from each tile');
    assert.ok(t.game.route, 'and walking on after it');
    assert.equal(t.ground.want, 102, 'the pick stays queued');
    shotsFrom.push(t.player.tx);
  }
  assert.deepEqual(shotsFrom, [11, 12, 13]);
  // Held in place, it fires again after a second.
  const before = t.attempts.length;
  for (let i = 0; i < 14; i++) t.step();
  assert.ok(t.attempts.length > before);
});

test('in a match, a boss in reach is hit on the way to its items, but not chased', async () => {
  for (const [tx, hit] of [[13, true], [30, false]]) {
    const t = fixture((await loadPage).combatPage);
    const boss = t.addMonster(30, tx, 10, { mobType: 3, name: 'Boss' });
    t.drop(102, 201, 12);
    startMatchLoot(t, { bossFirst: true });
    t.step();
    assert.deepEqual(t.picks, [102]);
    t.walk();
    for (let i = 0; i < 4 && !t.attempts.length && t.ground.want; i++) t.step();
    assert.equal(t.scene.target === boss, hit);
    t.command('stop');
  }
});

test('in a match, an item no walk reaches is left', async () => {
  const t = fixture((await loadPage).combatPage);
  t.drop(102, 201, 14);
  startMatchLoot(t);
  const findRoute = t.game.findRoute;
  t.game.findRoute = (x, y) => (x === 14 ? null : findRoute(x, y));
  t.step();
  t.step(300);
  assert.deepEqual(t.picks, []);
  assert.equal(t.command('status').active, true);
});

test('loot aside is only for the whole map, players only, with loot', async () => {
  const t = fixture((await loadPage).combatPage);
  for (const wrong of [{ loot: null }, { targetMode: 'all' }, { wholeMap: false, range: 20 }, { lootAside: { reach: 0 } }, { lootAside: {} }]) {
    assert.match(startMatchLoot(t, wrong).message, /nhặt đồ trong trận/);
  }
});

test('fires on the way to a drop without dropping the queued pick, then walks on to it', async () => {
  const t = fixture((await loadPage).combatPage);
  t.game.trimPatrolCasts = true;
  t.addMonster(11, 11, 11);
  t.addMonster(12, 18);
  t.drop(101, -1, 14);
  t.startLoot(lootSettings(['money']));
  t.step();
  assert.deepEqual(t.picks, [101]);
  assert.deepEqual(t.attempts, [], 'starts the loot walk first');
  t.frame();
  assert.deepEqual(t.attempts, [[11, 1]], 'queues a shot that is safe from the next waypoint');
  assert.deepEqual(t.game.route, [10, 10, 11, 10], 'H5 trims the walk for the queued shot');
  assert.equal(t.ground.want, 101, 'the pick stays queued');
  t.walk();
  t.arrive(11);
  t.frame();
  assert.deepEqual(t.attempts, [[11, 1], [11, 3]], 'takes a ready follow-up before walking');
  assert.equal(t.command('status').casts, 2);
  assert.deepEqual(t.routes.map(route => [...route.slice(-2)]), [[14, 10], [14, 10]], 'walks on to the drop, never to the far monster');
  t.arriveLoot(14);
  assert.deepEqual(t.submissions, [101]);
});

test('gives up on a drop after 3 s of walking without getting closer, not counting time spent firing', async () => {
  const t = fixture((await loadPage).combatPage);
  t.game.skillBar.bar[2].known.cdEnd = Infinity;
  t.addMonster(11, 10, 13);
  t.drop(101, -1, 14);
  t.startLoot(lootSettings(['money']));
  t.step();
  t.step();
  assert.deepEqual([t.attempts.length, t.halts, t.picks.length], [1, 1, 2], 'stops for the shot, then walks on');
  t.walk(2);
  t.game.haltHere();
  t.game.canAct = false;
  play(t, t.game.nowMs + 5000);
  assert.equal(t.ground.want, 101, 'standing for shots does not use up the walk time');
  t.game.canAct = true;
  t.step();
  assert.equal(t.picks.length, 3, 'walks on');
  play(t, t.game.nowMs + 2500);
  assert.equal(t.ground.want, 101);
  play(t, t.game.nowMs + 1000);
  assert.equal(t.ground.want, 0, 'a walk that stops getting closer is abandoned');
  assert.equal(t.command('status').active, true);
  t.arriveLoot(14);
  assert.deepEqual(t.submissions, [], 'an abandoned pick is not sent');
});

test('one-shot farming walks to a drop in the gap after a shot and fires on the way', async () => {
  const t = fixture((await loadPage).combatPage);
  t.game.trimPatrolCasts = true;
  t.addMonster(11, 12);
  t.drop(101, -1, 13);
  t.startOneShot(6, lootSettings(['money']));
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
  assert.deepEqual(t.picks, [101], 'the drop takes the gap instead of a patrol leg');
  t.addMonster(12, 11, 11);
  t.frame();
  assert.deepEqual(t.attempts, [[11, 1], [12, 3]]);
  assert.equal(t.ground.want, 101);
  t.walk();
  t.arrive(11);
  t.frame();
  assert.equal(t.command('status').casts, 2);
  assert.deepEqual([...t.routes.at(-1).slice(-2)], [13, 10], 'walks on to the drop after the shot is sent');
});

test('custom pickup starts the next drop as soon as the previous drop is gone', async () => {
  const t = fixture((await loadPage).combatPage);
  t.drop(101, -1);
  t.drop(102, -1);
  assert.equal(t.startLoot(lootSettings(['money'])).active, true);
  t.step();
  assert.deepEqual(t.submissions, [101]);
  t.step();
  assert.deepEqual(t.submissions, [101], 'only one pickup in flight');
  t.ground.items.delete(101);
  t.step();
  assert.deepEqual(t.submissions, [101, 102], 'no added cooldown after removal');
});

test('one-shot farming picks up every nearby drop before patrolling again, firing between pickups', async () => {
  const t = fixture((await loadPage).combatPage);
  t.drop(101, -1, 12);
  t.drop(102, -1, 14);
  t.drop(103, -1, 16);
  t.startOneShot(6, lootSettings(['money']));
  t.step();
  assert.deepEqual(t.picks, [101]);
  t.arriveLoot(12);
  t.ground.items.delete(101);
  t.addMonster(11, 12, 12);
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]], 'fires at what is in range before the next pickup');
  t.step(100);
  assert.deepEqual(t.picks, [101, 102]);
  assert.equal(t.routes.length, 2, 'both walks are for pickups, with no patrol in between');
  t.arriveLoot(14);
  t.ground.items.delete(102);
  t.step();
  assert.deepEqual(t.picks, [101, 102, 103]);
  t.arriveLoot(16);
  t.ground.items.delete(103);
  t.step();
  t.step(400);
  assert.deepEqual(t.submissions, [101, 102, 103]);
  assert.equal(t.routes.length, 4, 'patrols again once every drop is done');
  assert.match(t.command('status').message, /Đang tuần/);
});

test('a patrol leg gives way to a new drop', async () => {
  const t = fixture((await loadPage).combatPage);
  t.startOneShot(6, lootSettings(['money']));
  t.step();
  assert.equal(t.routes.length, 1);
  t.drop(101, -1, 10, { ty: 12 });
  t.step();
  assert.equal(t.halts, 1);
  t.step();
  assert.deepEqual(t.picks, [101]);
});

test('picks up drops anywhere in the training area and lets a walk that never starts stall out', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 26);
  t.drop(101, -1, 25, { stalled: true });
  t.startLoot(lootSettings(['money']));
  t.step();
  assert.deepEqual(t.picks, [101], 'a drop 15 tiles away is in range');
  play(t, 1000 + 80 + 2500);
  assert.equal(t.ground.want, 101);
  play(t, 1000 + 80 + 3500);
  assert.equal(t.ground.want, 0, 'released after 3 s without a walk');
  assert.deepEqual(t.picks, [101], 'H5 is not asked again from the same spot');
  assert.equal(t.command('status').active, true);
});

test('filters categories with the H5 item definitions and never guesses missing types', async () => {
  const sample = new Map([['money', [-1]], ['equip', [201, { kind: 2 }]], ['task', [202, { kind: 13 }]],
    ['drug', [203, { kind: 3, drugType: 17 }]], ['material', [204, { kind: 9 }]], ['other', [205, { kind: 5 }]]]);
  for (const category of everyCategory) {
    const t = fixture((await loadPage).combatPage);
    t.addMonster(11, 12);
    t.drop(100, 999, 10);
    for (const [kind, [id, def]] of sample) {
      if (def) t.definitions.set(id, def);
      t.drop(200 + everyCategory.indexOf(kind), id, category === kind ? 11 : 10);
    }
    assert.equal(t.startLoot(lootSettings([category])).active, true);
    t.step();
    assert.deepEqual(t.picks, [200 + everyCategory.indexOf(category)], category);
    assert.deepEqual(t.requests, category === 'money' ? [] : [999]);
  }
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 12);
  t.drop(101, 201);
  t.startLoot(lootSettings(['equip']));
  t.step();
  t.step();
  assert.deepEqual(t.picks, []);
  assert.deepEqual(t.requests, [201]);
  assert.ok(t.attempts.length > 0, 'keeps fighting while the client looks up metadata');
  t.definitions.set(201, { kind: 2 });
  t.step();
  assert.deepEqual(t.submissions, [101]);
});

test('equipment filters use the drop quality, required level, and sect', async () => {
  const t = fixture((await loadPage).combatPage);
  const defs = [[201, 29, 2], [202, 30, 3], [203, 50, 2], [204, 30, 0]];
  for (const [id, level, party] of defs) t.definitions.set(id, { kind: 2, limitGrade: level, party, quality: 4 });
  t.drop(101, 201, 10, { quality: 4 });
  t.drop(102, 202, 10, { quality: 4 });
  t.drop(103, 203, 10, { quality: 2 });
  t.drop(104, 204, 10, { quality: 3 });
  t.startLoot(lootSettings(['equip'], { minLevel: 30, minQuality: 3, ownSect: true }));
  t.step();
  assert.deepEqual(t.submissions, [104]);
});

test('default pickup range includes 25 tiles on each axis from the anchor', async () => {
  const t = fixture((await loadPage).combatPage);
  t.drop(101, -1, 35, { ty: 35 });
  t.drop(102, -1, 36);
  t.startLoot(lootSettings(['money']));
  t.step();
  assert.deepEqual(t.picks, [101]);
});

test('finishes a queued attack before looting and skips drops beyond the pickup boundary', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 30);
  t.startLoot(lootSettings(['money']));
  t.step();
  t.walk();
  t.game.holdCasts = true; // H5 can hold a cast briefly while finishing a step.
  t.step();
  t.drop(101, -1, 29);
  t.drop(102, -1, 36);
  t.step();
  assert.deepEqual(t.picks, []);
  t.game.holdCasts = false;
  t.arrive(27);
  t.step();
  assert.deepEqual(t.picks, [101]);
  assert.equal(t.command('status').casts, 1);
  t.ground.items.delete(101);
  t.arriveLoot(29);
  t.step(440);
  t.step(440);
  assert.deepEqual(t.picks, [101]);
});

test('loots from the margin, fires from there, and returns to the edge', async () => {
  const t = fixture((await loadPage).combatPage);
  t.game.typedRoutes = true;
  const inside = t.addMonster(11, 16, 16);
  t.addMonster(12, 18, 18);
  t.drop(101, -1, 19, { ty: 18 });
  t.drop(102, -1, 22);
  t.command('start', 'trial', 'monsters', lootSettings(['money']), 6);
  t.step();
  assert.deepEqual(t.picks, [101]);
  t.arriveLoot(19, 18);
  t.step();
  assert.deepEqual(t.submissions, [101]);
  assert.equal(t.scene.target, inside, 'never targets the monster outside the training area');
  assert.deepEqual(t.attempts, [[11, 1]], 'fires from the margin while the pickup is confirmed');
  t.ground.items.delete(101);
  t.step();
  assert.deepEqual(t.attempts, [[11, 1], [11, 3]]);
  assert.deepEqual(t.routes[1].slice(-2), Int16Array.of(16, 16), 'returns to the edge, not the starting point');
  t.walk();
  t.step(400);
  assert.equal(t.attempts.length, 3);
  assert.deepEqual(t.picks, [101], 'a drop six tiles beyond the training area stays out of range');
});

test('returns to training after a denied pickup in the margin and retries it once the protection ends', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 16);
  const drop = t.drop(101, -1, 17);
  t.command('start', 'trial', 'monsters', lootSettings(['money']), 6);
  t.step();
  t.arriveLoot(17);
  drop.wait = 10000;
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]], 'fires from the margin');
  t.step();
  assert.deepEqual(t.attempts, [[11, 1], [11, 3]]);
  assert.deepEqual(t.routes[1].slice(-2), [16, 10], 'walks back once no shot is ready');
  t.walk();
  t.step(1600);
  assert.deepEqual(t.picks, [101], 'not while it is protected');
  drop.wait = 0;
  t.step();
  assert.deepEqual(t.picks, [101, 101]);
});

test('walks back the long way, or keeps trying, when no route back stays inside the pickup boundary', async () => {
  const { combatPage } = await loadPage;
  let t = fixture(combatPage);
  t.drop(101, -1, 18);
  t.command('start', 'trial', 'monsters', lootSettings(['money']), 6);
  t.step();
  t.arriveLoot(18);
  t.ground.items.delete(101);
  t.game.findRoute = (tx, ty) => [18, 10, 19, 10, tx, ty];
  t.step();
  assert.equal(t.command('status').active, true);
  assert.deepEqual([...t.routes.at(-1)], [18, 10, 19, 10, 16, 10], 'takes the way around');
  t.step();
  assert.equal(t.halts, 0, 'the way around is not halted at the pickup boundary');

  t = fixture(combatPage);
  t.drop(101, -1, 18);
  t.command('start', 'trial', 'monsters', lootSettings(['money']), 6);
  t.step();
  t.arriveLoot(18);
  t.ground.items.delete(101);
  const findRoute = t.game.findRoute;
  t.game.findRoute = () => null;
  t.step();
  const status = t.command('status');
  assert.equal(status.active, true);
  assert.match(status.message, /Chưa có đường về phạm vi luyện/);
  t.game.findRoute = findRoute;
  t.step(1000);
  assert.equal(t.routes.length, 1, 'waits before asking again');
  t.saveProgress();
  t.step(1100);
  assert.deepEqual(t.routes.at(-1).slice(-2), [16, 10]);
});

test('a stalled walk back into the training area tries again from the other end', async () => {
  const t = fixture((await loadPage).combatPage);
  t.drop(101, -1, 18);
  t.command('start', 'trial', 'monsters', lootSettings(['money']), 6);
  t.step();
  t.arriveLoot(18);
  t.ground.items.delete(101);
  t.step();
  assert.deepEqual(t.routes.at(-1).slice(-2), [16, 10]);
  play(t, t.game.nowMs + 8500);
  const status = t.command('status');
  assert.equal(status.active, true);
  assert.ok(status.events.some(event => /Đường về phạm vi luyện bị kẹt/.test(event.text)));
  play(t, t.game.nowMs + 1500);
  assert.equal(t.routes.length, 3);
  assert.deepEqual(t.routes.at(-1).slice(-2), [16, 10], 'stops at the first tile inside on the way to the anchor');
  t.walk();
  t.step();
  assert.equal(t.command('status').active, true);
});

test('backs off when the client keeps refusing casts, then tries again', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  const cast = t.game.skillBar.cast;
  t.game.skillBar.cast = () => {};
  t.command('start');
  for (let i = 0; i < 6; i++) t.step(200);
  let status = t.command('status');
  assert.equal(status.active, true);
  assert.match(status.events.at(-1).text, /không nhận chiêu\. Thử lại sau 3 giây/);
  t.game.skillBar.cast = cast;
  t.step(1000);
  assert.deepEqual(t.attempts, [], 'waits out the back-off');
  t.saveProgress();
  t.step(1000);
  t.saveProgress();
  t.step(1000);
  status = t.command('status');
  assert.equal(status.active, true);
  assert.deepEqual(t.attempts, [[11, 1]]);
});

test('waits for a dropped connection, missing skills, or unreadable health instead of stopping', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  t.command('start');
  t.win.vlcm.socket.open = false;
  play(t, t.game.nowMs + 3000);
  let status = t.command('status');
  assert.equal(status.active, true);
  assert.match(status.message, /đã đóng\. Đang chờ/);
  assert.deepEqual(t.attempts, []);
  t.win.vlcm.socket.open = true;
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
  const bar = t.game.skillBar.bar;
  t.game.skillBar.bar = [];
  t.step(1000);
  assert.match(t.command('status').message, /không có chiêu tấn công/);
  t.game.skillBar.bar = bar;
  t.player.hp = NaN;
  t.step(1000);
  status = t.command('status');
  assert.equal(status.active, true);
  assert.match(status.message, /Chưa đọc được máu/);
  t.player.hp = 100;
  t.step(1000);
  assert.equal(t.attempts.length, 2);
});

test('skips a tick that throws and stops only if errors keep coming for 30 s', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  t.command('start');
  const list = t.scene.list;
  let broken = true;
  Object.defineProperty(t.scene, 'list', { get: () => { if (broken) throw new Error('mid-update'); return list; } });
  t.step();
  let status = t.command('status');
  assert.equal(status.active, true);
  assert.match(status.events.at(-1).text, /lỗi: mid-update/);
  broken = false;
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
  broken = true;
  play(t, t.game.nowMs + 31000);
  status = t.command('status');
  assert.equal(status.active, false);
  assert.match(status.message, /Trạng thái chiến đấu đã thay đổi/);
  assert.match(status.events.at(-1).text, /Trạng thái chiến đấu đã thay đổi/);
});

test('logs the start and the reason a session ended', async () => {
  const t = fixture((await loadPage).combatPage);
  const started = t.command('start');
  assert.match(started.events[0].text, /Bắt đầu tại 10, 10/);
  assert.equal(started.events[0].session, true);
  t.step();
  t.step();
  t.command('stop');
  const { events } = t.command('status');
  assert.match(events.at(-1).text, /Đã dừng/);
  assert.equal(events.at(-1).session, true);
});

test('unreachable, stalled, and protected pickups are not retried while they last', async () => {
  for (const outcome of ['unreachable', 'stalled', 'denied']) {
    const t = fixture((await loadPage).combatPage);
    t.addMonster(11, 12);
    const onTile = outcome === 'denied';
    const drop = t.drop(101, -1, onTile ? 10 : 11, { [outcome]: true });
    t.startLoot(lootSettings(['money']));
    t.step();
    if (outcome === 'denied') drop.wait = 20;
    for (let i = 0; i < 5; i++) { t.step(1000); t.saveProgress(); }
    assert.deepEqual(t.picks, [101], outcome);
    assert.deepEqual(t.submissions, onTile ? [101] : [], outcome);
    assert.equal(t.ground.want, 0, outcome);
    assert.ok(t.attempts.length > 0, outcome);
    assert.equal(t.command('status').active, true, outcome);
  }
});

test('a pickup the server refuses is sent again from the tile, like pressing Space twice', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 12);
  t.drop(101, -1, 10);
  t.startLoot(lootSettings(['money']));
  t.step();
  assert.deepEqual(t.submissions, [101]);
  play(t, t.game.nowMs + 900);
  assert.deepEqual(t.submissions, [101], 'waits for the server before trying again');
  play(t, t.game.nowMs + 1500);
  assert.deepEqual(t.submissions, [101, 101], 'sends again from the same tile');
  assert.deepEqual(t.routes, [], 'without walking away');
  t.ground.items.delete(101);
  play(t, t.game.nowMs + 3000);
  assert.deepEqual(t.submissions, [101, 101]);
  assert.equal(t.command('status').active, true);
});

test('a drop the server refuses three times is left with a note in the log', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 12);
  t.drop(101, -1, 10, { label: '12 đồng' });
  t.startLoot(lootSettings(['money']));
  t.step();
  play(t, t.game.nowMs + 15_000);
  assert.deepEqual(t.submissions, [101, 101, 101]);
  assert.equal(t.ground.want, 0);
  const { active, events } = t.command('status');
  assert.equal(active, true);
  assert.ok(events.some(({ text }) => text === '12 đồng bị từ chối 3 lần. Bỏ qua.'));
});

test('Stop releases an unsent pickup, and invalid or unknown routes fail closed', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 12);
  t.drop(101, -1, 12);
  assert.match(t.startLoot(lootSettings([])).message, /loại vật phẩm/);
  assert.equal(t.startLoot(lootSettings(['money'])).active, true);
  t.step();
  assert.equal(t.ground.want, 101);
  t.command('stop');
  t.arriveLoot(12);
  assert.deepEqual(t.submissions, []);
  delete t.game.items.ground;
  assert.match(t.startLoot(lootSettings(['money'])).message, /điều khiển nhặt đồ/);
  assert.equal(t.command('start').active, true, 'combat alone does not require pickup');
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

test('measures đồng and EXP as a percentage of a level, across a level-up, frozen at Stop', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 13);
  t.game.attr = { level: 70, exp: 900, expNeed: 1000, copper: 5000 };
  assert.equal(t.command('start').active, true);
  t.step();
  t.step();
  t.bus.emit('self:attr', { level: 70, exp: 950, expNeed: 1000, copper: 5300 });
  t.bus.emit('self:attr', { level: 71, exp: 500, expNeed: 2000, copper: 5250 });
  t.bus.emit('self:attr', { level: 71, hp: 5 });
  const running = t.command('status').stats;
  assert.deepEqual({ ...running }, { ms: 160, copper: 250, exp: 35 },
    'đồng is the net change; EXP adds the rest of level 70 (5%) and a quarter of level 71 (25%)');
  t.command('stop');
  t.step(5000);
  t.bus.emit('self:attr', { level: 71, exp: 1500, expNeed: 2000, copper: 9000 });
  assert.deepEqual({ ...t.command('status').stats }, { ...running });
});

test('Đồng and EXP are unavailable when their counters cannot be read at start', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 13);
  assert.equal(t.command('start').active, true);
  t.bus.emit('self:attr', { level: 70, exp: 950, expNeed: 1000, copper: 100 });
  const { copper, exp } = t.command('status').stats;
  assert.deepEqual([copper, exp], [null, null]);
});

test('the runner keeps the last metrics after a session ends and clears them on the next start', async () => {
  const { createCombatRun } = await import('../../extension/runner/combat-run.mjs');
  const stats = { ms: 120_000, copper: 4000, exp: 2.5 };
  const replies = { start: { active: true, message: 'On', casts: 0, events: [], stats: { ...stats, ms: 0 } },
    stop: { active: false, message: 'Stopped.', casts: 300, events: [], stats } };
  const states = [];
  const run = createCombatRun({ prepare: async () => ({ target: {} }), command: async (target, id, command) => replies[command] },
    state => states.push(state));
  await run.start();
  await run.stop();
  assert.deepEqual(run.getState().stats, stats);
  replies.start = { active: false, message: 'No game.', casts: 0, events: [] };
  await run.start();
  assert.equal(states.find(state => state.phase === 'starting' && states.indexOf(state) > 2).stats, null);
  assert.equal(run.getState().stats, null);
});

test('the runner reports a session that ended by itself, but not one ended by Stop', async t => {
  const { createCombatRun } = await import('../../extension/runner/combat-run.mjs');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const replies = { start: { active: true, message: 'On', casts: 0, events: [] },
    status: { active: false, message: 'Đã về thành sau khi chết. Tự Đánh đã dừng.', sentToTown: true, casts: 3, events: [] },
    stop: { active: false, message: 'Stopped.', casts: 0, events: [] } };
  const ended = [];
  const run = createCombatRun({ prepare: async () => ({ target: {} }), command: async (target, id, command) => replies[command] },
    () => {}, () => {}, result => ended.push(result));
  await run.start();
  t.mock.timers.tick(500);
  for (let i = 0; i < 5; i++) await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(ended.map(result => result.sentToTown), [true]);
  assert.equal(run.getState().phase, 'off');
  await run.start();
  await run.stop();
  assert.equal(ended.length, 1);
});

test('a patient start tries again while the page asks, and an ordinary start does not', async t => {
  const { createCombatRun } = await import('../../extension/runner/combat-run.mjs');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const moving = { active: false, retry: true, message: 'Hãy đứng yên và làm xong thao tác đang dở trước.', events: [] };
  const replies = [moving, moving, { active: true, message: 'On', casts: 0, events: [] }];
  const sent = [];
  const run = createCombatRun({ prepare: async () => ({ target: {} }), command: async (target, id, command) => {
    sent.push(command);
    return command === 'start' ? replies.shift() : { active: true, message: 'On', casts: 0, events: [] };
  } }, () => {});
  const starting = run.start({}, { patient: true });
  for (let i = 0; i < 2; i++) {
    for (let j = 0; j < 5; j++) await new Promise(resolve => setImmediate(resolve));
    t.mock.timers.tick(300);
  }
  await starting;
  assert.equal(run.getState().phase, 'on');
  assert.equal(sent.filter(command => command === 'start').length, 3);

  const once = createCombatRun({ prepare: async () => ({ target: {} }), command: async () => moving }, () => {});
  await once.start();
  assert.equal(once.getState().message, moving.message);
});

test('reports the training spot on start so the panel can walk back to it', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 13);
  t.scene.info = { id: 1, name: 'Tuyệt Tình Cốc' };
  assert.deepEqual(JSON.parse(JSON.stringify(t.command('start').spot)), { sceneId: 1, sceneName: 'Tuyệt Tình Cốc', tx: 10, ty: 10 });
  const other = fixture((await loadPage).combatPage);
  other.addMonster(11, 13);
  other.scene.info = { id: 2, name: 'Elsewhere' };
  assert.equal(other.command('start').spot, null, 'no spot while the scene info is for another map');
});

const progressOf = t => JSON.parse(JSON.stringify(t.command('status').progress));

test('clearing a map fights normal monsters anywhere on it and leaves the bosses for later', async () => {
  const t = fixture((await loadPage).combatPage);
  const far = t.addMonster(11, 150, 100);
  t.addMonster(12, 12, 10, { name: 'Quan Liên Trảm' });
  t.addMonster(13, 11, 10, { mobType: 2 });
  t.addMonster(14, 11, 11, { dead: true });
  assert.equal(t.startMap().active, true);
  t.step();
  assert.deepEqual(t.attempts, [], 'bosses in reach are skipped, whether named or marked by the client');
  assert.equal(t.scene.target, far, 'no area limit: the nearest normal monster is 140 tiles away');
  assert.equal(t.routes.length, 1);
  far.dead = true;
  t.step();
  const { idleMs, ...kills } = progressOf(t);
  assert.deepEqual(kills, { normals: 1, elites: 0, emptySweeps: 0, looting: false, rewardedMs: null, bossDown: false, hud: null },
    'an earlier corpse is not a kill');
  assert.ok(idleMs < 200, 'idle only since the last monster in sight');
  t.step();
  assert.deepEqual(progressOf(t).normals, 1, 'each death counts once');
});

test('clearing a map picks up wanted drops anywhere on it and reports them until each is tried', async () => {
  const t = fixture((await loadPage).combatPage);
  const coins = t.drop(101, -1, 90, { ty: 60 });
  t.drop(102, 201, 11);
  assert.equal(t.startMap({}, undefined, lootSettings(['money'])).active, true);
  t.step();
  assert.deepEqual(t.picks, [101], 'no pickup boundary on a map being cleared, and only wanted drops');
  assert.equal(progressOf(t).looting, true);
  t.arriveLoot(90, 60);
  t.step();
  assert.deepEqual(t.submissions, [101]);
  t.ground.items.delete(coins.id);
  t.step();
  t.step(320);
  assert.equal(progressOf(t).looting, false, 'nothing wanted is left');
  t.command('stop');
  assert.equal(progressOf(t).looting, false);
});

test('one-shot clearing gives each monster one shot, then walks toward the nearest one not yet hit', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11);
  t.addMonster(12, 10, 12);
  const far = t.addMonster(13, 40, 10);
  assert.equal(t.startMap({}, undefined, null, true, true).active, true);
  t.step();
  t.frame();
  assert.deepEqual(t.attempts, [[11, 1], [12, 3]], 'spacing doesn’t affect normal monsters: one skill each without waiting for the first to die');
  assert.deepEqual(t.routes[0], [10, 10, 11, 10, 12, 10], 'a short leg toward the monster not yet hit');
  assert.match(t.command('status').message, /Đang tới quái tiếp theo/);
  far.dead = true;
  t.walk();
  t.step();
  assert.equal(t.routes.length, 1, 'beside a monster already hit, the next ready skill goes there');
  assert.match(t.command('status').message, /Đang chờ chiêu cho/);
  t.player.tx = 16;
  t.step();
  assert.deepEqual(t.routes.at(-1), [16, 10, 15, 10, 14, 10, 13, 10, 12, 10, 11, 10], 'with every monster hit, toward the nearest one');
});

test('one-shot clearing skips a monster it has no route to, and sweeps with none in sight', async () => {
  const t = fixture((await loadPage).combatPage);
  const straight = t.game.findRoute;
  const walled = t.addMonster(11, 30, 10);
  t.game.findRoute = (tx, ty) => tx === 30 ? null : straight(tx, ty);
  t.startMap({}, [32, 16], null, true);
  t.step();
  assert.deepEqual(t.routes, []);
  walled.dead = true;
  t.step(1000);
  assert.deepEqual(t.routes[0].slice(-2), [22, 8], 'the sweep takes over');
  assert.match(t.command('status').message, /Đang quét bản đồ/);
});

test('a close named boss gets a cast, a short retreat, and another cast when it follows', async () => {
  const t = fixture((await loadPage).combatPage);
  const boss = t.addMonster(11, 11, 10, { name: 'Quan Liên Trảm' });
  t.game.typedRoutes = true;
  t.equip(0, 1, { def: { id: 1, mode: 1, range: 4 } });
  t.equip(2, 3, { def: { id: 3, mode: 1, range: 1 } });
  t.startMap({ elites: true }, undefined, null, true, true);
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
  assert.equal(t.routes.length, 0, 'cast before moving');
  t.game.skillBar.bar[0].known.cdEnd = t.game.nowMs + 500;
  t.step();
  const path = [...t.routes[0]];
  const [x, y] = path.slice(-2);
  const gap = (x, y) => Math.hypot(x - boss.tx, y - boss.ty);
  assert.equal(path.length, 6, 'the starting tile plus two steps');
  assert.ok(gap(...path.slice(2, 4)) > 1 && gap(x, y) > gap(...path.slice(2, 4)) && gap(x, y) <= 4);
  t.step(300);
  assert.equal(t.attempts.length, 1, 'does not cast during retreat');
  t.walk();
  t.step();
  assert.equal(t.routes.length, 1, 'does not walk back for the ready short-range skill');
  assert.match(t.command('status').message, /Đang giữ khoảng cách/);
  Object.assign(boss, { tx: x + 1, ty: y });
  t.step(60);
  assert.deepEqual(t.attempts, [[11, 1], [11, 3]], 'the boss followed back into range before the ranged skill was ready');
  t.step();
  assert.equal(t.routes.length, 2, 'one new retreat for the new cast');
});

test('boss spacing can take one step back, then reapproach if the boss is truly out of range', async () => {
  const t = fixture((await loadPage).combatPage);
  const boss = t.addMonster(11, 11, 10, { mobType: 2 });
  const skill = t.equip(0, 1, { def: { id: 1, mode: 1, range: 2 } });
  t.game.skillBar.bar[2] = null;
  t.startMap({ elites: true }, undefined, null, false, true);
  t.step();
  t.step();
  assert.equal(t.routes[0].length, 4, 'take one step when two would leave skill range');
  t.walk();
  boss.tx = 20;
  skill.cdEnd = t.game.nowMs + 500;
  t.step(400);
  assert.equal(t.routes.length, 1, 'no approach on cooldown');
  t.step(100);
  assert.equal(t.routes.length, 2, 'walk back into range when a skill is ready');
  t.walk();
  t.step();
  assert.deepEqual(t.attempts, [[11, 1], [11, 1]]);
});

test('boss spacing waits for a queued cast to be sent and Stop halts its retreat', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11, 10, { mobType: 2 });
  t.startMap({ elites: true }, undefined, null, false, true);
  t.game.holdCasts = true;
  t.step();
  t.step();
  assert.equal(t.command('status').casts, 0);
  assert.equal(t.routes.length, 0, 'a queued cast does not trigger a retreat');
  t.arrive(10);
  t.step();
  assert.equal(t.command('status').casts, 1);
  assert.equal(t.routes.length, 1);
  assert.equal(t.command('stop').active, false);
  assert.equal(t.game.route, null);
});

test('boss spacing skips unsafe routes and still fights if there is nowhere to retreat', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 11, 10, { mobType: 2 });
  // Away from the boss but next to the gate is not safe. All other routes are blocked
  // or try to go through the boss before ending at a safe-looking destination.
  t.scene.info = { trans: [{ x: 7, y: 10, closed: false }] };
  const straight = t.game.findRoute;
  t.game.findRoute = (x, y) => x < 10 ? straight(x, y) : [10, 10, 11, 10, x, y];
  t.startMap({ elites: true }, undefined, null, false, true);
  t.step();
  t.step();
  assert.deepEqual(t.routes, []);
  assert.deepEqual(t.attempts, [[11, 1], [11, 3]], 'no safe retreat does not stop skill rotation');
});

test('boss spacing is opt-in and does not retreat from a boss already at range', async () => {
  for (const [bossSpacing, tx] of [[false, 11], [true, 14]]) {
    const t = fixture((await loadPage).combatPage);
    t.addMonster(11, tx, 10, { mobType: 2 });
    t.startMap({ elites: true }, undefined, null, false, bossSpacing);
    t.step();
    t.step();
    assert.deepEqual(t.attempts, [[11, 1], [11, 3]]);
    assert.deepEqual(t.routes, []);
  }
});

test('the boss phase keeps hitting a boss left at 0 HP, counts it, and lets it go after 30 s', async () => {
  const t = fixture((await loadPage).combatPage);
  const boss = t.addMonster(12, 12, 10, { mobType: 2 });
  t.addMonster(13, 11, 10, { hp: 0 });
  t.startMap({ normals: true, elites: true, idle: 'rally' }, undefined, null, false, true);
  t.step();
  assert.deepEqual(t.attempts, [[12, 1]]);
  boss.hp = 0;
  t.step(300);
  t.step(300);
  assert.deepEqual(t.attempts.map(([id]) => id), [12, 12, 12], 'alive in the client at 0 HP, so still hit');
  assert.deepEqual(t.routes, [], 'no retreat from a defeated boss');
  assert.deepEqual([progressOf(t).elites, progressOf(t).bossDown], [1, true], 'counted once, at 0 HP');
  play(t, t.game.nowMs + 30_000);
  const hits = t.attempts.length;
  t.step(300);
  assert.equal(t.attempts.length, hits, 'not hit after 30 s at 0 HP');
  assert.deepEqual([progressOf(t).elites, progressOf(t).bossDown], [1, false]);
});

test('outside map clearing, and for normal monsters, 0 HP is not a target', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(12, 12, 10, { mobType: 2, hp: 0 });
  t.addMonster(13, 11, 10, { hp: 0 });
  t.command('start');
  t.step();
  assert.deepEqual(t.attempts, []);
});

test('map clearing reports the dungeon HUD count, and nothing without a visible one', async () => {
  const t = fixture((await loadPage).combatPage);
  t.startMap();
  assert.equal(progressOf(t).hud, null);
  t.hud(['Thời gian phó bản: 0 giờ 0 phút 14 giây'], ['BOSS: 3/8   Đã hạ: 410/1208']);
  assert.deepEqual(progressOf(t).hud, { killed: 410, total: 1208, stage: 'BOSS', round: 3, rounds: 8 });
  t.hud(['Đã hạ: 12/1208']);
  assert.deepEqual(progressOf(t).hud, { killed: 12, total: 1208, stage: null, round: null, rounds: null }, 'no boss wave yet');
  t.hud(['BOSS: 1/8   Đã hạ: 10/1208', false]);
  assert.equal(progressOf(t).hud, null, 'a hidden HUD');
  t.hud(['Đã hạ: 1300/1208']);
  assert.equal(progressOf(t).hud, null, 'a count past the total');
});

test('Vạn Thú needs four continuous minutes without a living monster, even if one cannot be attacked', async () => {
  const { vanThuClear, VAN_THU_EMPTY_MS } = await import('../../extension/routines/dungeon.mjs');
  const t = fixture((await loadPage).combatPage);
  assert.equal(t.startMap({ watchEmpty: true, elites: true }).active, true);
  function advance(ms) {
    for (let left = ms; left > 0; left -= 500) {
      t.step(Math.min(left, 500));
      assert.equal(t.command('status').active, true);
    }
    return progressOf(t);
  }
  assert.equal(vanThuClear(advance(VAN_THU_EMPTY_MS - 500)), null);
  const monster = t.addMonster(11, 12, 10, { noHit: true });
  assert.equal(advance(500).emptyMs, 0);
  monster.hp = 0;
  assert.equal(advance(500).emptyMs, 0, 'the first empty sample begins a new interval');
  assert.equal(vanThuClear(advance(VAN_THU_EMPTY_MS - 1)), null);
  assert.equal(vanThuClear(advance(1)), 'searched');
});

const guardMap = (spot = { tx: 10, ty: 10 }) => ({ sceneId: 1, name: 'Vạn thú tập kích', bossNames: [], normals: true, elites: true,
  idle: 'guard', watchEmpty: true, spot });

test('guarding holds its tile: no sweep, nothing chased out of range, and back onto the tile after each fight', async () => {
  const t = fixture((await loadPage).combatPage);
  const far = t.addMonster(11, 30);
  assert.equal(t.startWith({ targetMode: 'monsters', range: 6, map: guardMap() }).active, true);
  t.step();
  t.step(500);
  assert.deepEqual([t.routes, t.attempts], [[], []], 'a monster 20 tiles out is left to come closer');
  assert.match(t.command('status').message, /Đang giữ ô \(10, 10\)/);
  assert.equal(progressOf(t).emptyMs, 0, 'a living monster in sight, even out of range, is not an empty map');

  far.tx = 15;
  t.step();
  t.step(160);
  assert.equal(t.routes.length, 1, 'approaches once it is in range');
  t.walk();
  t.step();
  t.step();
  assert.ok(t.attempts.some(([id]) => id === far.id));
  assert.notDeepEqual([t.player.tx, t.player.ty], [10, 10]);

  far.dead = true;
  t.step(300);
  assert.equal(t.routes.length, 2);
  assert.deepEqual(t.routes[1].slice(-2), [10, 10], 'walks back onto the guarded tile');
  assert.match(t.command('status').message, /Đang về ô \(10, 10\)/);
  t.walk();
  t.step(300);
  assert.equal(t.routes.length, 2);
  assert.match(t.command('status').message, /Đang giữ ô \(10, 10\)/);
});

test('guarding needs its tile, a range, and no gate or order', async () => {
  const { combatPage } = await loadPage;
  for (const [settings, message] of [
    [{ range: 6, map: guardMap({ tx: 11, ty: 10 }) }, /Hãy đứng ở ô \(11, 10\)/],
    [{ range: 0, map: guardMap() }, /phạm vi/],
    [{ range: 6, map: { ...guardMap(), spot: undefined } }, /dọn bản đồ không hợp lệ/],
    [{ range: 6, map: { ...guardMap(), gate: { tx: 1, ty: 1 } } }, /dọn bản đồ không hợp lệ/],
  ]) {
    const t = fixture(combatPage);
    const started = t.startWith({ targetMode: 'monsters', ...settings });
    assert.equal(started.active, false);
    assert.match(started.message, message);
  }
});

test('map clearing reports a HUD that shows only its rounds, as in Lưỡng Nghi', async () => {
  const t = fixture((await loadPage).combatPage);
  t.startMap();
  t.hud(['Sau khi đánh hết tất cả quái xem như vượt ải thành công.'], ['Lượt: 3/5']);
  assert.deepEqual(progressOf(t).hud, { killed: null, total: null, stage: 'Lượt', round: 3, rounds: 5 });
  t.hud(['BOSS: 5/5']);
  assert.deepEqual(progressOf(t).hud, { killed: null, total: null, stage: 'BOSS', round: 5, rounds: 5 });
  t.hud(['Lượt: 6/5']);
  assert.equal(progressOf(t).hud, null, 'a round past the last');
});

test('any monster the client does not mark as a boss counts as normal while clearing', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 12, 10, { mobType: 1 });
  t.startMap();
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
});

test('a boss that attacks while clearing is fought back', async () => {
  const t = fixture((await loadPage).combatPage);
  const boss = t.addMonster(12, 12, 10, { mobType: 2 });
  t.startMap();
  t.bus.emit('combat:hit', { targetId: 3, attackerId: 12 });
  t.step();
  assert.deepEqual(t.attempts, [[12, 1]]);
  boss.dead = true;
  t.step();
  assert.deepEqual(progressOf(t).elites, 1);
});

test('where bosses come last, clearing never hits a boss, and stops if one attacks', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(12, 11, 10, { mobType: 2, name: 'Chủ Lưỡng Nghi' });
  t.addMonster(13, 12, 10, { name: 'Thủ Vệ Lưỡng Nghi' });
  t.startMap({ name: 'Lưỡng Nghi Trận', bossNames: ['Chủ Lưỡng Nghi'], bossesLast: true });
  t.step();
  assert.deepEqual(t.attempts, [[13, 1]], 'the boss is closer, but only the guard is a target');
  t.bus.emit('combat:hit', { targetId: 3, attackerId: 12 });
  const status = t.command('status');
  assert.equal(status.active, false);
  assert.equal(status.message, 'Chủ Lưỡng Nghi đã tấn công trước lượt của nó. Tự Đánh đã dừng.');
  t.step();
  assert.deepEqual(t.attempts, [[13, 1]], 'never fought back');
});

test('bosses can only come last in a phase that skips them', async () => {
  const t = fixture((await loadPage).combatPage);
  assert.equal(t.startMap({ elites: true, bossesLast: true }).message, 'Cài đặt dọn bản đồ không hợp lệ.');
  assert.equal(t.startMap({ bossesLast: 'yes' }).message, 'Cài đặt dọn bản đồ không hợp lệ.');
});

test('liveInRange counts targetable living monsters around the anchor, not the player', async () => {
  const { combatPage } = await import('../../extension/game/combat-page.mjs');
  const t = fixture(combatPage);
  const first = t.addMonster(11, 12);
  t.addMonster(12, 16, 16);
  t.addMonster(13, 17);
  t.addMonster(14, 11, 10, { hp: 0 });
  t.addMonster(15, 11, 10, { dead: true });
  t.addMonster(16, 11, 10, { noHit: true });
  t.addMonster(17, 11, 10, { mobType: 2 });
  t.addMonster(18, 11, 10, { kind: 1 });
  t.addMonster(19, 11);
  t.game.canAttack = actor => actor.id !== 19;
  assert.equal(t.startWith({ range: 6, elites: false }).liveInRange, 2);
  t.player.tx = 17;
  first.hp = 0;
  assert.equal(t.command('status').liveInRange, 1);
  t.command('stop');
  assert.equal('liveInRange' in t.startWith({ wholeMap: true }), false);
  t.command('stop');
  assert.equal('liveInRange' in t.startMap(), false);
  t.command('stop');
});

test('single-target clearing waits for a ready single-target attack but still buffs itself', async () => {
  const { combatPage } = await import('../../extension/game/combat-page.mjs');
  const t = fixture(combatPage);
  t.addMonster(11, 11);
  // A targeted area attack also has to be skipped, not just the hotbar's mode-0 attack.
  t.equip(3, 8, { def: { id: 8, mode: 1, range: 4, maxTargets: 8 } });
  t.equip(4, 9, { def: { id: 9, mode: 1, range: 4 } });
  t.equip(5, 52008);
  const single = t.game.skillBar.bar[0].known;
  single.cdEnd = 2300;
  assert.equal(t.startMap({}, undefined, null, false, false, false, true).active, true);
  t.step();
  t.step(1050);
  assert.deepEqual(t.attempts, [[0, 52008]]);
  t.step(200);
  t.step();
  assert.deepEqual(t.attempts, [[0, 52008], [11, 1]]);
});

test('single-target clearing can wait with only area skills equipped', async () => {
  const { combatPage } = await import('../../extension/game/combat-page.mjs');
  const t = fixture(combatPage);
  t.addMonster(11, 11);
  t.game.skillBar.bar[0] = null;
  assert.equal(t.startWith({ singleTarget: true }).active, true);
  t.step();
  assert.deepEqual(t.attempts, []);
  assert.equal(t.saveProgress().active, true);
});

test('ordered clearing picks the nearest match, ignores retaliation, and stands still when done', async () => {
  const { combatPage } = await import('../../extension/game/combat-page.mjs');
  const t = fixture(combatPage);
  const boss = t.addMonster(11, 11, 10, { name: 'Khôi Khôi', mobType: 2 });
  t.addMonster(12, 10, 10, { name: 'Khôibạch' });
  t.addMonster(13, 14, 10, { name: 'Thủ Vệ' });
  const guard = t.addMonster(14, 13, 10, { name: '【Trận】 THU\u0309   VỆ (Đỏ)' });
  const start = t.startMap({ order: ['  thủ vệ ', 'khôi'] }, undefined, lootSettings(['money']));
  assert.equal(start.orderIndex, 0);
  assert.equal(start.orderDone, false);
  t.bus.emit('combat:hit', { attackerId: boss.id, targetId: 3 });
  t.step();
  assert.deepEqual(t.attempts, [[14, 1]]);
  guard.dead = true;
  t.step();
  assert.deepEqual(t.attempts, [[14, 1], [11, 3]]);
  assert.equal(t.saveProgress().orderIndex, 1);
  assert.equal(t.saveProgress().orderDone, false);
  boss.hp = 0;
  t.ground.items.set(99, { id: 99, itemId: 0, tx: 12, ty: 10 });
  t.step(500);
  t.step(500);
  const status = t.saveProgress();
  assert.equal(status.active, true);
  assert.equal(status.orderIndex, 2);
  assert.equal(status.orderDone, true);
  assert.deepEqual(t.attempts, [[14, 1], [11, 3]]);
  assert.deepEqual(t.routes, []);
});

test('ordered clearing does not advance when the current monster leaves sight', async () => {
  const { combatPage } = await import('../../extension/game/combat-page.mjs');
  const t = fixture(combatPage);
  t.addMonster(11, 12, 10, { name: 'Thủ Vệ' });
  t.addMonster(12, 11, 10, { name: 'Khôi Khôi' });
  t.startMap({ order: ['Thủ Vệ', 'khôi'] });
  t.step();
  t.scene.chars.delete(11);
  t.step();
  assert.equal(t.saveProgress().orderIndex, 0);
  assert.deepEqual(t.attempts, [[11, 1]]);
});

test('combat validates single-target and normalized order settings', async () => {
  const { combatPage } = await import('../../extension/game/combat-page.mjs');
  const t = fixture(combatPage);
  for (const order of [null, 'khôi', [4], [' [Khôi] '], Array(1)]) {
    assert.equal(t.startMap({ order }).message, 'Cài đặt dọn bản đồ không hợp lệ.');
  }
  assert.equal(t.startWith({ singleTarget: 'true' }).message, 'Cài đặt dọn bản đồ không hợp lệ.');
});

test('with nothing in sight, clearing sweeps the map and reports a lap that found nothing', async () => {
  const t = fixture((await loadPage).combatPage);
  // A 32×16 map has two waypoints, (8, 8) and (24, 8). The character starts 2 tiles from the first.
  t.startMap({}, [32, 16]);
  t.step();
  assert.deepEqual(t.routes[0].slice(-2), [22, 8], 'one short leg toward the next waypoint');
  assert.match(t.command('status').message, /Đang quét bản đồ/);
  const monster = t.addMonster(11, 22, 9);
  t.walk();
  t.step();
  assert.deepEqual(t.attempts, [[11, 1]]);
  monster.dead = true;
  t.step();
  assert.deepEqual(progressOf(t).emptySweeps, 0, 'a lap that saw a monster does not count');
  assert.deepEqual(t.routes.at(-1).slice(-2), [10, 8], 'walks back toward the first waypoint');
  t.walk();
  t.step();
  assert.deepEqual(progressOf(t).emptySweeps, 1, 'the first clean lap after the fight counts');
  assert.equal(t.command('status').active, true, 'the runner decides when the map is clear');
});

test('the sweep keeps away from the gates, where standing still would ask to go through', async () => {
  const t = fixture((await loadPage).combatPage);
  // A 32×32 map snakes (8, 8), (24, 8), (24, 24), (8, 24). A gate at (25, 9) rules out (24, 8), so after
  // the first waypoint, 2 tiles away, the sweep heads for (24, 24).
  t.scene.info = { trans: [{ x: 25, y: 9 }] };
  t.startMap({}, [32, 32]);
  t.step();
  assert.deepEqual(t.routes[0].slice(-2), [22, 22]);
});

test('Doanh Trại clicks only Hủy bỏ once per leave prompt and keeps fighting', async () => {
  const t = fixture((await loadPage).combatPage);
  t.game.sceneId = 20119;
  t.addMonster(11, 11);
  let confirms = 0;
  let cancels = 0;
  const visible = () => [{}];
  const buttons = [
    { textContent: 'Xác nhận', getClientRects: visible, click() { confirms++; } },
    { textContent: 'Hủy bỏ', getClientRects: visible, click() { cancels++; } },
  ];
  const prompt = {
    textContent: 'Đồng ý rời khỏi bản đồ?Xác nhậnHủy bỏ',
    getClientRects: visible, querySelectorAll: () => buttons,
  };
  let alerts = [];
  t.dom.querySelectorAll = selector => selector === '.pb-alert' ? alerts : [];
  assert.equal(t.startMap({ sceneId: 20119 }).active, true);
  alerts = [{ ...prompt, textContent: 'Dùng 1 Hoa Hồng?Xác nhậnHủy bỏ' }];
  t.step();
  assert.equal(cancels, 0);
  alerts = [prompt];
  t.step();
  t.step();
  assert.equal(cancels, 1, 'does not click the same prompt again');
  alerts = [{ ...prompt }];
  t.step();
  assert.equal(cancels, 2, 'a new leave prompt is dismissed');
  assert.equal(confirms, 0);
  assert.equal(t.command('status').active, true);
  assert.ok(t.attempts.length > 0);
  t.command('stop');
  alerts = [{ ...prompt }];
  t.step();
  assert.equal(cancels, 2, 'does not answer after clearing stops');
});

test('map clearing given its next gate reports whether the server has opened it', async () => {
  const { combatPage } = await loadPage;
  let t = fixture(combatPage);
  const gate = { x: 30, y: 5, closed: true };
  t.scene.info = { id: 1, trans: [{ x: 6, y: 27, closed: false }, gate] };
  t.startMap({ gate: { tx: 30, ty: 5 } });
  assert.equal(progressOf(t).gateOpen, false);
  gate.closed = false;
  assert.equal(progressOf(t).gateOpen, true);
  delete gate.closed;
  assert.equal(progressOf(t).gateOpen, null, 'not yet listed by the server');
  t.scene.info = {};
  assert.equal(progressOf(t).gateOpen, null);

  t = fixture(combatPage);
  t.startMap();
  assert.equal('gateOpen' in progressOf(t), false, 'without a gate to watch');
  t = fixture(combatPage);
  assert.equal(t.startMap({ gate: { tx: -1, ty: 5 } }).message, 'Cài đặt dọn bản đồ không hợp lệ.');
  t = fixture(combatPage);
  assert.equal(t.startMap({ gate: null }).message, 'Cài đặt dọn bản đồ không hợp lệ.');
});

test('map clearing reports the phó bản reward notice once, and records it for this run and map', async () => {
  const { combatPage } = await loadPage;
  const reward = 'Phần thưởng phó bản đã gửi vào thư (nhận x2 nhờ Võ Lâm Lệnh (Tuần))';
  const key = Symbol.for('auto-mct.dungeon-reward');
  let t = fixture(combatPage);
  t.startMap();
  t.bus.emit('notice', { type: 7, text: reward });
  assert.equal(progressOf(t).rewardedMs, null, 'only a notice from the server');
  t.bus.emit('notice', { type: 7, text: 'Bạn đã rời phó bản, không nhận phần thưởng', srv: true });
  assert.equal(progressOf(t).rewardedMs, null);
  t.bus.emit('notice', { type: 7, text: reward, srv: true });
  assert.deepEqual(JSON.parse(JSON.stringify(t.win[key])), { runId: 'trial', sceneId: 1 });
  t.step(500);
  t.bus.emit('notice', { type: 7, text: reward, srv: true });
  assert.equal(progressOf(t).rewardedMs, 500, 'timed from the first notice');
  assert.equal(t.command('status').events.filter(event => event.text === 'Đã nhận phần thưởng phó bản.').length, 1);

  t = fixture(combatPage);
  t.startMap();
  t.game.loading = true;
  t.bus.emit('notice', { type: 7, text: reward, srv: true });
  assert.equal(progressOf(t).rewardedMs, null, 'not while another map loads');
  assert.equal(t.win[key], undefined);

  t = fixture(combatPage);
  t.startWith({ targetMode: 'monsters', range: 6 });
  t.bus.emit('notice', { type: 7, text: reward, srv: true });
  assert.equal(t.win[key], undefined, 'ordinary training ignores it');
});

test('the boss phase waits in the middle of the map, then where the last boss stood', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(11, 12);
  t.startMap({ normals: false, elites: true, idle: 'rally' }, [40, 30]);
  t.step();
  assert.deepEqual(t.attempts, [], 'normal monsters are left alone');
  assert.deepEqual(t.routes[0].slice(-2), [20, 15]);
  t.walk();
  t.step();
  assert.match(t.command('status').message, /Đang chờ boss tiếp theo/);
  play(t, t.game.nowMs + 5000);
  assert.ok(progressOf(t).idleMs >= 5000);
  const boss = t.addMonster(12, 26, 15, { mobType: 2 });
  t.step();
  assert.equal(t.scene.target, boss);
  assert.equal(progressOf(t).idleMs, 0);
  t.walk();
  t.step();
  assert.deepEqual(t.attempts, [[12, 1]]);
  boss.dead = true;
  t.step();
  assert.deepEqual(progressOf(t).elites, 1);
  t.step();
  assert.deepEqual(t.routes.at(-1).slice(-2), [26, 15], 'the next boss is expected where this one stood');
});

test('map clearing refuses another map, mixed settings, or a map with nowhere to search', async () => {
  const { combatPage } = await loadPage;
  const t = fixture(combatPage);
  t.addMonster(11, 12);
  assert.equal(t.startMap({ sceneId: 20032 }).message, 'Hãy vào Khu Liên Trảm trước.');
  assert.equal(t.startMap({ normals: false, elites: false }).message, 'Cài đặt dọn bản đồ không hợp lệ.');
  assert.equal(t.startMap({ idle: 'wander' }).message, 'Cài đặt dọn bản đồ không hợp lệ.');
  assert.match(t.startMap({}, [0, 120]).message, /kích thước bản đồ/);

  const lost = fixture(combatPage);
  Object.assign(lost.player, { tx: 16, ty: 15 });
  lost.game.findRoute = () => null;
  lost.startMap({}, [32, 16]);
  lost.step();
  assert.equal(lost.command('status').message, 'Không có đường để quét phần còn lại của bản đồ.');
  assert.equal(lost.command('status').active, false);
});

test('whole map chases a player anywhere on the map, past every range, and never walks back', async () => {
  const t = fixture((await loadPage).combatPage);
  Object.assign(t.scene.grid, { w: 160, h: 160 });
  const rival = t.addMonster(20, 150, 10, { kind: 1, name: 'Keo Quai' });
  t.addMonster(11, 12);
  assert.equal(t.startWith({ targetMode: 'playersOnly', wholeMap: true, range: 0 }).active, true, 'the range is not used');
  t.step();
  assert.equal(t.scene.target, rival, 'a player 140 tiles away is a target');
  assert.equal(t.routes.at(-1).at(-2), 147, 'walks until the player is in skill range');
  t.walk();
  t.step();
  assert.deepEqual(t.attempts, [[20, 1]]);
  rival.dead = true;
  t.step(300);
  assert.equal(t.command('status').active, true);
  assert.doesNotMatch(t.command('status').message, /Returning/);
  assert.equal(t.attempts.length, 1, 'never targets a monster');
});

test('Ưu tiên đánh Boss takes a boss (mobType 3) before a nearer player, on the whole map only', async () => {
  const t = fixture((await loadPage).combatPage);
  Object.assign(t.scene.grid, { w: 160, h: 160 });
  t.addMonster(11, 11, 10, { kind: 1, name: 'Đối Thủ' });
  t.addMonster(12, 12, 10, { name: 'Quái Thường' });
  const boss = t.addMonster(13, 16, 10, { name: 'Boss Đấu Trường', mobType: 3 });
  assert.equal(t.startWith({ targetMode: 'playersOnly', wholeMap: true, bossFirst: true }).active, true);
  t.step();
  assert.equal(t.scene.target, boss);
  boss.dead = true;
  t.step(300);
  t.step(300);
  assert.equal(t.scene.target?.id, 11, 'then the player; a normal monster is never a target');
  for (const settings of [
    { targetMode: 'all', wholeMap: true, bossFirst: true }, { targetMode: 'playersOnly', range: 20, bossFirst: true },
    { targetMode: 'playersOnly', wholeMap: true, bossFirst: 'yes' },
  ]) {
    assert.match(fixture((await loadPage).combatPage).startWith(settings).message, /Ưu tiên đánh Boss không hợp lệ/);
  }
});

test('whole map sweeps the map for players with nobody in sight', async () => {
  const t = fixture((await loadPage).combatPage);
  // A 24×16 map has two waypoints, (8, 8) and (23, 8). The character starts 2 tiles from the first,
  // and within 4 of the middle, (12, 8), so the hunt has been there already.
  Object.assign(t.scene.grid, { w: 24, h: 16 });
  assert.equal(t.startWith({ targetMode: 'playersOnly', wholeMap: true }).active, true);
  t.step();
  assert.deepEqual(t.routes[0].slice(-2), [22, 8], 'one short leg toward the next waypoint');
  assert.match(t.command('status').message, /Đang quét bản đồ tìm người chơi/);
  t.addMonster(20, 22, 9, { kind: 1 });
  t.walk();
  t.step();
  assert.deepEqual(t.attempts, [[20, 1]], 'fights the player the sweep found');
});

test('whole map widens players-first past its player range', async () => {
  const t = fixture((await loadPage).combatPage);
  Object.assign(t.scene.grid, { w: 160, h: 160 });
  t.addMonster(11, 12);
  const rival = t.addMonster(20, 100, 10, { kind: 1 });
  assert.equal(t.startWith({ targetMode: 'players', wholeMap: true, range: 6, playerRange: 15 }).active, true);
  t.step();
  assert.equal(t.scene.target, rival, 'outranks a monster in reach, 90 tiles away');
});

test('Tự PK on the whole map goes to where a player was last seen, then the middle, then sweeps', async () => {
  const t = fixture((await loadPage).combatPage);
  Object.assign(t.scene.grid, { w: 64, h: 64 });
  const rival = t.addMonster(20, 20, 10, { kind: 1, name: 'Keo Quai' });
  assert.equal(t.startWith({ targetMode: 'playersOnly', wholeMap: true, leaseMs: 3_600_000 }).active, true);
  t.step();
  assert.equal(t.scene.target, rival);
  rival.tx = 24;
  t.step();
  t.scene.list.length = 0;
  t.scene.chars.delete(rival.id);
  t.step();
  t.step();
  assert.deepEqual([...t.routes.at(-1)].slice(-2), [22, 10], 'a short leg toward the tile it was last seen on');
  assert.equal(t.command('status').message, 'Đang tới chỗ vừa thấy người chơi…');
  t.walk();
  t.step();
  assert.equal(t.command('status').message, 'Đang ra giữa bản đồ tìm người chơi…', 'within 2 tiles, the spot is done');
  assert.deepEqual([...t.routes.at(-1)].slice(-2), [32, 22]);
  t.walk();
  t.step();
  assert.deepEqual([...t.routes.at(-1)].slice(-2), [32, 32], 'legs on to the middle');
  t.walk();
  t.step();
  assert.equal(t.command('status').message, 'Đang quét bản đồ tìm người chơi…', 'then the sweep');
  assert.equal(t.routes.length, 5, 'the approach, one leg to the spot, two to the middle, and a sweep leg');
  t.walk(2);
  const newcomer = t.addMonster(21, t.player.tx + 6, t.player.ty, { kind: 1 });
  t.step();
  assert.equal(t.scene.target, newcomer, 'a player seen mid-leg is taken on the next tick');
});

test('Tự PK forgets a sighting after 30 s and goes to the middle once per stretch with nobody in sight', async () => {
  const t = fixture((await loadPage).combatPage);
  Object.assign(t.scene.grid, { w: 64, h: 64 });
  const rival = t.addMonster(20, 20, 10, { kind: 1 });
  t.startWith({ targetMode: 'playersOnly', wholeMap: true, leaseMs: 3_600_000 });
  t.step();
  t.scene.list.length = 0;
  t.scene.chars.delete(rival.id);
  t.step(30_001);
  t.step();
  assert.equal(t.command('status').message, 'Đang ra giữa bản đồ tìm người chơi…');
  t.player.tx = t.player.ty = 30;
  t.game.route = t.player.path = null;
  t.player.moving = false;
  t.step();
  assert.equal(t.command('status').message, 'Đang quét bản đồ tìm người chơi…', 'within 4 tiles of the middle');
  t.game.route = t.player.path = null;
  t.player.moving = false;
  t.player.tx = t.player.ty = 10;
  t.step();
  assert.equal(t.command('status').message, 'Đang quét bản đồ tìm người chơi…', 'not again in the same stretch');
  const other = t.addMonster(21, 14, 14, { kind: 1 });
  t.step();
  assert.equal(t.scene.target, other);
  other.dead = true;
  t.game.route = t.player.path = null;
  t.player.moving = false;
  t.step();
  assert.equal(t.command('status').message, 'Đang ra giữa bản đồ tìm người chơi…', 'a new stretch, and a dead player is not looked for');
});

test('Tự PK prefers a player who hit us in the last 6 s over a nearer idle one', async () => {
  const t = fixture((await loadPage).combatPage);
  t.addMonster(20, 16, 10, { kind: 1 });
  const attacker = t.addMonster(21, 25, 10, { kind: 1, name: 'Ke Danh' });
  t.startWith({ targetMode: 'playersOnly', range: 20, leaseMs: 3_600_000 });
  t.bus.emit('combat:hit', { attackerId: 21, targetId: 3, dmg: 5 });
  t.step();
  assert.equal(t.scene.target, attacker, '15 × 0.35 beats 6');
  t.step(6100);
  assert.equal(t.scene.target?.id, 20, 'after 6 s, 15 × 0.6 for the current target loses to 6');
});

test('Tự PK weighs an attacker instead of fighting back outright; players-first still fights back', async () => {
  const { combatPage } = await loadPage;
  for (const [targetMode, expected] of [['playersOnly', 20], ['players', 21]]) {
    const t = fixture(combatPage);
    t.addMonster(20, 11, 10, { kind: 1 });
    t.addMonster(21, 25, 10, { kind: 1 });
    t.startWith({ targetMode, range: 20, playerRange: 20 });
    t.step();
    assert.equal(t.scene.target?.id, 20, targetMode);
    t.bus.emit('combat:hit', { attackerId: 21, targetId: 3, dmg: 5 });
    t.step(300);
    assert.equal(t.scene.target?.id, expected, targetMode);
  }
});

test('Tự PK keeps its target over a slightly nearer player, but not a much nearer one', async () => {
  const t = fixture((await loadPage).combatPage);
  const first = t.addMonster(20, 16, 10, { kind: 1 });
  t.startWith({ targetMode: 'playersOnly', range: 20 });
  t.step();
  assert.equal(t.scene.target, first);
  t.addMonster(21, 15, 10, { kind: 1 });
  t.step(300);
  assert.equal(t.scene.target, first, '6 × 0.6 beats 5');
  const near = t.addMonster(22, 13, 13, { kind: 1 });
  t.step(300);
  assert.equal(t.scene.target, near, '3 beats 6 × 0.6, though neither is in reach');
});

test('Tự PK prefers a player below 35% HP; other modes keep the nearest', async () => {
  const { combatPage } = await loadPage;
  for (const [targetMode, expected] of [['playersOnly', 21], ['players', 20], ['all', 20]]) {
    const t = fixture(combatPage);
    t.addMonster(20, 16, 10, { kind: 1, maxHp: 100 });
    t.addMonster(21, 18, 10, { kind: 1, hp: 30, maxHp: 100 });
    t.startWith({ targetMode, range: 20, playerRange: 20 });
    t.step();
    assert.equal(t.scene.target?.id, expected, targetMode);
  }
});

test('Tự PK jumps at a player seen during a sweep leg without waiting for the leg to end', async () => {
  const t = fixture((await loadPage).combatPage);
  Object.assign(t.scene.grid, { w: 24, h: 16 });
  t.startWith({ targetMode: 'playersOnly', wholeMap: true, jumpToPlayers: true });
  t.step();
  assert.deepEqual(t.routes[0].slice(-2), [22, 8], 'a sweep leg');
  t.walk(2);
  const rival = t.addMonster(20, 22, 8, { kind: 1, name: 'Keo Quai' });
  t.step();
  assert.equal(t.scene.target, rival);
  assert.equal(t.halts, 1, 'the leg is halted at once');
  t.step();
  t.step(300);
  assert.equal(t.jumps.length, 1, 'then jumps once settled');
  assert.equal(t.routes.length, 1, 'with no walk toward the player first');
  assert.match(t.command('status').message, /Đang nhảy tới Keo Quai/);
});

test('whole map refuses map clearing, a malformed switch, or a map of unknown size', async () => {
  const { combatPage } = await loadPage;
  const t = fixture(combatPage);
  assert.match(t.startWith({ wholeMap: true }).message, /kích thước bản đồ/);
  Object.assign(t.scene.grid, { w: 160, h: 160 });
  assert.equal(t.startWith({ wholeMap: 'yes' }).message, 'Cài đặt Toàn bản đồ không hợp lệ.');
  assert.equal(t.startWith({
    wholeMap: true,
    map: { sceneId: 1, name: 'Khu Liên Trảm', bossNames: [], normals: true, elites: false, idle: 'sweep' },
  }).message, 'Cài đặt Toàn bản đồ không hợp lệ.');
});

test('a start refused while moving says it can be retried', async () => {
  const t = fixture((await loadPage).combatPage);
  t.player.moving = true;
  const result = t.startMap();
  assert.equal(result.retry, true);
  assert.match(result.message, /Hãy đứng yên/);
  assert.equal(t.command('start', 'other', 'all').retry, true);
});

test('on Vân Đài, Players only jumps to a player no walk reaches with jumping off, and walks where it can', async () => {
  const { combatPage } = await loadPage;
  for (const [sceneId, cutOff, jumps] of [[20215, true, 1], [20215, false, 0], [20222, true, 0]]) {
    const t = fixture(combatPage);
    t.game.sceneId = sceneId;
    Object.assign(t.scene.grid, { w: 60, h: 40 });
    if (cutOff) t.game.findRoute = () => null;
    const rival = t.addMonster(20, 24, 10, { kind: 1, name: 'Keo Quai' });
    assert.equal(t.startWith({ targetMode: 'playersOnly', wholeMap: true, jumpToPlayers: false }).active, true);
    t.step();
    t.step(400);
    t.step(400);
    const label = `${sceneId}, ${cutOff ? 'cut off' : 'on foot'}`;
    assert.equal(t.jumps.length, jumps, label);
    if (jumps) {
      assert.equal(t.scene.target, rival);
      assert.match(t.command('status').message, /Đang nhảy tới Keo Quai/);
    }
    if (!cutOff) assert.ok(t.routes.length > 0, `${label}: walks`);
  }
});

// Walking back to a training spot at (60, 10) from (10, 10), with an area of 6 tiles.
const homeward = { targetMode: 'all', range: 6, home: { sceneId: 1, tx: 60, ty: 10 } };

test('on the way back to the spot, it fires at a player who attacks and walks on between shots', async () => {
  const t = fixture((await loadPage).combatPage);
  t.scene.info = { id: 1, name: 'Map' };
  const started = t.startWith(homeward);
  assert.deepEqual({ tx: started.spot.tx, ty: started.spot.ty }, { tx: 60, ty: 10 }, 'the spot stays where it was');
  assert.equal(started.liveInRange, null, 'an area not reached yet is not an empty one');
  t.addMonster(11, 12);
  t.step();
  assert.deepEqual(t.attempts, [], 'monsters along the way are passed');
  assert.deepEqual([...t.routes.at(-1).slice(-2)], [40, 10], 'legs stay under the length that makes the game mount');
  t.walk(5);
  t.addMonster(20, 17, 10, { kind: 1, name: 'Ke Cuop' });
  t.bus.emit('combat:hit', { attackerId: 20, targetId: 3 });
  t.step();
  t.step();
  assert.deepEqual(t.attempts[0], [20, 1]);
  assert.equal(t.command('status').message, 'Đánh trả Ke Cuop');
  for (const { known } of t.game.skillBar.bar) if (known) known.cdEnd = 1e9;
  t.step();
  t.step();
  assert.equal(t.player.moving, true, 'walks on while every attack cools down');
  assert.match(t.command('status').message, /Đang về chỗ luyện \(60, 10\)/);
  assert.ok(!t.command('status').events.some(event => /Bị ra ngoài/.test(event.text)));
});

test('a player out of reach on the way back is not chased', async () => {
  const t = fixture((await loadPage).combatPage);
  t.startWith({ ...homeward, targetMode: 'players', playerRange: 15 });
  t.addMonster(20, 10, 30, { kind: 1, name: 'Ke Cuop' });
  t.bus.emit('combat:hit', { attackerId: 20, targetId: 3 });
  t.step();
  t.step();
  assert.deepEqual([...t.routes.at(-1).slice(-2)], [40, 10]);
  assert.deepEqual(t.attempts, []);
});

test('it trains as soon as the area has something to fight, and otherwise walks on to the spot', async () => {
  const { combatPage } = await loadPage;
  const quiet = fixture(combatPage);
  quiet.startWith({ ...homeward, targetMode: 'monsters' });
  for (let i = 0; i < 12; i++) { quiet.step(); if (quiet.player.moving) quiet.walk(); }
  assert.deepEqual([quiet.player.tx, quiet.player.ty], [60, 10]);
  assert.match(quiet.command('status').message, /Đang chờ quái/);
  assert.equal(quiet.command('status').liveInRange, 0);

  const busy = fixture(combatPage);
  busy.startWith({ ...homeward, targetMode: 'monsters' });
  busy.addMonster(11, 56, 14);
  for (let i = 0; i < 12 && !busy.attempts.length; i++) { busy.step(); if (busy.player.moving) busy.walk(); }
  assert.equal(busy.attempts[0]?.[0], 11);
  assert.ok(busy.player.tx < 60, 'before reaching the spot itself');
});

test('nothing stops the walk back beside a gate', async () => {
  const t = fixture((await loadPage).combatPage);
  t.scene.info = { id: 1, name: 'Map', trans: [{ x: 10, y: 11 }] };
  t.addMonster(20, 12, 10, { kind: 1, name: 'Ke Cuop' });
  t.startWith(homeward);
  t.bus.emit('combat:hit', { attackerId: 20, targetId: 3 });
  t.step();
  assert.deepEqual(t.attempts, []);
  assert.equal(t.player.moving, true);
  t.walk(4);
  t.step();
  t.step();
  assert.equal(t.attempts[0]?.[0], 20);
});

test('killed just before Tự Đánh takes over, it goes to town like any death in training', async () => {
  const { combatPage } = await loadPage;
  const t = fixture(combatPage);
  const prompt = t.revivePrompt();
  Object.assign(t.player, { dead: true, hp: 0 });
  assert.equal(t.startWith({ targetMode: 'monsters', range: 6, townOnDeath: true }).active, false, 'an ordinary start still refuses');
  assert.equal(t.startWith({ ...homeward, townOnDeath: true }).active, true);
  t.step();
  t.step();
  assert.equal(prompt.town(), 1);
  t.game.sceneId = 2;
  t.step();
  assert.equal(t.command('status').sentToTown, true);
});

test('a training spot on another map is refused', async () => {
  const t = fixture((await loadPage).combatPage);
  assert.match(t.startWith({ ...homeward, home: { sceneId: 2, tx: 60, ty: 10 } }).message, /bản đồ khác/);
});

// Tự PK with Di chuyển bằng chuột. The fake Tự động nhảy (F4) keeps each set() call; `f4` says whether it was on.
async function steering({ f4 = false, settings = {}, before = () => {} } = {}) {
  const t = fixture((await loadPage).combatPage);
  Object.assign(t.scene.grid, { w: 60, h: 40 });
  const sets = [];
  let on = f4;
  t.game.trochien = {
    general: {
      on: flag => flag === 1 && on,
      set(flag, value, save = true) {
        sets.push([flag, value, save]);
        on = value;
      },
    },
  };
  t.f4 = { sets, get on() { return on; }, press() { on = !on; } };
  t.fly = () => {
    t.game.jump.flight = { x: t.player.tx, y: t.player.ty };
    t.player.jumping = true;
  };
  // Nothing the engine did moved the character. The tests move it without the fixture's own walk and jump.
  t.unmoved = label => assert.deepEqual([t.routes, t.jumps, t.halts], [[], [], 0], label);
  before(t);
  t.started = t.startWith({ targetMode: 'playersOnly', wholeMap: true, mouseMove: true, leaseMs: 60_000, ...settings });
  return t;
}

test('Di chuyển bằng chuột turns F4 on without saving it, and off again however the run ends', async () => {
  const ends = {
    stop: t => t.command('stop'),
    lease: t => t.step(60_000),
    map: t => { t.game.sceneId = 2; t.step(); },
    page: t => t.event('pagehide'),
  };
  for (const [name, end] of Object.entries(ends)) {
    const t = await steering();
    assert.equal(t.started.active, true, name);
    assert.deepEqual(t.f4.sets, [[1, true, false]], name);
    t.step();
    end(t);
    assert.equal(t.command('status').active, false, name);
    assert.deepEqual(t.f4.sets, [[1, true, false], [1, false, false]], name);
    t.unmoved(name);
  }
});

test('Di chuyển bằng chuột leaves F4 alone when it was already on, was turned off meanwhile, or belongs to a new game', async () => {
  let t = await steering({ f4: true });
  t.step();
  t.command('stop');
  assert.deepEqual(t.f4.sets, []);
  assert.equal(t.f4.on, true);

  t = await steering();
  t.f4.press();
  t.command('stop');
  assert.deepEqual(t.f4.sets, [[1, true, false]]);

  t = await steering();
  t.game.trochien = { general: { ...t.game.trochien.general } };
  t.command('stop');
  assert.deepEqual(t.f4.sets, [[1, true, false]]);

  // A refused start never touches it, and one without F4 runs and says so.
  t = await steering({ settings: { spare: 7 } });
  assert.equal(t.started.active, false);
  assert.deepEqual(t.f4.sets, []);
  for (const trochien of [undefined, { general: { on: () => false } }]) {
    t = await steering({ before: page => { page.game.trochien = trochien; } });
    assert.equal(t.started.active, true);
    assert.ok(t.started.events.some(event => /Không bật được Tự động nhảy \(F4\)/.test(event.text)));
  }
});

test('nothing the player does pauses Di chuyển bằng chuột, and F4 turned off mid-run doesn’t hold it', async () => {
  const t = await steering();
  t.addMonster(20, 12, 10, { kind: 1, name: 'Keo Quai' });
  const inputs = {
    walk: () => t.bus.emit('self:walk', { tay: true }),
    'client walk': () => t.bus.emit('self:walk', { tay: false }),
    jump: () => t.bus.emit('self:jump', { tay: true }),
    'F4 jump': () => t.bus.emit('self:jump', { tay: false }),
    'touch pad': () => t.bus.emit('pad:act', { kind: 'attack' }),
    arrow: () => t.event('keydown', { isTrusted: true, code: 'ArrowUp' }),
    'number key': () => t.event('keydown', { isTrusted: true, code: 'Digit1' }),
    'skill click': () => t.event('click', {
      isTrusted: true, button: 0,
      target: { closest: selector => (selector.startsWith('.skill-slot') ? { dataset: { slot: '1' } } : null) },
    }),
    'F4 off': () => t.f4.press(),
  };
  t.step();
  for (const [name, input] of Object.entries(inputs)) {
    const casts = t.attempts.length;
    input();
    t.step(400);
    assert.equal(t.attempts.length, casts + 1, name);
    assert.doesNotMatch(t.command('status').message, /Tạm dừng|Hãy tắt/, name);
  }
  assert.equal(t.command('status').active, true);
  assert.ok(!t.command('status').events.some(event => /Tạm dừng|F4/.test(event.text)));
  t.unmoved();
});

test('Di chuyển bằng chuột casts standing and in the air, never while walking on foot or at a player out of reach', async () => {
  const t = await steering();
  const rival = t.addMonster(20, 30, 10, { kind: 1, name: 'Keo Quai' });
  t.step();
  t.step(400);
  assert.deepEqual(t.attempts, []);
  assert.equal(t.command('status').message, 'Đang chờ người chơi vào tầm chiêu…');

  rival.tx = 12;
  t.step();
  assert.equal(t.attempts.length, 1, 'standing');
  assert.equal(t.command('status').message, 'Đang đánh Keo Quai');

  const walks = {
    moving: on => { t.player.moving = on; },
    route: on => { t.game.route = on ? [10, 10, 11, 10] : null; },
    keys: on => { t.game.keyWalking = on; },
    stick: on => { t.game.stickHeld = on; },
  };
  for (const [name, walk] of Object.entries(walks)) {
    const casts = t.attempts.length;
    walk(true);
    t.step(400);
    assert.equal(t.attempts.length, casts, `walking: ${name}`);
    // A jump ends the walk itself in H5, whatever is still held.
    if (name === 'moving') walk(false);
    t.fly();
    t.step(400);
    assert.equal(t.attempts.length, casts + 1, `in the air: ${name}`);
    t.game.jump.land();
    walk(false);
  }

  // Out of reach in the air, too.
  rival.tx = 30;
  t.fly();
  const casts = t.attempts.length;
  t.step(400);
  assert.equal(t.attempts.length, casts);
  t.unmoved();
});

test('Di chuyển bằng chuột ends the client’s own attack chase, waits out a pending cast, and rotates and buffs as usual', async () => {
  const t = await steering();
  t.addMonster(20, 12, 10, { kind: 1, name: 'Keo Quai' });
  t.game.autoAttack = true;
  t.step();
  assert.equal(t.game.autoAttack, false);
  t.step(400);
  assert.deepEqual(t.attempts, [[20, 1], [20, 3]], 'the skill cast longest ago goes next');

  t.game.holdCasts = true;
  t.step(400);
  t.step(400);
  assert.equal(t.attempts.length, 3, 'nothing goes out while a cast is pending');
  t.game.holdCasts = false;
  t.arrive(10);
  t.equip(3, 52008);
  t.buffDurations.set(52008, 60_000);
  t.step();
  assert.equal(t.command('status').casts, 3);
  assert.equal(t.attempts.length, 3, 'attacks hold for the due buff');
  t.step(1000);
  assert.deepEqual(t.attempts.at(-1), [0, 52008]);
  t.step(400);
  assert.equal(t.attempts.at(-1)[0], 20);
  t.unmoved();
});

test('Di chuyển bằng chuột starts while moving but not with a cast pending, and refuses settings it can’t go with', async () => {
  let t = await steering({ before: page => {
    page.fly();
    Object.assign(page.player, { moving: true });
    Object.assign(page.game, { route: [10, 10, 11, 10], keyWalking: true });
  } });
  assert.equal(t.started.active, true);
  t.unmoved();

  t = await steering({ before: page => page.recast(page.game.skillBar.bar[0].known, [10, 10, 11, 10]) });
  assert.equal(t.started.active, false);
  assert.equal(t.started.retry, true);
  assert.deepEqual(t.f4.sets, []);

  for (const settings of [
    { mouseMove: 'yes' }, { targetMode: 'players' }, { targetMode: 'monsters' }, { wholeMap: false, range: 20 },
    { wholeMap: false, range: 20, prey: { id: 14, name: 'x' } }, { bossFirst: true }, { loot: lootSettings(['money']) },
    { jumpToPlayers: true }, { interceptName: 'Đối Thủ' }, { home: { sceneId: 1, tx: 10, ty: 10 } },
  ]) {
    t = await steering({ settings });
    assert.equal(t.started.message, 'Cài đặt Di chuyển bằng chuột không hợp lệ.', JSON.stringify(settings));
    assert.deepEqual(t.f4.sets, []);
  }
});

// A right-click on the map with Di chuyển bằng chuột. `next` clicks and lets the engine react, then says who it attacks.
async function choosing(options) {
  const t = await steering(options);
  t.rightClick = async (data = {}) => {
    t.event('mousedown', { isTrusted: true, button: 2, target: { id: 'game' }, ...data });
    await new Promise(resolve => setImmediate(resolve));
  };
  t.next = async () => {
    await t.rightClick();
    t.step(400);
    return t.attempts.at(-1)[0];
  };
  return t;
}

test('a right-click moves to the next player in reach, passes everyone once, and starts over', async () => {
  const t = await choosing();
  t.addMonster(20, 11, 10, { kind: 1, name: 'A' });
  t.addMonster(21, 12, 10, { kind: 1, name: 'B' });
  t.addMonster(22, 13, 10, { kind: 1, name: 'C' });
  t.addMonster(23, 30, 10, { kind: 1, name: 'Ở xa' });
  t.addMonster(24, 11, 10, { name: 'Quái' });
  t.step();
  assert.equal(t.attempts.at(-1)[0], 20);
  const order = [];
  for (let i = 0; i < 6; i++) order.push(await t.next());
  assert.deepEqual(order, [21, 22, 20, 21, 22, 20]);
  assert.ok(t.command('status').events.some(({ text }) => text === 'Đổi mục tiêu sang B.'));
  t.unmoved();
});

test('the player chosen with a right-click stays the target over the score, the enemy list, and Đổi mục tiêu liên tục', async () => {
  for (const settings of [{}, { enemies: enemyName }, { switchTargets: true }]) {
    const t = await choosing({ settings });
    t.addMonster(20, 11, 10, { kind: 1, name: 'A' });
    t.addMonster(21, 13, 10, { kind: 1, name: 'B' });
    t.step();
    assert.equal(await t.next(), 21);
    t.addMonster(22, 11, 11, { kind: 1, name: 'Kẻ Thù', hp: 1, maxHp: 100 });
    const from = t.attempts.length;
    for (let i = 0; i < 5; i++) {
      t.bus.emit('combat:hit', { attackerId: 20, targetId: 3, dmg: 5 });
      t.step(400);
    }
    assert.deepEqual(t.attempts.slice(from).map(([id]) => id), [21, 21, 21, 21, 21], JSON.stringify(settings));
  }
});

test('a chosen player out of reach comes back as the target once in reach, and the automatic choice returns when they can’t be fought', async () => {
  const t = await choosing();
  t.addMonster(20, 11, 10, { kind: 1, name: 'A' });
  const b = t.addMonster(21, 13, 10, { kind: 1, name: 'B' });
  t.step();
  assert.equal(await t.next(), 21);
  b.tx = 30;
  t.step(400);
  assert.equal(t.attempts.at(-1)[0], 20, 'someone else meanwhile');
  b.tx = 13;
  t.step(400);
  assert.equal(t.attempts.at(-1)[0], 21, 'then the chosen one again');

  const ends = {
    dead: () => { b.dead = true; return () => { b.dead = false; }; },
    protected: () => { t.shield(21, 80001); return () => t.actorBuffs.delete(21); },
    'out of sight': () => { t.scene.chars.delete(21); return () => t.scene.chars.set(21, b); },
  };
  for (const [name, end] of Object.entries(ends)) {
    if (t.attempts.at(-1)[0] !== 21) assert.equal(await t.next(), 21, name);
    const back = end();
    t.step(400);
    assert.equal(t.attempts.at(-1)[0], 20, name);
    back();
    t.step(400);
    assert.equal(t.attempts.at(-1)[0], 20, `${name}: no longer the choice`);
  }
});

test('a chosen player is waited for while their attack is about to be ready, not left for someone else', async () => {
  const t = await choosing();
  t.addMonster(20, 11, 10, { kind: 1, name: 'A' });
  t.addMonster(21, 13, 10, { kind: 1, name: 'B' });
  // Skill 3 reaches only A; skill 1 reaches both.
  t.game.skillBar.bar[2].known.def.range = 1;
  t.step();
  assert.equal(await t.next(), 21);
  const long = t.game.skillBar.bar[0].known;
  const casts = t.attempts.length;
  long.cdEnd = t.game.nowMs + 1400;
  t.step(400);
  assert.equal(t.attempts.length, casts);
  assert.equal(t.scene.target.id, 21);
  long.cdEnd = t.game.nowMs + 9000;
  t.step(400);
  assert.equal(t.attempts.at(-1)[0], 20, 'a long wait goes to someone else');
});

test('only the player’s own right-click on the map changes the target, and one in reach alone is kept', async () => {
  const t = await choosing();
  t.addMonster(20, 11, 10, { kind: 1, name: 'A' });
  t.step();
  assert.equal(await t.next(), 20, 'the only one in reach');
  t.addMonster(21, 12, 10, { kind: 1, name: 'B' });
  for (const data of [{ button: 0 }, { button: 1 }, { isTrusted: false }, { target: { id: 'ui' } }, { target: null }]) {
    await t.rightClick(data);
    t.step(400);
    assert.equal(t.attempts.at(-1)[0], 20, JSON.stringify(data));
  }
  assert.equal(await t.next(), 21);
  t.command('stop');
  await t.rightClick();

  // Without Di chuyển bằng chuột the right button isn't taken, and a spared player is never next.
  const auto = await hunting({});
  auto.addMonster(21, 13, 10, { kind: 1, name: 'B' });
  auto.step();
  auto.event('mousedown', { isTrusted: true, button: 2, target: { id: 'game' } });
  auto.step(400);
  assert.deepEqual(auto.attempts.map(([id]) => id), [20, 20]);
  const spared = await choosing({ settings: { spare: { names: ['B'] } } });
  spared.addMonster(20, 11, 10, { kind: 1, name: 'A' });
  spared.addMonster(21, 12, 10, { kind: 1, name: 'B' });
  spared.step();
  assert.equal(await spared.next(), 20);
});

test('the on-screen status follows the run, marks the chosen player, and goes with the run', async () => {
  const shown = [];
  const t = await choosing({ settings: { showStatus: true }, before: page => {
    page.dom.createElement = () => ({ style: {}, textContent: '', remove() { shown.splice(shown.indexOf(this), 1); } });
    page.dom.body = { append: node => shown.push(node) };
  } });
  assert.equal(shown.length, 1);
  assert.equal(shown[0].textContent, 'Tự PK · Đang tìm người chơi…');
  t.addMonster(20, 11, 10, { kind: 1, name: 'A' });
  const b = t.addMonster(21, 13, 10, { kind: 1, name: 'B' });
  t.step();
  assert.equal(shown[0].textContent, 'Tự PK · Đang đánh A');
  await t.next();
  assert.equal(shown[0].textContent, 'Tự PK · Đang đánh B (đã chọn)');
  b.tx = 30;
  t.step(400);
  assert.equal(shown[0].textContent, 'Tự PK · Đang đánh A · đã chọn B');
  t.command('stop');
  assert.deepEqual(shown, []);
  assert.equal((await steering({ settings: { showStatus: 'yes' } })).started.active, false);
});

// Tự PK with Kẻ thù, on the whole map. Player 20 is a stranger 2 tiles away, in reach of the fixture's 4-tile skills.
async function hunting({ enemies, settings = {}, before = () => {} } = {}) {
  const t = fixture((await loadPage).combatPage);
  Object.assign(t.scene.grid, { w: 64, h: 64 });
  t.stranger = t.addMonster(20, 12, 10, { kind: 1, name: 'Khách' });
  t.tag = (actor, guild) => t.scene.guildTags.set(actor.id, `[Bang hội]${guild}`);
  before(t);
  t.started = t.startWith({ targetMode: 'playersOnly', wholeMap: true, leaseMs: 3_600_000, enemies, ...settings });
  return t;
}
const enemyName = { names: ['Kẻ Thù'], guilds: [] };
const enemyGuild = { names: [], guilds: ['Huyết Minh'] };

test('Tự PK attacks a listed enemy before a nearer stranger, by name or guild, and says so', async () => {
  for (const enemies of [enemyName, enemyGuild]) {
    const t = await hunting({ enemies });
    // Live names can arrive decomposed or with spaces around them.
    const enemy = t.addMonster(21, 14, 10, { kind: 1, name: enemies === enemyName ? ` ${'Kẻ Thù'.normalize('NFD')} ` : 'Người Lạ' });
    t.tag(enemy, 'Huyết Minh');
    t.tag(t.stranger, 'Huyết Minh Khác');
    t.step();
    t.step(400);
    assert.deepEqual(t.attempts.map(([id]) => id), [21, 21]);
    assert.match(t.command('status').message, /^Đang đánh kẻ thù /);
    t.bus.emit('combat:hit', { attackerId: 21, targetId: 3, dmg: 5 });
    t.step(400);
    assert.match(t.command('status').message, /^Đánh trả /, 'fighting back is said first');
    enemy.dead = true;
    t.step(400);
    assert.equal(t.attempts.at(-1)[0], 20);
    assert.equal(t.command('status').message, 'Đang đánh Khách');
  }
});

test('Tự PK chases a listed enemy out of reach while a stranger is in reach, and picks the best among enemies', async () => {
  const t = await hunting({ enemies: { names: ['Kẻ Thù'], guilds: ['Huyết Minh'] } });
  const enemy = t.addMonster(21, 24, 10, { kind: 1, name: 'Kẻ Thù' });
  t.step();
  assert.equal(t.scene.target, enemy);
  assert.deepEqual(t.attempts, []);
  assert.equal(t.routes.length, 1, 'walks to the enemy');
  assert.equal(t.command('status').message, 'Đang tới gần Kẻ Thù…');
  const other = t.addMonster(22, 13, 10, { kind: 1, name: 'Người Lạ' });
  t.tag(other, 'Huyết Minh');
  t.step(400);
  t.step(400);
  assert.equal(t.scene.target, other, 'an enemy in reach goes before one to chase');
  assert.ok(t.attempts.every(([id]) => id === 22));
  assert.ok(t.attempts.length > 0);
});

test('with no enemy to fight, Tự PK fights strangers as before', async () => {
  const cases = {
    'none in sight': () => {},
    dead: t => { t.enemy.dead = true; },
    shielded: t => t.shield(21, 80001),
    'not attackable': t => { t.game.canAttack = actor => actor !== t.enemy; },
    'different capitals': t => { t.enemy.name = 'Kẻ thù'; },
    'part of the name': t => { t.enemy.name = 'Kẻ Thù 2'; },
  };
  for (const [name, change] of Object.entries(cases)) {
    const t = await hunting({ enemies: enemyName, before: page => {
      if (name !== 'none in sight') page.enemy = page.addMonster(21, 13, 10, { kind: 1, name: 'Kẻ Thù' });
      change(page);
    } });
    t.step();
    t.step(400);
    assert.deepEqual(t.attempts.map(([id]) => id), [20, 20], name);
    assert.equal(t.command('status').message, 'Đang đánh Khách', name);
  }
  const t = await hunting({ enemies: { names: ['Kẻ Thù'], guilds: ['Huyết Minh'] }, settings: { spare: { names: ['Kẻ Thù'] } } });
  t.tag(t.addMonster(21, 11, 10, { kind: 1, name: 'Kẻ Thù' }), 'Huyết Minh');
  t.bus.emit('combat:hit', { attackerId: 21, targetId: 3, dmg: 5 });
  t.step();
  t.step(400);
  assert.deepEqual(t.attempts.map(([id]) => id), [20, 20], 'Chừa wins over the list');
});

test('Tự PK fights a stranger for 3 s when no route reaches the enemy, then tries the enemy again', async () => {
  const t = await hunting({ enemies: enemyName });
  const enemy = t.addMonster(21, 24, 10, { kind: 1, name: 'Kẻ Thù' });
  t.game.findRoute = () => null;
  t.step();
  assert.equal(t.scene.target, enemy);
  assert.deepEqual(t.attempts, []);
  t.step();
  t.step(400);
  assert.deepEqual(t.attempts.map(([id]) => id), [20, 20]);
  t.step(3000);
  assert.equal(t.scene.target, enemy);
});

test('unreadable guild tags match no enemy and don’t stop Tự PK', async () => {
  for (const guildTags of [undefined, {}]) {
    const t = await hunting({ enemies: { names: ['Kẻ Thù'], guilds: ['Huyết Minh'] }, before: page => { page.scene.guildTags = guildTags; } });
    assert.equal(t.started.active, true);
    const enemy = t.addMonster(21, 13, 10, { kind: 1, name: 'Người Lạ' });
    t.step();
    assert.equal(t.scene.target, t.stranger);
    enemy.name = 'Kẻ Thù';
    t.step(400);
    assert.equal(t.scene.target, enemy, 'names still count');
    assert.equal(t.command('status').active, true);
  }
});

test('Di chuyển bằng chuột attacks a listed enemy first only when in reach, and never chases one', async () => {
  const t = await steering({ settings: { enemies: enemyName } });
  t.addMonster(20, 12, 10, { kind: 1, name: 'Khách' });
  const enemy = t.addMonster(21, 24, 10, { kind: 1, name: 'Kẻ Thù' });
  t.step();
  assert.deepEqual(t.attempts.map(([id]) => id), [20]);
  enemy.tx = 14;
  t.step(400);
  assert.deepEqual(t.attempts.map(([id]) => id), [20, 21]);
  assert.equal(t.command('status').message, 'Đang đánh kẻ thù Kẻ Thù');
  t.unmoved();
});

test('Tự PK goes to where an enemy was last seen before a newer sighting of someone else', async () => {
  for (const [enemies, end] of [[enemyGuild, [10, 22]], [{ names: [], guilds: [] }, [22, 10]]]) {
    const t = await hunting({ enemies, before: page => { page.scene.list.length = 0; page.scene.chars.clear(); } });
    const leave = actor => {
      t.scene.list.splice(t.scene.list.indexOf(actor), 1);
      t.scene.chars.delete(actor.id);
      // The client may drop the tag with the player.
      t.scene.guildTags.delete(actor.id);
    };
    const enemy = t.addMonster(21, 10, 30, { kind: 1, name: 'Người Lạ' });
    t.tag(enemy, 'Huyết Minh');
    t.step();
    leave(enemy);
    const stranger = t.addMonster(22, 30, 10, { kind: 1, name: 'Khách' });
    t.step();
    leave(stranger);
    t.game.route = t.player.path = null;
    t.player.moving = false;
    t.step();
    assert.equal(t.command('status').message, 'Đang tới chỗ vừa thấy người chơi…');
    assert.deepEqual([...t.routes.at(-1)].slice(-2), end);
  }
});

test('empty enemy lists leave the target order as it was', async () => {
  const order = async enemies => {
    const t = await hunting({ enemies, before: page => {
      page.addMonster(21, 13, 10, { kind: 1, hp: 30, maxHp: 100, name: 'Kẻ Thù' });
      page.addMonster(22, 24, 10, { kind: 1, name: 'Xa' });
    } });
    for (let i = 0; i < 4; i++) t.step(400);
    t.bus.emit('combat:hit', { attackerId: 22, targetId: 3, dmg: 5 });
    for (let i = 0; i < 4; i++) t.step(400);
    t.scene.chars.get(20).dead = true;
    for (let i = 0; i < 4; i++) t.step(400);
    return [t.attempts, t.routes, t.command('status').message];
  };
  const before = await order(undefined);
  assert.ok(before[0].length > 0);
  for (const enemies of [null, { names: [], guilds: [] }, { names: [' '], guilds: [''] }]) assert.deepEqual(await order(enemies), before);
});

test('malformed enemy lists, and lists outside Tự PK, are refused', async () => {
  for (const enemies of ['Kẻ Thù', [], {}, { names: ['a'] }, { names: 'a', guilds: [] }, { names: [1], guilds: [] }, { names: [], guilds: [], ids: [] }]) {
    assert.equal((await hunting({ enemies })).started.message, 'Danh sách kẻ thù không hợp lệ.', JSON.stringify(enemies));
  }
  const elsewhere = [{ targetMode: 'monsters' }, { targetMode: 'players', playerRange: 20 }, { targetMode: 'all' }, { bossFirst: true },
    { wholeMap: false, prey: { id: 14, name: 'x' } }];
  for (const settings of elsewhere) {
    assert.equal((await hunting({ enemies: enemyName, settings })).started.message, 'Danh sách kẻ thù chỉ dùng cho Tự PK.', JSON.stringify(settings));
    assert.equal((await hunting({ enemies: { names: [], guilds: [] }, settings })).started.active, true, JSON.stringify(settings));
  }
});

// Tự PK with Đổi mục tiêu liên tục: strangers 20, 21, and 22 stand 2, 3, and 4 tiles away, all in reach.
const crowd = t => {
  t.addMonster(21, 13, 10, { kind: 1, name: 'Khách 2' });
  t.addMonster(22, 14, 10, { kind: 1, name: 'Khách 3' });
};
const shotIds = (t, count) => {
  for (let i = 0; i < count; i++) t.step(400);
  return t.attempts.map(([id]) => id);
};

test('Đổi mục tiêu liên tục hits a different player with each cast, in rounds that never repeat the last one', async () => {
  let t = await hunting({ settings: { switchTargets: true }, before: crowd });
  assert.deepEqual(shotIds(t, 7), [20, 21, 22, 20, 21, 22, 20]);
  assert.deepEqual([t.routes, t.halts], [[], 0]);
  // Player 20 comes nearest and is hit last in the round, so the new one starts with someone else.
  t = await hunting({ settings: { switchTargets: true }, before: page => {
    crowd(page);
    page.scene.chars.get(20).tx = 16;
  } });
  shotIds(t, 2);
  t.stranger.tx = 11;
  assert.deepEqual(shotIds(t, 6), [21, 22, 20, 21, 20, 22, 20, 21]);
});

test('Đổi mục tiêu liên tục keeps the weights for a player who hit us and a low-HP one', async () => {
  let t = await hunting({ settings: { switchTargets: true }, before: crowd });
  t.bus.emit('combat:hit', { attackerId: 22, targetId: 3, dmg: 5 });
  assert.deepEqual(shotIds(t, 3), [22, 20, 21]);
  t = await hunting({ settings: { switchTargets: true }, before: page => {
    crowd(page);
    Object.assign(page.scene.chars.get(22), { hp: 20, maxHp: 100, tx: 12, ty: 12 });
  } });
  assert.deepEqual(shotIds(t, 3), [22, 20, 21]);
});

test('Đổi mục tiêu liên tục keeps attacking the only player in reach, and walks to no one else meanwhile', async () => {
  const t = await hunting({ settings: { switchTargets: true }, before: page => {
    page.stranger.tx = 14;
    page.far = page.addMonster(21, 16, 10, { kind: 1, name: 'Xa' });
  } });
  // The far player hits us, which would put them first by weight. Ticks between casts find every attack cooling down.
  t.bus.emit('combat:hit', { attackerId: 21, targetId: 3, dmg: 5 });
  for (let i = 0; i < 30; i++) t.step(80);
  assert.ok(t.attempts.length >= 4);
  assert.ok(t.attempts.every(([id]) => id === 20));
  assert.deepEqual(t.routes, []);
  t.stranger.dead = true;
  t.step(400);
  assert.equal(t.scene.target, t.far);
  assert.equal(t.routes.length, 1, 'with nobody in reach, chasing works as before');
});

test('a player who comes back into sight, or new in reach, is due in Đổi mục tiêu liên tục', async () => {
  const t = await hunting({ settings: { switchTargets: true }, before: crowd });
  // One attack, so the tick with player 20 out of sight finds nothing ready.
  t.game.skillBar.bar[2].known.cdEnd = Infinity;
  assert.deepEqual(shotIds(t, 2), [20, 21]);
  t.scene.list.splice(t.scene.list.indexOf(t.stranger), 1);
  t.scene.chars.delete(20);
  t.step(80);
  t.scene.list.push(t.stranger);
  t.scene.chars.set(20, t.stranger);
  assert.deepEqual(shotIds(t, 2), [20, 21, 20, 22]);
});

test('Đổi mục tiêu liên tục with enemies in reach alternates between them only', async () => {
  const t = await hunting({ enemies: enemyGuild, settings: { switchTargets: true }, before: page => {
    crowd(page);
    for (const id of [21, 22]) page.tag(page.scene.chars.get(id), 'Huyết Minh');
  } });
  assert.deepEqual(shotIds(t, 5), [21, 22, 21, 22, 21]);
  t.scene.chars.get(21).dead = true;
  assert.deepEqual(shotIds(t, 2).slice(5), [22, 22], 'one enemy in reach is attacked every time');
  t.scene.chars.get(22).dead = true;
  assert.equal(shotIds(t, 1).at(-1), 20, 'then a stranger');
});

test('Đổi mục tiêu liên tục works in Di chuyển bằng chuột', async () => {
  const t = await steering({ settings: { switchTargets: true }, before: page => {
    page.addMonster(20, 12, 10, { kind: 1, name: 'Khách' });
    crowd(page);
    page.addMonster(23, 24, 10, { kind: 1, name: 'Xa' });
  } });
  t.fly();
  assert.deepEqual(shotIds(t, 4), [20, 21, 22, 20]);
  t.unmoved();
});

test('without Đổi mục tiêu liên tục, Tự PK stays on its target', async () => {
  for (const settings of [{}, { switchTargets: false }]) {
    const t = await hunting({ settings, before: crowd });
    assert.deepEqual(shotIds(t, 4), [20, 20, 20, 20]);
  }
});

test('Đổi mục tiêu liên tục blames no one for a Trạng thái hòa bình refusal after several shots, and notes it once', async () => {
  const t = await hunting({ settings: { switchTargets: true }, before: crowd });
  shotIds(t, 3);
  const shared = () => t.command('status').events.filter(({ text }) => /nhiều hơn một người/.test(text));
  t.bus.emit('notice', peaceRefusal);
  t.bus.emit('notice', peaceRefusal);
  assert.equal(shared().length, 1);
  assert.equal(shared()[0].count, 1);
  assert.deepEqual(shotIds(t, 3), [20, 21, 22, 20, 21, 22], 'nobody is skipped');
  // With one player shot lately, the refusal is theirs, as before.
  t.scene.chars.get(21).dead = t.scene.chars.get(22).dead = true;
  t.stranger.dead = true;
  t.step(6000);
  t.stranger.dead = false;
  shotIds(t, 1);
  t.bus.emit('notice', peaceRefusal);
  assert.match(t.command('status').events.at(-1).text, /^Khách đang ở Trạng thái hòa bình/);
});

test('a malformed Đổi mục tiêu liên tục, or one outside Tự PK, is refused', async () => {
  for (const switchTargets of ['yes', 1, null]) {
    assert.equal((await hunting({ settings: { switchTargets } })).started.message, 'Cài đặt Đổi mục tiêu liên tục không hợp lệ.');
  }
  for (const settings of [{ targetMode: 'monsters' }, { targetMode: 'players', playerRange: 20 }, { targetMode: 'all' }, { bossFirst: true },
    { wholeMap: false, prey: { id: 14, name: 'x' } }]) {
    assert.equal((await hunting({ settings: { ...settings, switchTargets: true } })).started.message, 'Đổi mục tiêu liên tục chỉ dùng cho Tự PK.', JSON.stringify(settings));
  }
});
