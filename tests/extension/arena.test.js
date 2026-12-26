import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { createTeam } from '../../app/team.mjs';
import { arenaPage } from '../../extension/game/arena-page.mjs';
import {
  arenaFight, arenaOpen, arenaTeam, CHARM_SKIP_MS, FLAG_SKIP_MS, formStep, joinStep, limitReached, matchStep,
  normalizeArenaSettings, phaseRound, plainName, running, skipFor, THAP_TU, VAN_DAI,
} from '../../extension/routines/arena.mjs';
import { createArenaSession } from '../../extension/runner/arena-session.mjs';
import { dailySteps } from '../../extension/runner/daily-session.mjs';
import { NO_TEAM } from '../../extension/runner/team.mjs';
import { mountArenaPanel } from '../../extension/side-panel/arena-panel.mjs';

const { createDocument } = createRequire(import.meta.url)('../fake-dom.js');
const origin = 'https://h5.mongchiton.vn';
const LEADER = 'Lão Đại';
const MEMBERS = ['Nhị Đệ', 'Tam Muội'];
const TEAM = { leader: LEADER, members: MEMBERS };
// 10:00 in Vietnam, inside the arena's hours.
const OPEN = Date.UTC(2026, 11, 20, 3, 0);

test('the choices are normalized to Làm đội trưởng and the switches, and old saved names are dropped', () => {
  const settings = normalizeArenaSettings({ leader: LEADER, members: MEMBERS, lead: 'yes', loot: 'yes', stopAtLimit: false });
  assert.deepEqual(settings, { lead: false, matchPower: true, matchLevel: true, preferBoss: false, charms: true, drops: true, claim: true, loot: false, sort: true, stopAtLimit: false });
  assert.deepEqual(normalizeArenaSettings(null), {
    lead: false, matchPower: true, matchLevel: true, preferBoss: false, charms: true, drops: true, claim: true, loot: false, sort: true, stopAtLimit: true,
  });
  assert.equal(normalizeArenaSettings({ lead: true }).lead, true);
  assert.equal(normalizeArenaSettings({ charms: false }).charms, false);
  assert.equal(normalizeArenaSettings({ sort: false }).sort, false);
  assert.equal(plainName('[3] Nhị Đệ'), 'Nhị Đệ');
});

test('the team is the three accounts running Liên Đấu 3vs3, exactly one of them leading', () => {
  const state = (name, role, phase = 'wait') => ({ name, server: 'S1', role, phase });
  const me = { name: 'Tam Muội', role: 'member' };
  // Every account finds the same team, the members in name order.
  assert.deepEqual(arenaTeam(me, [state(LEADER, 'leader'), state('Nhị Đệ', 'member', 'match')]),
    { kind: 'ready', team: TEAM });
  assert.deepEqual(arenaTeam({ name: LEADER, role: 'leader' }, [state('Tam Muội', 'member'), state('Nhị Đệ', 'member')]),
    { kind: 'ready', team: TEAM });
  // Waiting: what is missing, said both ways.
  assert.deepEqual(arenaTeam(me, [state(LEADER, 'leader')]), {
    kind: 'wait', message: 'Đang chờ thêm 1 tài khoản bấm Liên Đấu 3vs3…', missing: 'còn thiếu 1 tài khoản bấm Liên Đấu 3vs3',
  });
  assert.deepEqual(arenaTeam(me, []), {
    kind: 'wait', message: 'Đang chờ thêm 2 tài khoản bấm Liên Đấu 3vs3, chưa có tài khoản nào bật Làm đội trưởng…',
    missing: 'còn thiếu 2 tài khoản bấm Liên Đấu 3vs3 và chưa có tài khoản nào bật Làm đội trưởng',
  });
  assert.deepEqual(arenaTeam(me, [state('Nhị Đệ', 'member'), state('Kẻ Lạ', 'member')]), {
    kind: 'wait', message: 'Chưa có tài khoản nào bật Làm đội trưởng…', missing: 'chưa có tài khoản nào bật Làm đội trưởng',
  });
  // Only accounts running it count: not one that ended, stopped, or has no role.
  const idle = [state('A', 'leader', 'done'), state('B', 'member', 'stopped'), state('C', null), { name: 'D', phase: 'wait' }];
  assert.deepEqual(idle.map(running), [false, false, false, false]);
  assert.equal(arenaTeam(me, idle).kind, 'wait');
  // Stops: two leaders, four running, or one character twice.
  assert.deepEqual(arenaTeam({ name: 'Nhị Đệ', role: 'leader' }, [state(LEADER, 'leader'), state('Tam Muội', 'member')]),
    { kind: 'stop', message: 'Có hai tài khoản bật Làm đội trưởng: Lão Đại, Nhị Đệ.' });
  assert.deepEqual(arenaTeam(me, [state(LEADER, 'leader'), state('Nhị Đệ', 'member'), state('Kẻ Lạ', 'member')]), {
    kind: 'stop', message: 'Có bốn tài khoản đang chạy Liên Đấu 3vs3: Kẻ Lạ, Lão Đại, Nhị Đệ, Tam Muội. Một đội chỉ có ba tài khoản.',
  });
  assert.deepEqual(arenaTeam(me, [state(LEADER, 'leader'), state('Tam Muội', null, 'done')]),
    { kind: 'stop', message: 'Có hai tài khoản cùng nhân vật Tam Muội. Hãy chỉ mở mỗi nhân vật một lần.' });
});

// A match's facts as the arena page reads them, standing at (50, 50) with nothing around.
const matchFacts = fields => ({
  flagMap: false, side: 'yellow', at: { tx: 50, ty: 50 }, flags: [], charms: [], enemies: [], bosses: [], casting: false, ...fields,
});
const flag = (id, tx, ty, owner = 'blue') => ({ id, name: `Cờ ${id}`, tx, ty, owner, ours: owner === 'yellow' });
const ON = normalizeArenaSettings({});

test('in a match, an enemy within 6 tiles comes before a flag, and the nearest flag that is not ours is captured', () => {
  const flags = [flag(1, 52, 50, 'yellow'), flag(2, 60, 50, 'none'), flag(3, 57, 57)];
  const step = (fields, sceneId = VAN_DAI) => matchStep(matchFacts({ flagMap: sceneId === VAN_DAI, flags, ...fields }), ON, sceneId, new Map(), 0);
  assert.deepEqual(step({}), { kind: 'capture', id: 3, name: 'Cờ 3' });
  assert.deepEqual(step({ enemies: [{ id: 9, name: 'Địch', tx: 56, ty: 44 }] }), { kind: 'fight' });
  assert.deepEqual(step({ enemies: [{ id: 9, name: 'Địch', tx: 57, ty: 50 }] }), { kind: 'capture', id: 3, name: 'Cờ 3' });
  assert.deepEqual(step({ casting: true, enemies: [{ id: 9, name: 'Địch', tx: 51, ty: 50 }] }), { kind: 'wait' });
  assert.deepEqual(step({ flags: [flag(1, 52, 50, 'yellow')] }), { kind: 'fight' });
  // Thập Tự has no flags to take.
  assert.deepEqual(step({}, THAP_TU), { kind: 'fight' });
});

test('a flag or Thần Phù whose try failed is passed over until its skip time', () => {
  const flags = [flag(2, 60, 50, 'none'), flag(3, 57, 57)];
  const skips = new Map([[3, 1_000 + FLAG_SKIP_MS]]);
  const facts = matchFacts({ flagMap: true, flags });
  assert.deepEqual(matchStep(facts, ON, VAN_DAI, skips, 1_000), { kind: 'capture', id: 2, name: 'Cờ 2' });
  assert.deepEqual(matchStep(facts, ON, VAN_DAI, skips, 1_000 + FLAG_SKIP_MS), { kind: 'capture', id: 3, name: 'Cờ 3' });
  skips.set(2, 1_000 + FLAG_SKIP_MS);
  assert.deepEqual(matchStep(facts, ON, VAN_DAI, skips, 1_000), { kind: 'fight' });
  const charms = matchFacts({ charms: [{ id: 7, name: 'Thần Phù', tx: 53, ty: 50 }] });
  assert.deepEqual(matchStep(charms, ON, THAP_TU, new Map([[7, 2_000]]), 1_000), { kind: 'fight' });
  assert.deepEqual(matchStep(charms, ON, THAP_TU, new Map([[7, 2_000]]), 2_000), { kind: 'charm', id: 7 });
  assert.equal(skipFor('capture'), FLAG_SKIP_MS);
  assert.equal(skipFor('charm'), CHARM_SKIP_MS);
});

test('a Thần Phù is picked up only within 10 tiles and with Nhặt Thần Phù on, after the flags', () => {
  const near = { id: 7, name: 'Thần Phù', tx: 60, ty: 55 };
  const far = { id: 8, name: 'Thần Phù', tx: 61, ty: 50 };
  const step = (fields, settings = ON, sceneId = THAP_TU) => matchStep(matchFacts(fields), settings, sceneId, new Map(), 0);
  assert.deepEqual(step({ charms: [far, near] }), { kind: 'charm', id: 7 });
  assert.deepEqual(step({ charms: [far] }), { kind: 'fight' });
  assert.deepEqual(step({ charms: [near] }, normalizeArenaSettings({ charms: false })), { kind: 'fight' });
  assert.deepEqual(step({ charms: [near], enemies: [{ id: 9, name: 'Địch', tx: 50, ty: 56 }] }), { kind: 'fight' });
  assert.deepEqual(step({ charms: [near], flags: [flag(3, 40, 40)] }, ON, VAN_DAI), { kind: 'capture', id: 3, name: 'Cờ 3' });
  assert.deepEqual(step({ charms: [near] }, ON, VAN_DAI), { kind: 'charm', id: 7 });
});

test('with Ưu tiên đánh Boss on Thập Tự and nothing in sight, it walks toward the boss spot', () => {
  const boss = normalizeArenaSettings({ preferBoss: true });
  const step = (fields, settings = boss, sceneId = THAP_TU) => matchStep(matchFacts(fields), settings, sceneId, new Map(), 0);
  assert.deepEqual(step({}), { kind: 'walk', tx: 60, ty: 30 });
  assert.deepEqual(step({}, ON), { kind: 'fight' });
  assert.deepEqual(step({}, boss, VAN_DAI), { kind: 'fight' });
  assert.deepEqual(step({ at: { tx: 54, ty: 36 } }), { kind: 'fight' });
  assert.deepEqual(step({ at: { tx: 53, ty: 36 } }), { kind: 'walk', tx: 60, ty: 30 });
  assert.deepEqual(step({ bosses: [{ id: 5, name: 'Boss', tx: 20, ty: 20 }] }), { kind: 'fight' });
  assert.deepEqual(step({ enemies: [{ id: 9, name: 'Địch', tx: 20, ty: 20 }] }), { kind: 'fight' });
});

test('items on the ground nearby come before the walk to the boss spot, unless Nhặt đồ trong trận is off', () => {
  const step = (drops, settings = {}) => matchStep(matchFacts({ drops }), normalizeArenaSettings({ preferBoss: true, ...settings }), THAP_TU, new Map(), 0).kind;
  const { at } = matchFacts({});
  assert.equal(step([{ id: 1, tx: at.tx + 10, ty: at.ty }]), 'fight');
  assert.equal(step([{ id: 1, tx: at.tx + 11, ty: at.ty }]), 'walk');
  assert.equal(step([{ id: 1, tx: at.tx, ty: at.ty }], { drops: false }), 'walk');
  const jump = { jumpToPlayers: false };
  assert.deepEqual(arenaFight(normalizeArenaSettings({}), jump).lootAside, { reach: 10 });
  const off = arenaFight(normalizeArenaSettings({ drops: false }), jump);
  assert.deepEqual([off.loot, off.lootAside], [null, null]);
});

test('items on the ground nearby come before flags and Thần Phù, until passed over', () => {
  const facts = matchFacts({ drops: [{ id: 1, tx: 0, ty: 0 }], flags: [{ id: 1, name: 'Cờ', tx: 50, ty: 50, owner: 'none', ours: false }] });
  facts.drops[0] = { id: 1, tx: facts.at.tx + 3, ty: facts.at.ty };
  const settings = normalizeArenaSettings({});
  assert.equal(matchStep(facts, settings, VAN_DAI, new Map(), 0).kind, 'fight');
  assert.equal(matchStep(facts, settings, VAN_DAI, new Map([['drop:1', 10]]), 0).kind, 'capture');
  assert.equal(matchStep(facts, settings, VAN_DAI, new Map([['drop:1', 10]]), 10).kind, 'fight');
  assert.equal(matchStep(facts, normalizeArenaSettings({ drops: false }), VAN_DAI, new Map(), 0).kind, 'capture');
});

test('the arena is open only in its hours, Vietnam time', () => {
  const at = (hour, minute) => Date.UTC(2026, 11, 20, hour - 7, minute);
  assert.equal(arenaOpen(at(9, 0)), true);
  assert.equal(arenaOpen(at(11, 59)), true);
  assert.equal(arenaOpen(at(12, 0)), false);
  assert.equal(arenaOpen(at(22, 45)), true);
  assert.equal(arenaOpen(at(8, 30)), false);
});

test('the leader creates the team, kicks an outsider, invites each member once, and stops in someone else\'s team', () => {
  const settings = TEAM;
  const roster = (leader, members) => ({ inTeam: true, leader, members });
  assert.deepEqual(formStep(settings, LEADER, { inTeam: false, leader: null, members: [] }), { kind: 'create' });
  assert.deepEqual(formStep(settings, LEADER, roster(LEADER, [LEADER, 'Kẻ Lạ', 'Nhị Đệ'])), { kind: 'kick', name: 'Kẻ Lạ' });
  assert.deepEqual(formStep(settings, LEADER, roster(LEADER, [LEADER])), { kind: 'invite', name: 'Nhị Đệ' });
  assert.deepEqual(formStep(settings, LEADER, roster(LEADER, [LEADER]), ['Nhị Đệ']), { kind: 'invite', name: 'Tam Muội' });
  assert.deepEqual(formStep(settings, LEADER, roster(LEADER, [LEADER]), MEMBERS), { kind: 'wait', missing: MEMBERS });
  assert.deepEqual(formStep(settings, LEADER, roster(LEADER, [LEADER, ...MEMBERS])), { kind: 'ready' });
  assert.equal(formStep(settings, LEADER, roster('Kẻ Lạ', ['Kẻ Lạ', LEADER])).kind, 'stop');
  assert.deepEqual(joinStep(settings, 'Nhị Đệ', { inTeam: false, members: [] }), { kind: 'join' });
  assert.deepEqual(joinStep(settings, 'Nhị Đệ', roster(LEADER, [LEADER, 'Nhị Đệ'])), { kind: 'joined' });
  assert.equal(joinStep(settings, 'Nhị Đệ', roster('Kẻ Lạ', ['Kẻ Lạ', 'Nhị Đệ'])).kind, 'stop');
  assert.equal(phaseRound('team:3', 'team'), 3);
  assert.equal(phaseRound('ready:3', 'team'), null);
  assert.equal(limitReached({ left: 0, max: 10_000 }), true);
  assert.equal(limitReached({ left: 1, max: 10_000 }), false);
  assert.equal(limitReached(null), false);
});

// ---- Three accounts in one session host --------------------------------------------------------------------------

// The game as three accounts see it, at the level of the arena page's steps: the team, the invites, the registration,
// the queue and the match, and each account's Túi Liên Đấu, which loses `perMatch` danh vọng of today's limit a match.
// A match is on scene `map`, our side yellow, with copies of `flags` ({ id, name, owner, tx, ty }) and `charms`, the
// `enemies` in sight, and each account standing at `at` (by default the boss spot, so it never walks there). It ends
// once Tự Đánh has run a few renewals and `until(w)` holds. With `result`, its result window then stays up until each
// account presses Thoát thi đấu (`exit` says how that press ends); otherwise everyone goes home at once. A capture of a
// flag in `failOnce` fails on each account's first try. `advance(ms)`, when set, moves the clock on each renewal.
// With `formed` the game's team is already the three; `inMatch` lists who is already in a match (the team formed); with
// `registered` the leader already pressed Bắt đầu (the team formed), so each member sees the registration prompt.
// With `otherServer`, a match gives each character another ID, and a command naming the other ID finds nobody. For its
// first `deadLooks` reads in a match, each character is dead, and Tự Đánh won't start.
// The first `reloads` renewals of Tự Đánh each end it, as a death whose revive reloads the map does.
// `onRegister` and `onMatchEnd`, when set, run as Bắt đầu is pressed and as everyone goes home.
function arenaWorld({
  outsider = true, formed = false, inMatch = null, registered = false, limit = 10_000, perMatch = 5_000, items = 2,
  map = THAP_TU, flags = [], charms = [], enemies = [], at = { tx: 60, ty: 30 }, until = () => true, result = false,
  exit = 'done', failOnce = [], drops = [], looting = () => false, otherServer = false, deadLooks = 0, reloads = 0,
} = {}) {
  const full = formed || !!inMatch || registered;
  const w = {
    team: full ? { leader: LEADER, members: [LEADER, ...MEMBERS] } : outsider ? { leader: LEADER, members: [LEADER, 'Kẻ Lạ'] } : null,
    invited: new Set(), agreed: new Set(), registered, queued: false, arena: false, ticks: 0, matches: 0,
    bags: {}, ops: [], fights: [], objectives: [], results: [], game: null, at: {}, failed: new Set(),
  };
  // The queue found a match, and everyone (but those `away`) is taken to the arena.
  const enter = (away = []) => {
    Object.assign(w, { queued: false, registered: false, arena: true, ticks: 0, agreed: new Set(), invited: new Set() });
    w.game = {
      flags: flags.map(flag => ({ ...flag })), charms: charms.map(charm => ({ ...charm })), result: false, left: new Set(away),
    };
    for (const each of [LEADER, ...MEMBERS]) w.at[each] = { ...at };
  };
  if (inMatch) enter([LEADER, ...MEMBERS].filter(name => !inMatch.includes(name)));
  for (const name of [LEADER, ...MEMBERS]) w.bags[name] = { left: limit, max: limit, items };
  const inTeam = name => !!w.team?.members.includes(name);
  const goHome = () => {
    w.arena = false;
    w.onMatchEnd?.();
  };
  const endMatch = () => {
    w.matches++;
    for (const bag of Object.values(w.bags)) bag.left = Math.max(0, bag.left - perMatch);
    if (!result) return goHome();
    w.game.result = true;
    w.results.push(Date.now());
  };
  const here = name => w.arena && !w.game.left.has(name);
  w.account = (name) => {
    let step = null;
    let looks = 0;
    const homeId = 1 + [LEADER, ...MEMBERS].indexOf(name);
    const idNow = () => (otherServer && here(name) ? 1000 + homeId : homeId);
    const dead = () => here(name) && looks <= deadLooks;
    const done = (message, extra = {}) => {
      step = null;
      return { active: false, message, done: true, ...extra };
    };
    const fail = (message, extra = {}) => {
      step = null;
      return { active: false, message, ...extra };
    };
    function poll() {
      const { op, settings, began } = step;
      const late = Date.now() - began >= (settings.waitMs ?? 2000);
      switch (op) {
        case 'roster':
          return done('', { roster: inTeam(name) ? { inTeam: true, leader: w.team.leader, members: [...w.team.members] } : { inTeam: false, leader: null, members: [] } });
        case 'create':
          w.team = { leader: name, members: [name] };
          return done('Đã tạo nhóm.');
        case 'invite':
          w.invited.add(settings.name);
          return done(`Đã mời ${settings.name} vào nhóm.`);
        case 'kick':
          w.team.members = w.team.members.filter(each => each !== settings.name);
          return done(`Đã mời ${settings.name} ra khỏi nhóm.`);
        case 'join':
          if (w.invited.has(name)) {
            w.team.members.push(name);
            return done('Đã vào nhóm.');
          }
          return late ? fail(`Chưa thấy lời mời vào nhóm của ${settings.leader}.`) : { active: true, message: 'Đang chờ lời mời…' };
        case 'register':
          // Bắt đầu is pressed once, on the step's first poll.
          if (!step.sent) {
            w.registered = true;
            w.onRegister?.();
          }
          step.sent = true;
          if (w.queued || here(name)) return done('Đã báo danh Liên Đấu 3vs3.');
          return late ? fail('Đã bấm Bắt đầu nhưng game chưa xếp hàng.') : { active: true, message: 'Đang chờ…' };
        case 'agree':
          if (w.registered) {
            w.agreed.add(name);
            if (w.agreed.size === 2) w.queued = true;
          }
          if (w.queued || here(name)) return done('Đã đồng ý báo danh Liên Đấu 3vs3.');
          return late ? fail('Chưa thấy lời báo danh.') : { active: true, message: 'Đang chờ…' };
        case 'capture': {
          const flag = w.game.flags.find(each => each.id === settings.id);
          if (!flag || flag.owner === 'yellow') return fail('Cờ này đã là của đội mình.');
          const first = failOnce.includes(flag.id) && !w.failed.has(`${name}:${flag.id}`);
          w.objectives.push({ name, op, id: flag.id, at: Date.now(), failed: first });
          if (first) {
            w.failed.add(`${name}:${flag.id}`);
            return fail('Chiếm cờ bị gián đoạn.', { failed: true });
          }
          flag.owner = 'yellow';
          return done('Đã chiếm cờ.');
        }
        case 'charm':
          if (!w.game.charms.some(each => each.id === settings.id)) return fail('Không thấy Thần Phù này trên bản đồ.');
          w.objectives.push({ name, op, id: settings.id, at: Date.now() });
          w.game.charms = w.game.charms.filter(each => each.id !== settings.id);
          return done('Thần Phù đã được nhặt.');
        case 'walk':
          w.objectives.push({ name, op, tx: settings.tx, ty: settings.ty, at: Date.now() });
          w.at[name] = { tx: settings.tx, ty: settings.ty };
          return done('Đã tới chỗ boss.');
        case 'exit':
          w.objectives.push({ name, op, at: Date.now() });
          if (!here(name) || !w.game.result) return done('Không thấy đúng nút Thoát thi đấu.', { done: false, skip: true });
          if (exit === 'uncertain') return fail('Đã bấm Thoát thi đấu nhưng chưa thấy rời trận. Hãy kiểm tra trong game.', { uncertain: true });
          w.game.left.add(name);
          if (w.game.left.size === 3) goHome();
          return done('Đã thoát thi đấu.');
        case 'bag': {
          const bag = w.bags[name];
          const taken = settings.loot ? bag.items : 0;
          bag.items -= taken;
          return done(`Danh vọng hôm nay còn ${bag.left}/${bag.max}.`, { bag: { left: bag.left, max: bag.max }, taken, kept: bag.items });
        }
        default:
          return fail('?');
      }
    }
    const facts = () => {
      // The queue finds a match at once.
      if (w.queued) enter();
      const arena = here(name);
      // A member of the team sees the leader's registration until it agrees.
      const confirm = w.registered && !w.queued && !arena && inTeam(name) && name !== w.team.leader && !w.agreed.has(name);
      return {
        characterId: idNow(), name, server: 'ws://s1', level: 60, sceneId: arena ? map : 20002, sceneName: arena ? 'Đấu trường' : 'Tương Dương',
        loading: false, dead: dead(), arena, queued: w.queued, confirm, result: arena && w.game.result, inTeam: inTeam(name),
        ...(arena ? {
          match: {
            flagMap: map === VAN_DAI, side: 'yellow', at: { ...w.at[name] },
            flags: w.game.flags.map(flag => ({ ...flag, ours: flag.owner === 'yellow' })), charms: w.game.charms.map(charm => ({ ...charm })),
            enemies: enemies.map(enemy => ({ ...enemy })), bosses: [], drops, casting: false,
          },
        } : {}),
      };
    };
    return {
      arena: {
        prepare: async () => ({ target: { name, characterId: idNow() } }),
        async command(target, _runId, command, settings) {
          if (command === 'read') {
            if (here(name)) looks++;
            w.names = settings?.names;
            return { active: false, message: '', facts: facts() };
          }
          if (command === 'stop') {
            step = null;
            return { active: false, message: 'Đã dừng.' };
          }
          if (target.characterId !== idNow()) {
            // As the page does once it has pressed Bắt đầu, Đồng ý, or Thoát thi đấu.
            return command === 'status' && ['register', 'agree', 'exit'].includes(step?.op) ? done('Đã đổi máy chủ.')
              : fail('Chưa đọc được Liên Đấu 3vs3.');
          }
          if (command === 'start') {
            w.ops.push([name, settings.op, settings.name].filter(Boolean));
            step = { op: settings.op, settings, began: Date.now() };
          }
          return step ? poll() : { active: false, message: 'Không còn thao tác.' };
        },
      },
      // Tự Đánh in the match: a few renewals, then the match ends and everyone goes home.
      fighter: {
        async command(target, _runId, command, settings) {
          if (target.characterId !== idNow()) return { active: false, message: 'Chưa đọc được điều khiển chiến đấu.' };
          if (command === 'start' && dead()) {
            w.deadStarts = (w.deadStarts ?? 0) + 1;
            return { active: false, message: 'Hãy hồi sinh nhân vật trước khi bắt đầu.' };
          }
          if (command === 'start') {
            w.fights.push([name, settings]);
            return { active: here(name), message: 'Đang đánh…' };
          }
          if (command === 'status' && here(name) && (w.reloaded ?? 0) < reloads) {
            w.reloaded = (w.reloaded ?? 0) + 1;
            return { active: false, message: 'Đã về thành sau khi chết. Tự Đánh đã dừng.', sentToTown: true };
          }
          if (command === 'status' && here(name)) {
            w.advance?.(1000);
            if (!w.game.result && ++w.ticks >= 9 && until(w)) endMatch();
          }
          return { active: command === 'status' && here(name), looting: looting(w), message: here(name) ? 'Đang đánh…' : 'Đã rời bản đồ.' };
        },
      },
    };
  };
  return w;
}

const TIMING = {
  poll: 2, look: 2, mates: 600, prompt: 300, join: 1500, agree: 1500, next: 3000, queue: 3000, quiet: 500, match: 3000,
  leave: 1000, leftover: 10, startRetry: 2, startTries: 5,
};
function memoryStorage(data = {}) {
  return {
    data,
    get: async key => ({ [key]: data[key] }),
    set: async (items) => { Object.assign(data, items); },
  };
}
// One account's session on the world and the team channel, with Làm đội trưởng on for LEADER, `choices` saved, and any
// other `saved` storage entries, such as its Tự PK settings. `session.member` is its account's member of the channel.
async function accountSession(world, channel, id, name, choices = {}, timing = {}, saved = {}, clock = () => OPEN) {
  const { arena, fighter } = world.account(name);
  const storage = memoryStorage({ arenaSettings: { lead: name === LEADER, ...choices }, ...saved });
  const member = channel.join(id);
  const session = createArenaSession({ arena, fighter, storage, team: member, timing: { ...TIMING, ...timing }, clock });
  await new Promise(resolve => setImmediate(resolve));
  return Object.assign(session, { member });
}
// The three accounts' runs on the world, to their end.
async function playTeam(world, choices = {}, timing = {}) {
  const channel = createTeam();
  const sessions = [];
  for (const [id, name] of [['a', LEADER], ['b', MEMBERS[0]], ['c', MEMBERS[1]]]) {
    sessions.push(await accountSession(world, channel, id, name, choices, timing));
  }
  await Promise.all(sessions.map(session => session.start()));
  return sessions;
}

test('three accounts form the team, kick an outsider, queue, fight, loot, and stop at the daily limit', async () => {
  const world = arenaWorld();
  const channel = createTeam();
  const choices = { loot: true, preferBoss: true };
  const leader = await accountSession(world, channel, 'a', LEADER, choices);
  const second = await accountSession(world, channel, 'b', MEMBERS[0], choices);
  const third = await accountSession(world, channel, 'c', MEMBERS[1], choices);
  await Promise.all([leader.start(), second.start(), third.start()]);

  for (const session of [leader, second, third]) {
    const snap = session.snapshot();
    assert.equal(snap.outcome, 'done', snap.message);
    assert.equal(snap.matches, 2);
    assert.equal(snap.message, 'Đã đấu 2 trận Liên Đấu 3vs3. Đã nhận đủ danh vọng Liên Đấu 3vs3 hôm nay.');
  }
  assert.equal(leader.snapshot().role, 'leader');
  assert.equal(second.snapshot().role, 'member');
  for (const session of [leader, second, third]) assert.deepEqual(session.snapshot().team, TEAM);
  assert.equal(world.matches, 2);
  assert.deepEqual(world.team, { leader: LEADER, members: [LEADER, ...MEMBERS] });
  const ops = (who, op) => world.ops.filter(([name, kind]) => name === who && kind === op);
  assert.deepEqual(ops(LEADER, 'kick'), [[LEADER, 'kick', 'Kẻ Lạ']]);
  assert.deepEqual(ops(LEADER, 'invite'), [[LEADER, 'invite', 'Nhị Đệ'], [LEADER, 'invite', 'Tam Muội']]);
  assert.equal(ops(LEADER, 'create').length, 0);
  assert.equal(ops(LEADER, 'register').length, 2);
  for (const member of MEMBERS) {
    assert.equal(ops(member, 'join').length, 1, member);
    assert.equal(ops(member, 'agree').length, 2, member);
    assert.equal(ops(member, 'register').length + ops(member, 'invite').length + ops(member, 'kick').length, 0, member);
  }
  // Each looted its Túi Liên Đấu after every match, and fought with Tự Đánh on the whole arena map.
  for (const name of [LEADER, ...MEMBERS]) {
    assert.equal(world.bags[name].items, 0);
    assert.equal(ops(name, 'bag').length, 3, name);
  }
  assert.deepEqual(world.fights.map(([name]) => name).sort(), [LEADER, LEADER, ...MEMBERS, ...MEMBERS].sort());
  assert.deepEqual(world.fights[0][1], arenaFight(normalizeArenaSettings(choices), { jumpToPlayers: false }));
  assert.equal(world.fights[0][1].jumpToPlayers, false);
  assert.equal(world.fights[0][1].bossFirst, true);
  assert.equal(world.fights[0][1].spare, 'party');
  assert.equal(world.fights[0][1].wholeMap, true);
  // Each published that it ended, so none waits for another, and runs Liên Đấu 3vs3 no more.
  assert.deepEqual(channel.join('d').read(LEADER), { name: LEADER, server: 'ws://s1', map: 'Tương Dương', party: null, role: null, phase: 'done' });
});

test('fights in a match use each account\'s saved Tự PK jump switch and style, not Tự Đánh\'s', async () => {
  const world = arenaWorld({ limit: 5_000 });
  const channel = createTeam();
  const sessions = [
    await accountSession(world, channel, 'a', LEADER, {}, {}, { pkSettings: { jumpToPlayers: true, pkJumpStyle: 'retreat' } }),
    // Tự Đánh's own switch is for training only.
    await accountSession(world, channel, 'b', MEMBERS[0], {}, {}, {
      pkSettings: { jumpToPlayers: false }, trainingSettings: { jumpToPlayers: true, pkJumpStyle: 'retreat' },
    }),
    await accountSession(world, channel, 'c', MEMBERS[1]),
  ];
  await Promise.all(sessions.map(session => session.start()));
  for (const session of sessions) assert.equal(session.snapshot().outcome, 'done', session.snapshot().message);
  const jumps = name => [...new Set(world.fights.filter(([who]) => who === name).map(([, settings]) => settings.jumpToPlayers))];
  assert.deepEqual(jumps(LEADER), [true]);
  assert.deepEqual(jumps(MEMBERS[0]), [false]);
  assert.deepEqual(jumps(MEMBERS[1]), [false], 'never saved');
  for (const [name, settings] of world.fights) assert.equal(settings.pkJumpStyle, name === LEADER ? 'retreat' : 'around');
});

test('with no team yet the leader creates one; the day\'s limit already reached ends before forming', async () => {
  const world = arenaWorld({ outsider: false, limit: 5_000 });
  const channel = createTeam();
  const sessions = [];
  for (const [id, name] of [['a', LEADER], ['b', MEMBERS[0]], ['c', MEMBERS[1]]]) sessions.push(await accountSession(world, channel, id, name));
  await Promise.all(sessions.map(session => session.start()));
  assert.equal(sessions[0].snapshot().outcome, 'done', sessions[0].snapshot().message);
  assert.equal(world.ops.filter(([, op]) => op === 'create').length, 1);
  assert.equal(world.matches, 1);

  // Now every Túi Liên Đấu says the day's limit is reached: nothing more is formed or registered.
  const before = world.ops.length;
  await Promise.all(sessions.map(session => session.start()));
  for (const session of sessions) {
    assert.equal(session.snapshot().outcome, 'skipped');
    assert.equal(session.snapshot().message, 'Đã nhận đủ danh vọng Liên Đấu 3vs3 hôm nay.');
  }
  assert.deepEqual(world.ops.slice(before).map(([, op]) => op), ['bag', 'bag', 'bag']);
});

test('with a third account never started, the two stop after the wait, saying what is missing, and press nothing', async () => {
  const world = arenaWorld();
  const channel = createTeam();
  const leader = await accountSession(world, channel, 'a', LEADER);
  const second = await accountSession(world, channel, 'b', MEMBERS[0]);
  const statuses = [];
  second.subscribe(snap => statuses.push(snap.message));
  await Promise.all([leader.start(), second.start()]);
  for (const session of [leader, second]) {
    assert.equal(session.snapshot().outcome, 'stopped');
    assert.equal(session.snapshot().team, null);
  }
  // Their waits run out a moment apart, in either order: the first misses only the third account, and the other may
  // also miss the one that just stopped.
  const messages = [leader, second].map(session => session.snapshot().message);
  for (const message of messages) assert.match(message, /^Chờ 0\.01 phút mà còn thiếu (1|2) tài khoản bấm Liên Đấu 3vs3/);
  assert.ok(messages.includes('Chờ 0.01 phút mà còn thiếu 1 tài khoản bấm Liên Đấu 3vs3.'));
  assert.ok(statuses.includes('Đang chờ thêm 1 tài khoản bấm Liên Đấu 3vs3…'));
  assert.deepEqual(world.ops.map(([, op]) => op), ['bag', 'bag']);
  assert.equal(world.matches, 0);
});

// Choices that skip the Túi Liên Đấu, for accounts beyond the world's three.
const NO_BAG = { claim: false, sort: false, stopAtLimit: false };

test('two accounts with Làm đội trưởng on stop every account, which presses nothing', async () => {
  const world = arenaWorld();
  const channel = createTeam();
  const sessions = [
    await accountSession(world, channel, 'a', LEADER, NO_BAG),
    await accountSession(world, channel, 'b', MEMBERS[0], { ...NO_BAG, lead: true }),
    await accountSession(world, channel, 'c', MEMBERS[1], NO_BAG),
  ];
  await Promise.all(sessions.map(session => session.start()));
  for (const session of sessions) {
    assert.equal(session.snapshot().outcome, 'stopped');
    assert.equal(session.snapshot().message, 'Có hai tài khoản bật Làm đội trưởng: Lão Đại, Nhị Đệ.');
  }
  assert.deepEqual(world.ops, []);
});

test('with no account leading, the three wait and then stop, saying no one has Làm đội trưởng on', async () => {
  const world = arenaWorld();
  const channel = createTeam();
  const sessions = [];
  for (const [id, name] of [['a', LEADER], ['b', MEMBERS[0]], ['c', MEMBERS[1]]]) {
    sessions.push(await accountSession(world, channel, id, name, { ...NO_BAG, lead: false }));
  }
  const statuses = [];
  sessions[0].subscribe(snap => statuses.push(snap.message));
  await Promise.all(sessions.map(session => session.start()));
  assert.ok(statuses.includes('Chưa có tài khoản nào bật Làm đội trưởng…'));
  for (const session of sessions) {
    assert.equal(session.snapshot().outcome, 'stopped');
    assert.match(session.snapshot().message, /^Chờ 0\.01 phút mà (còn thiếu \d tài khoản bấm Liên Đấu 3vs3 và )?chưa có tài khoản nào bật Làm đội trưởng\.$/);
  }
  assert.deepEqual(world.ops, []);
});

test('four accounts running Liên Đấu 3vs3 stop, since a team has three', async () => {
  const world = arenaWorld();
  const channel = createTeam();
  const sessions = [];
  for (const [id, name] of [['a', LEADER], ['b', MEMBERS[0]], ['c', MEMBERS[1]], ['d', 'Tứ Đệ']]) {
    sessions.push(await accountSession(world, channel, id, name, NO_BAG));
  }
  await Promise.all(sessions.map(session => session.start()));
  for (const session of sessions) {
    assert.equal(session.snapshot().outcome, 'stopped');
    assert.equal(session.snapshot().message,
      'Có bốn tài khoản đang chạy Liên Đấu 3vs3: Lão Đại, Nhị Đệ, Tam Muội, Tứ Đệ. Một đội chỉ có ba tài khoản.');
  }
  assert.deepEqual(world.ops, []);
});

test('once the team is found it is fixed: a fourth account starting later stops alone, and the three go on', async () => {
  const world = arenaWorld();
  const channel = createTeam();
  const sessions = [];
  for (const [id, name] of [['a', LEADER], ['b', MEMBERS[0]], ['c', MEMBERS[1]]]) sessions.push(await accountSession(world, channel, id, name));
  const late = await accountSession(world, channel, 'd', 'Tứ Đệ', NO_BAG);
  let lateRun = null;
  world.onMatchEnd = () => { lateRun ??= late.start(); };
  await Promise.all(sessions.map(session => session.start()));
  await lateRun;
  assert.match(late.snapshot().message, /^Có bốn tài khoản đang chạy Liên Đấu 3vs3: Lão Đại, Nhị Đệ, Tam Muội, Tứ Đệ\./);
  for (const session of sessions) {
    assert.equal(session.snapshot().outcome, 'done', session.snapshot().message);
    assert.equal(session.snapshot().matches, 2);
    assert.deepEqual(session.snapshot().team, TEAM);
  }
  assert.equal(world.ops.some(([name]) => name === 'Tứ Đệ'), false);
});

test('a teammate removed from the app after the team is found ends the others\' runs', async () => {
  const world = arenaWorld({ limit: 1_000_000 });
  const channel = createTeam();
  const sessions = [];
  for (const [id, name] of [['a', LEADER], ['b', MEMBERS[0]], ['c', MEMBERS[1]]]) sessions.push(await accountSession(world, channel, id, name));
  const [leader, second, third] = sessions;
  world.onMatchEnd = () => third.member.leave();
  await Promise.all(sessions.map(session => session.start()));
  assert.equal(leader.snapshot().outcome, 'stopped');
  assert.equal(leader.snapshot().message, 'Không thấy Tam Muội chạy Liên Đấu 3vs3 trong ứng dụng.');
  assert.equal(second.snapshot().outcome, 'stopped');
  assert.equal(second.snapshot().message, 'Lão Đại đã dừng Liên Đấu 3vs3.');
  assert.equal(third.snapshot().outcome, 'stopped');
  assert.equal(world.matches, 1);
  assert.equal(world.ops.filter(([, op]) => op === 'register').length, 1);
});

test('a member stopped after a match ends its teammates\' runs without registering again', async () => {
  const world = arenaWorld({ limit: 1_000_000 });
  const channel = createTeam();
  const leader = await accountSession(world, channel, 'a', LEADER);
  const second = await accountSession(world, channel, 'b', MEMBERS[0]);
  const third = await accountSession(world, channel, 'c', MEMBERS[1]);
  world.onMatchEnd = () => second.stop();
  await Promise.all([leader.start(), second.start(), third.start()]);
  assert.equal(second.snapshot().outcome, 'stopped');
  assert.equal(leader.snapshot().outcome, 'stopped');
  assert.equal(leader.snapshot().message, 'Nhị Đệ đã dừng Liên Đấu 3vs3.');
  assert.equal(third.snapshot().outcome, 'stopped');
  assert.match(third.snapshot().message, /^(Nhị Đệ|Lão Đại) đã dừng Liên Đấu 3vs3\.$/);
  assert.equal(world.matches, 1);
  assert.equal(world.ops.filter(([, op]) => op === 'register').length, 1);
});

test('outside the arena\'s hours, a run ends as nothing to do now', async () => {
  const world = arenaWorld();
  const { arena, fighter } = world.account(LEADER);
  const session = createArenaSession({
    arena, fighter, storage: memoryStorage({ arenaSettings: { lead: true } }), team: createTeam().join('a'), timing: TIMING,
    clock: () => Date.UTC(2026, 11, 20, 6, 0),
  });
  await new Promise(resolve => setImmediate(resolve));
  await session.start();
  assert.equal(session.snapshot().outcome, 'skipped');
  assert.match(session.snapshot().message, /chỉ mở 01:00-02:00/);
  assert.deepEqual(world.ops, []);
});

// ---- Starting at any point -----------------------------------------------------------------------------------------

const opsOf = (world, who, op) => world.ops.filter(([name, kind]) => name === who && kind === op);

test('three accounts started inside a match play it first, then find the team and play the next round', async () => {
  const world = arenaWorld({ inMatch: [LEADER, ...MEMBERS] });
  const sessions = await playTeam(world);
  for (const session of sessions) {
    assert.equal(session.snapshot().outcome, 'done', session.snapshot().message);
    assert.equal(session.snapshot().matches, 2);
    assert.deepEqual(session.snapshot().team, TEAM);
  }
  assert.equal(world.matches, 2);
  // Only the second match was registered.
  assert.equal(opsOf(world, LEADER, 'register').length, 1);
  for (const member of MEMBERS) assert.equal(opsOf(world, member, 'agree').length, 1, member);
});

test('a match on another server, where each character has another ID, is played, and the next one after it', async () => {
  const world = arenaWorld({ otherServer: true, result: true, map: VAN_DAI, flags: [{ id: 1, name: 'Cờ 1', owner: 'blue', tx: 62, ty: 30 }] });
  const sessions = await playTeam(world, {}, { exit: 10 });
  for (const session of sessions) {
    assert.equal(session.snapshot().outcome, 'done', session.snapshot().message);
    assert.equal(session.snapshot().matches, 2);
  }
  assert.equal(world.matches, 2);
  for (const name of [LEADER, ...MEMBERS]) assert.ok(world.fights.some(([who]) => who === name), `${name} fought`);
  assert.ok(world.objectives.some(({ op }) => op === 'capture'), 'the flag was captured');
});

test('a character dead for longer than Tự Đánh\'s restarts waits for the game\'s revive, then fights', async () => {
  const world = arenaWorld({ inMatch: [LEADER], deadLooks: 20 });
  const session = await accountSession(world, createTeam(), 'a', LEADER, {}, {}, {}, () => Date.UTC(2026, 11, 20, 6, 0));
  await session.start();
  assert.equal(session.snapshot().outcome, 'done', session.snapshot().message);
  assert.equal(world.deadStarts, undefined, 'Tự Đánh is not started on a dead character');
  assert.equal(world.fights.length, 1);
});

test('a match goes on however many deaths end Tự Đánh, as when each revive reloads the map', async () => {
  const world = arenaWorld({ inMatch: [LEADER], reloads: 30 });
  const session = await accountSession(world, createTeam(), 'a', LEADER, {}, {}, {}, () => Date.UTC(2026, 11, 20, 6, 0));
  await session.start();
  assert.equal(session.snapshot().outcome, 'done', session.snapshot().message);
  assert.equal(world.fights.length, 31, 'started again after every death');
});

test('a run started in a match plays it even outside the arena\'s hours, without teammates, then ends as closed', async () => {
  const world = arenaWorld({ inMatch: [LEADER] });
  const session = await accountSession(world, createTeam(), 'a', LEADER, {}, {}, {}, () => Date.UTC(2026, 11, 20, 6, 0));
  await session.start();
  assert.equal(session.snapshot().outcome, 'done', session.snapshot().message);
  assert.equal(session.snapshot().message, `Đã đấu 1 trận Liên Đấu 3vs3. Liên Đấu 3vs3 chỉ mở 01:00-02:00, 09:00-12:00, 14:00-17:00 và 22:30-23:30.`);
  assert.equal(world.matches, 1);
  assert.deepEqual(world.ops.map(([, op]) => op), ['bag']);
  assert.equal(world.fights.length, 1);
});

test('a leader started in a match and members started after it join up for the next round', async () => {
  const world = arenaWorld({ inMatch: [LEADER] });
  const channel = createTeam();
  const leader = await accountSession(world, channel, 'a', LEADER);
  const members = [await accountSession(world, channel, 'b', MEMBERS[0]), await accountSession(world, channel, 'c', MEMBERS[1])];
  let started = null;
  world.onMatchEnd = () => { started ??= Promise.all(members.map(session => session.start())); };
  await leader.start();
  await started;
  assert.equal(leader.snapshot().outcome, 'done', leader.snapshot().message);
  assert.equal(leader.snapshot().matches, 2);
  for (const session of members) {
    assert.equal(session.snapshot().outcome, 'done', session.snapshot().message);
    assert.equal(session.snapshot().matches, 1);
  }
  assert.equal(world.matches, 2);
  assert.equal(opsOf(world, LEADER, 'register').length, 1);
});

test('a leader started fresh waits for members still in a match, and they answer its round once back', async () => {
  const world = arenaWorld({ inMatch: MEMBERS });
  const statuses = [];
  const channel = createTeam();
  const sessions = [];
  for (const [id, name] of [['a', LEADER], ['b', MEMBERS[0]], ['c', MEMBERS[1]]]) sessions.push(await accountSession(world, channel, id, name));
  sessions[0].subscribe(snap => statuses.push(snap.message));
  await Promise.all(sessions.map(session => session.start()));
  assert.equal(sessions[0].snapshot().outcome, 'done', sessions[0].snapshot().message);
  assert.equal(sessions[0].snapshot().matches, 1);
  for (const session of sessions.slice(1)) {
    assert.equal(session.snapshot().outcome, 'done', session.snapshot().message);
    assert.equal(session.snapshot().matches, 2);
  }
  assert.ok(statuses.includes('Đang chờ Nhị Đệ sẵn sàng…'));
  assert.equal(world.matches, 2);
  assert.equal(opsOf(world, LEADER, 'register').length, 1);
});

test('a member started with the leader\'s registration showing finds the team and agrees once', async () => {
  const world = arenaWorld({ formed: true, limit: 5_000 });
  const channel = createTeam();
  const leader = await accountSession(world, channel, 'a', LEADER);
  const second = await accountSession(world, channel, 'b', MEMBERS[0]);
  const third = await accountSession(world, channel, 'c', MEMBERS[1]);
  // Tam Muội's earlier run, which answered round 1 and is gone once Bắt đầu is pressed.
  const earlier = channel.join('c-earlier');
  earlier.publish({ name: MEMBERS[1], server: 'ws://s1', role: 'member', phase: 'wait' });
  earlier.subscribe(LEADER, (state) => {
    const round = phaseRound(state?.phase, 'team');
    if (round) earlier.publish({ phase: `ready:${round}` });
  });
  let thirdRun = null;
  world.onRegister = () => {
    earlier.leave();
    thirdRun = third.start();
  };
  await Promise.all([leader.start(), second.start()]);
  await thirdRun;
  for (const session of [leader, second, third]) {
    assert.equal(session.snapshot().outcome, 'done', session.snapshot().message);
    assert.equal(session.snapshot().message, 'Đã đấu 1 trận Liên Đấu 3vs3. Đã nhận đủ danh vọng Liên Đấu 3vs3 hôm nay.');
  }
  assert.deepEqual(world.ops.filter(([name]) => name === MEMBERS[1]).map(([, op]) => op), ['agree', 'bag']);
  assert.equal(world.matches, 1);
});

test('a member started with a registration showing and no leader running presses nothing', async () => {
  const world = arenaWorld({ registered: true });
  const session = await accountSession(world, createTeam(), 'c', MEMBERS[1], {}, { prompt: 50, queue: 300 });
  const statuses = [];
  session.subscribe(snap => statuses.push(snap.message));
  await session.start();
  assert.equal(session.snapshot().outcome, 'stopped');
  assert.match(session.snapshot().message, /chưa vào trận\.$/);
  assert.ok(statuses.includes('Chưa thấy đủ đội trong ứng dụng. Auto MCT không bấm lời báo danh; hãy tự chọn trong game.'));
  assert.deepEqual(world.ops, []);
});

// ---- The match's objectives and the result's exit ------------------------------------------------------------------

test('on Vân Đài each account captures the enemy flags, fighting in between, passes over a failed flag until its skip time, and picks up a near Thần Phù', async t => {
  const realNow = Date.now;
  let offset = 0;
  Date.now = () => realNow() + offset;
  t.after(() => { Date.now = realNow; });
  const world = arenaWorld({
    limit: 5_000, map: VAN_DAI, at: { tx: 10, ty: 10 }, failOnce: [503],
    flags: [
      { id: 501, name: 'Cờ Đông', owner: 'yellow', tx: 11, ty: 10 },
      { id: 502, name: 'Cờ Tây', owner: 'blue', tx: 20, ty: 10 },
      { id: 503, name: 'Cờ Nam', owner: 'none', tx: 14, ty: 10 },
    ],
    charms: [{ id: 601, name: 'Thần Phù', tx: 12, ty: 12 }, { id: 602, name: 'Thần Phù', tx: 30, ty: 30 }],
    until: w => w.game.flags.every(flag => flag.owner === 'yellow'),
  });
  // Each Tự Đánh renewal moves the clock a second on, so a skip runs out while the accounts fight.
  world.advance = (ms) => { offset += ms; };
  const sessions = await playTeam(world, {}, { match: 10 * 60_000, leave: 10 * 60_000 });

  for (const session of sessions) assert.equal(session.snapshot().outcome, 'done', session.snapshot().message);
  assert.equal(world.matches, 1);
  assert.deepEqual(world.names, [LEADER, ...MEMBERS]);
  assert.ok(world.game.flags.every(flag => flag.owner === 'yellow'));
  const tries = world.objectives.filter(each => each.op === 'capture');
  assert.equal(tries.some(each => each.id === 501), false);
  assert.ok(tries.some(each => each.id === 502 && !each.failed));
  let retried = null;
  for (const name of [LEADER, ...MEMBERS]) {
    const own = tries.filter(each => each.name === name && each.id === 503);
    // The nearest flag that isn't ours comes first and fails; it is tried again only after its skip time.
    assert.equal(tries.find(each => each.name === name).id, 503, name);
    assert.equal(own[0].failed, true, name);
    for (const later of own.slice(1)) {
      assert.ok(later.at - own[0].at >= FLAG_SKIP_MS, name);
      retried = name;
    }
  }
  assert.ok(retried, 'someone captured the failed flag after its skip');
  // The one that took it again fought in between.
  assert.ok(world.fights.filter(([name]) => name === retried).length >= 2);
  // The near Thần Phù was picked once; the far one never.
  const picks = world.objectives.filter(each => each.op === 'charm');
  assert.deepEqual(picks.map(each => each.id), [601]);
  assert.deepEqual(world.game.charms.map(charm => charm.id), [602]);
});

test('a flag waits while Tự Đánh picks up items, and no longer for an item it leaves', async () => {
  const world = arenaWorld({
    limit: 5_000, map: VAN_DAI, at: { tx: 10, ty: 10 }, drops: [{ id: 9, tx: 12, ty: 10 }],
    flags: [{ id: 501, name: 'Cờ', owner: 'none', tx: 30, ty: 10 }],
    looting: w => {
      if (w.ticks < 6) w.lootedOver = w.objectives.length;
      return w.ticks < 6;
    },
    until: w => w.objectives.length > 0,
  });
  for (const session of await playTeam(world)) assert.equal(session.snapshot().outcome, 'done', session.snapshot().message);
  assert.equal(world.lootedOver, 0, 'no flag while picking up');
  assert.ok(world.objectives.some(each => each.op === 'capture' && each.id === 501));
});

test('an enemy within 6 tiles is fought instead of capturing a flag', async () => {
  const world = arenaWorld({
    limit: 5_000, map: VAN_DAI, at: { tx: 10, ty: 10 }, flags: [{ id: 502, name: 'Cờ Tây', owner: 'blue', tx: 12, ty: 10 }],
    enemies: [{ id: 77, name: 'Đối Thủ', tx: 15, ty: 10 }],
  });
  const sessions = await playTeam(world);
  for (const session of sessions) assert.equal(session.snapshot().outcome, 'done', session.snapshot().message);
  assert.equal(world.matches, 1);
  assert.deepEqual(world.objectives, []);
  assert.equal(world.fights.length, 3);
});

test('after the result, each account presses Thoát thi đấu once, after the wait, and goes on to the next match', async () => {
  const world = arenaWorld({ result: true });
  const sessions = await playTeam(world, {}, { exit: 50 });
  for (const session of sessions) {
    assert.equal(session.snapshot().outcome, 'done', session.snapshot().message);
    assert.equal(session.snapshot().matches, 2);
  }
  assert.equal(world.matches, 2);
  for (const name of [LEADER, ...MEMBERS]) {
    const exits = world.objectives.filter(each => each.name === name && each.op === 'exit');
    assert.equal(exits.length, 2, name);
    exits.forEach((each, index) => assert.ok(each.at - world.results[index] >= 50, name));
  }
});

test('an exit the page reports uncertain ends the run with its message', async () => {
  const world = arenaWorld({ result: true, exit: 'uncertain' });
  const sessions = await playTeam(world, {}, { exit: 20 });
  for (const session of sessions) {
    assert.equal(session.snapshot().outcome, 'stopped');
    assert.equal(session.snapshot().message, 'Đã bấm Thoát thi đấu nhưng chưa thấy rời trận. Hãy kiểm tra trong game.');
  }
  assert.equal(world.matches, 1);
  assert.equal(world.objectives.filter(each => each.op === 'exit').length, 3);
  assert.equal(world.ops.filter(([, op]) => op === 'register').length, 1);
});

test('with Ưu tiên đánh Boss on Thập Tự and nothing in sight, each account walks toward (60, 30) once', async () => {
  const world = arenaWorld({ limit: 5_000, at: { tx: 10, ty: 10 } });
  const sessions = await playTeam(world, { preferBoss: true });
  for (const session of sessions) assert.equal(session.snapshot().outcome, 'done', session.snapshot().message);
  const walks = world.objectives.filter(each => each.op === 'walk');
  assert.deepEqual(walks.map(({ name, tx, ty }) => [name, tx, ty]).sort(), [LEADER, ...MEMBERS].map(name => [name, 60, 30]).sort());

  const off = arenaWorld({ limit: 5_000, at: { tx: 10, ty: 10 } });
  await playTeam(off);
  assert.deepEqual(off.objectives, []);
});

// ---- The extension has no teammates --------------------------------------------------------------------------------

test('the extension has no Liên Đấu 3vs3: the session is unavailable, the chain has no step, and the panel hides it', async () => {
  const world = arenaWorld();
  const { arena, fighter } = world.account(LEADER);
  const session = createArenaSession({ arena, fighter, storage: memoryStorage(), team: NO_TEAM });
  assert.equal(session.available, false);
  assert.equal(session.snapshot().available, false);
  await session.start();
  assert.equal(session.busy(), false);
  assert.equal(session.snapshot().outcome, 'skipped');
  assert.deepEqual(world.ops, []);

  const idle = { busy: () => false, snapshot: () => ({}), start() {}, stop() {} };
  const ids = sessions => dailySteps({ mission: idle, dungeon: idle, escort: idle, assassin: idle, gift: idle, training: idle, ...sessions }).map(step => step.id);
  assert.equal(ids({ arena: session }).includes('arena'), false);
  const appSession = createArenaSession({ arena, fighter, storage: memoryStorage(), team: createTeam().join('a') });
  assert.deepEqual(ids({ arena: appSession }).slice(-3), ['arena', 'gifts', 'train']);

  const panel = (shown) => {
    const document = createDocument();
    mountArenaPanel({ document, session: shown, otherBusy: () => false, onChange() {} });
    return [document.getElementById('arena-about').hidden, document.getElementById('set-arena').hidden];
  };
  assert.deepEqual(panel(session), [true, true]);
  assert.deepEqual(panel(appSession), [false, false]);
});

test('the panel saves Làm đội trưởng and the switches as set', async () => {
  const document = createDocument();
  const storage = memoryStorage();
  const world = arenaWorld();
  const { arena, fighter } = world.account(LEADER);
  const session = createArenaSession({ arena, fighter, storage, team: createTeam().join('a') });
  mountArenaPanel({ document, session, otherBusy: () => false, onChange() {} });
  assert.equal(document.getElementById('arena-lead').checked, false);
  document.getElementById('arena-lead').checked = true;
  document.getElementById('arena-loot').checked = true;
  document.getElementById('arena-loot').dispatchEvent({ type: 'change' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(document.getElementById('arena-charms').checked, true);
  assert.deepEqual(storage.data.arenaSettings, {
    lead: true, matchPower: true, matchLevel: true, preferBoss: false, charms: true, drops: true, claim: true, loot: true, sort: true, stopAtLimit: true,
  });
  assert.equal(session.snapshot().settings.lead, true);
  document.getElementById('arena-charms').checked = false;
  document.getElementById('arena-charms').dispatchEvent({ type: 'change' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(storage.data.arenaSettings.charms, false);
  document.getElementById('arena-match-level').checked = false;
  document.getElementById('arena-match-level').dispatchEvent({ type: 'change' });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(storage.data.arenaSettings.matchLevel, false);
  assert.equal(storage.data.arenaSettings.matchPower, true);
});

// ---- The arena page against a tiny game DOM ------------------------------------------------------------------------

// Elements with classes, attributes, children, and visibility that follows their parents, and a selector matcher for
// compound class and tag selectors, :not(.class), attributes, descendants, and lists.
function matches(node, selector) {
  return selector.split(',').some((whole) => {
    const parts = whole.trim().split(/\s+/);
    const one = (n, part) => {
      const tag = /^[a-z]+/.exec(part)?.[0];
      if (tag && n.tagName !== tag.toUpperCase()) return false;
      const bare = part.replace(/:not\(\.([\w-]+)\)/g, (_, name) => (n.classList.contains(name) ? '\u0000' : ''));
      if (bare.includes('\u0000')) return false;
      for (const [, name] of bare.matchAll(/\.([\w-]+)/g)) if (!n.classList.contains(name)) return false;
      for (const [, name, value] of bare.matchAll(/\[([\w-]+)="([^"]*)"\]/g)) if (n.attrs[name] !== value) return false;
      return true;
    };
    if (!one(node, parts.at(-1))) return false;
    let at = parts.length - 2;
    for (let n = node.parent; n && at >= 0; n = n.parent) if (one(n, parts[at])) at--;
    return at < 0;
  });
}
function el(tag, { text = '', classes = [], parent = null, attrs = {}, dataset = {}, onClick = null } = {}) {
  const set = new Set(classes);
  const node = {
    tagName: tag.toUpperCase(), textContent: text, shown: true, disabled: false, parent, attrs, dataset, children: [], clicks: 0, onClick, value: '',
    classList: { contains: name => set.has(name), toggle: (name, on) => (on ? set.add(name) : set.delete(name)), add: name => set.add(name) },
    getClientRects() {
      for (let n = node; n; n = n.parent) if (!n.shown) return [];
      return [1];
    },
    click() {
      node.clicks++;
      node.onClick?.(node);
    },
    querySelectorAll(selector) {
      const found = [];
      const walk = n => n.children.forEach(child => { if (matches(child, selector)) found.push(child); walk(child); });
      walk(node);
      return found;
    },
    querySelector: selector => node.querySelectorAll(selector)[0] ?? null,
  };
  parent?.children.push(node);
  return node;
}

// The game behind the arena page, as `Nhị Đệ` (ID 42) in Tương Dương.
function pageFixture(t, { self = 'Nhị Đệ' } = {}) {
  const root = el('body');
  const html = el('html');
  const listeners = new Map();
  const emits = [];
  const bus = {
    on: (name, listener) => { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(listener); },
    off: (name, listener) => listeners.get(name)?.delete(listener),
    emit(name, event) {
      emits.push(name);
      for (const listener of listeners.get(name) ?? []) listener(event);
      handlers[name]?.(event);
    },
  };
  const handlers = {};
  const team = { has: false, open: false, sorts: 0 };
  const game = {
    self: { id: 42 }, loading: false, attr: { level: 60 },
    teamPanel: {
      open: () => { team.open = true; handlers.teamOpen?.(); bus.emit('team:state', {}); },
      close: () => { team.open = false; handlers.teamClose?.(); },
      isOpen: () => team.open,
    },
    pk: { hasTeam: () => team.has },
    items: { store: { sort: () => { team.sorts++; } } },
  };
  const main = { id: 42, kind: 1, name: self, tx: 80, ty: 110, dead: false };
  const scene = { info: { id: 20002, name: 'Tương Dương' }, main, chars: new Map([[42, main]]) };
  const doc = Object.assign(root, { documentElement: html, visibilityState: 'visible' });
  const globals = {
    window: { vlcm: { game, scene, bus, socket: { open: true } } }, location: { origin, pathname: '/choi/' },
    document: doc, getComputedStyle: () => ({ visibility: 'visible' }),
  };
  const previous = Object.fromEntries(Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true });
  const realNow = Date.now;
  let clock = realNow();
  Date.now = () => clock;
  const command = (name, settings, runId = 'fixture') => arenaPage(name, origin, 42, runId, settings);
  t.after(() => {
    command('stop');
    Date.now = realNow;
    for (const [key, descriptor] of Object.entries(previous)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  });
  // The game's alert, as its team invite and Thêm use it: lines, an optional input, and buttons.
  const alert = (lines, labels, { input = false, onAnswer = () => {} } = {}) => {
    const box = el('div', { classes: ['vl-alert', 'tm-alert'], parent: root });
    const textBox = el('div', { classes: ['vl-alert-text', 'tm-alert-text'], parent: box });
    for (const line of lines) el('div', { text: line, classes: ['vl-alert-line', 'tm-alert-line'], parent: textBox });
    const field = input ? el('input', { classes: ['tm-input'], parent: el('div', { classes: ['tm-field'], parent: box }) }) : null;
    const row = el('div', { classes: ['vl-alert-buttons'], parent: box });
    const buttons = labels.map((label, index) => el('button', { text: label, classes: ['vl-alert-btn'], parent: row, onClick: () => {
      box.shown = false;
      onAnswer(index, field?.value);
    } }));
    return { box, buttons, field };
  };
  // A scene actor, as the client keeps it in scene.chars under its id.
  const actor = fields => {
    const one = { dead: false, ...fields };
    scene.chars.set(one.id, one);
    return one;
  };
  // A match on `id` (20215 is Vân Đài, the flags map), with our name painted in our team's color.
  const enterArena = (id = 20215, color = '#ffff00') => {
    scene.info = { id, name: id === 20215 ? 'Vân Đài' : 'Thập Tự' };
    main.nameStyle = { color };
    html.classList.add('vl-arena');
  };
  return {
    root, html, game, scene, bus, team, handlers, emits, command, alert, actor, enterArena,
    advance: ms => { clock += ms; },
  };
}

async function settle(fixture, runId = 'fixture', limit = 100) {
  for (let at = 0; at < limit; at++) {
    fixture.advance(300);
    const result = fixture.command('status', undefined, runId);
    if (!result.active) return result;
  }
  throw new Error('The step never ended.');
}

test('a member accepts exactly its leader\'s team invite once, and joins', async t => {
  const fixture = pageFixture(t);
  let accepted = 0;
  const tip = el('button', { classes: ['tm-tip'], parent: fixture.root, dataset: { vlTitle: `${LEADER}: mời bạn vào nhóm` }, onClick: () => {
    tip.shown = false;
    fixture.invite = fixture.alert([`Tên: ${LEADER}`, 'Cấp: 70', 'mời bạn vào nhóm', 'Đồng ý chứ?'], ['Đồng ý', 'Từ chối'], {
      onAnswer: (index) => { if (index === 0) { accepted++; fixture.team.has = true; } },
    });
  } });
  el('button', { classes: ['tm-tip'], parent: fixture.root, dataset: { vlTitle: 'Kẻ Lạ: mời bạn vào nhóm' } });
  const started = fixture.command('start', { op: 'join', leader: LEADER, waitMs: 5000 });
  const result = started.active ? await settle(fixture) : started;
  assert.equal(result.done, true, result.message);
  assert.equal(accepted, 1);
  assert.equal(fixture.invite.buttons[0].clicks, 1);
  assert.equal(fixture.invite.buttons[1].clicks, 0);
});

test('an invite prompt that differs from the leader\'s is never pressed', async t => {
  const fixture = pageFixture(t);
  const tip = el('button', { classes: ['tm-tip'], parent: fixture.root, dataset: { vlTitle: `${LEADER}: mời bạn vào nhóm` }, onClick: () => {
    tip.shown = false;
    fixture.invite = fixture.alert([`Tên: ${LEADER}`, 'Cấp: 70', 'mời bạn vào nhóm', 'Tặng 100 vàng?'], ['Đồng ý', 'Từ chối']);
  } });
  const started = fixture.command('start', { op: 'join', leader: LEADER, waitMs: 5000 });
  const result = started.active ? await settle(fixture) : started;
  assert.equal(result.done, undefined);
  assert.equal(result.uncertain, true);
  assert.equal(fixture.invite.buttons[0].clicks, 0);
});

test('with no invite in time, join ends without pressing anything', async t => {
  const fixture = pageFixture(t);
  const started = fixture.command('start', { op: 'join', leader: LEADER, waitMs: 1000 });
  const ended = started.active ? await settle(fixture) : started;
  assert.equal(ended.done, undefined);
  assert.match(ended.message, /Chưa thấy lời mời/);
});

// The registration prompt the game shows a member after the leader presses Bắt đầu.
function confirmWindow(fixture, { leader = LEADER, names = [LEADER, ...MEMBERS] } = {}) {
  const win = el('div', { classes: ['ar-win', 'ar-win-second-btn', 'ar-confirm'], parent: fixture.root });
  el('button', { classes: ['ar-close'], parent: win, attrs: { 'aria-label': 'Đóng' } });
  const body = el('div', { classes: ['ar-body'], parent: win });
  el('div', { text: 'Đội trưởng：', classes: ['ar-label'], parent: body });
  el('div', { text: leader, classes: ['ar-label', 'ar-green'], parent: body });
  const agree = el('button', { text: 'Đồng ý', classes: ['ar-btn'], parent: body, onClick: () => {
    win.shown = false;
    el('button', { classes: ['ar-jing'], parent: fixture.root });
  } });
  const refuse = el('button', { text: 'Từ chối', classes: ['ar-btn'], parent: body });
  const list = el('div', { classes: ['ar-cf-list'], parent: el('div', { classes: ['ar-cf-side'], parent: win }) });
  for (const name of names) el('span', { text: name, classes: ['ar-cf-c1'], parent: el('div', { classes: ['ar-cf-row'], parent: list }) });
  return { win, agree, refuse };
}

test('a member agrees once to exactly its leader\'s registration for the three, confirmed by the queue', async t => {
  const fixture = pageFixture(t);
  const { agree, refuse } = confirmWindow(fixture);
  const settings = { op: 'agree', leader: LEADER, names: [LEADER, ...MEMBERS], waitMs: 5000 };
  const started = fixture.command('start', settings);
  const result = started.active ? await settle(fixture) : started;
  assert.equal(result.done, true, result.message);
  assert.equal(agree.clicks, 1);
  assert.equal(refuse.clicks, 0);
});

for (const [label, prompt] of [['another leader', { leader: 'Kẻ Lạ' }], ['other players', { names: [LEADER, 'Nhị Đệ', 'Kẻ Lạ'] }]]) {
  test(`a registration from ${label} is never agreed to`, async t => {
    const fixture = pageFixture(t);
    const { agree } = confirmWindow(fixture, prompt);
    const started = fixture.command('start', { op: 'agree', leader: LEADER, names: [LEADER, ...MEMBERS], waitMs: 5000 });
    assert.equal(started.active, false);
    assert.equal(started.uncertain, true);
    assert.equal(agree.clicks, 0);
  });
}

// The team window's Nhóm page, with `members` (the first leads) and its buttons.
function teamWindow(fixture, members, { self = LEADER } = {}) {
  const win = el('div', { classes: ['tm-win', 'tm-team-win'], parent: fixture.root });
  win.shown = false;
  fixture.handlers.teamOpen = () => { win.shown = true; };
  fixture.handlers.teamClose = () => { win.shown = false; };
  const page = el('div', { classes: ['tm-page', 'tm-page-my'], parent: win });
  const cells = el('div', { classes: ['tm-cells'], parent: page });
  let selected = null;
  const draw = () => {
    cells.children = [];
    members.forEach((name, index) => {
      const cell = el('div', { classes: ['tm-cell', ...(name === selected ? ['is-selected'] : [])], parent: cells, onClick: () => { selected = name; draw(); } });
      el('span', { text: name, classes: ['tm-cell-name'], parent: cell });
      if (index === 0) el('span', { text: 'ĐTrưởng', classes: ['tm-cell-leader'], parent: cell });
    });
  };
  draw();
  const row = el('div', { classes: ['tm-my-buttons'], parent: page });
  const create = el('button', { text: 'Tạo nhóm', classes: ['tm-btn'], parent: row });
  create.shown = members.length === 0;
  const add = el('button', { text: 'Thêm', classes: ['tm-btn'], parent: row });
  const kick = el('button', { text: 'Xin rời nhóm', classes: ['tm-btn'], parent: row, onClick: () => {
    members.splice(members.indexOf(selected), 1);
    selected = null;
    draw();
  } });
  void self;
  return { win, add, kick, members };
}

test('the leader reads its team, and removes an outsider with one press of Xin rời nhóm', async t => {
  const fixture = pageFixture(t, { self: LEADER });
  const team = teamWindow(fixture, [LEADER, 'Kẻ Lạ', 'Nhị Đệ']);
  let result = fixture.command('start', { op: 'roster' }, 'r');
  result = result.active ? await settle(fixture, 'r') : result;
  assert.deepEqual(result.roster, { inTeam: true, leader: LEADER, members: [LEADER, 'Kẻ Lạ', 'Nhị Đệ'] });
  assert.equal(team.win.shown, false, 'the window it opened is closed again');

  result = fixture.command('start', { op: 'kick', name: 'Kẻ Lạ' }, 'k');
  result = result.active ? await settle(fixture, 'k') : result;
  assert.equal(result.done, true, result.message);
  assert.equal(team.kick.clicks, 1);
  assert.deepEqual(team.members, [LEADER, 'Nhị Đệ']);
});

test('the leader invites by name through the game\'s own Thêm box, pressing Mời once', async t => {
  const fixture = pageFixture(t, { self: LEADER });
  const team = teamWindow(fixture, [LEADER]);
  const invited = [];
  team.add.onClick = () => {
    fixture.box = fixture.alert(['Nhập tên người chơi muốn mời'], ['Mời', 'Hủy'], { input: true, onAnswer: (index, value) => { if (index === 0) invited.push(value); } });
  };
  const started = fixture.command('start', { op: 'invite', name: 'Nhị Đệ' });
  const result = started.active ? await settle(fixture) : started;
  assert.equal(result.done, true, result.message);
  assert.deepEqual(invited, ['Nhị Đệ']);
  assert.equal(fixture.box.buttons[0].clicks, 1);
});

test('the leader presses Bắt đầu in Liên Đấu 3vs3, confirmed by the queue', async t => {
  const fixture = pageFixture(t, { self: LEADER });
  const win = el('div', { classes: ['ar-win', 'ar-win-panel-btn', 'ar-conquer'], parent: fixture.root });
  win.shown = false;
  fixture.handlers['arena:open'] = () => { win.shown = true; };
  el('button', { text: 'Liên Đấu 3vs3', classes: ['ar-tab', 'is-active'], parent: win });
  el('button', { text: 'Hoa Sơn Luận Kiếm', classes: ['ar-tab'], parent: win });
  const close = el('button', { classes: ['ar-close'], parent: win, onClick: () => { win.shown = false; } });
  const start = el('button', { text: 'Bắt đầu', classes: ['ar-btn', 'ar-cq-foot'], parent: win, onClick: () => {
    el('button', { classes: ['ar-jing'], parent: fixture.root });
  } });
  const started = fixture.command('start', { op: 'register' });
  const result = started.active ? await settle(fixture) : started;
  assert.equal(result.done, true, result.message);
  assert.equal(start.clicks, 1);
  assert.equal(close.clicks, 1);
  assert.deepEqual(fixture.emits.filter(name => name === 'arena:open'), ['arena:open']);
});

// The Chinh phục window, whose Bắt cặp boxes and wait come from the server `answerMs` after it opens.
function conquerWindow(fixture, { answerMs = 600, boxes = [], onStart = () => {} } = {}) {
  const win = el('div', { classes: ['ar-win', 'ar-conquer'], parent: fixture.root });
  win.shown = false;
  let openedAt = 0;
  fixture.handlers['arena:open'] = () => { win.shown = true; openedAt = Date.now(); };
  el('button', { text: 'Liên Đấu 3vs3', classes: ['ar-tab', 'is-active'], parent: win });
  const note = el('div', { classes: ['ar-bc-note', 'ar-cq-foot'], parent: win });
  Object.defineProperty(note, 'textContent', {
    get: () => `Không tích ô nào: ghép tự do, nhanh có trận.${Date.now() - openedAt >= answerMs ? ' Quá 90 giây chưa có đội sẽ gặp đội máy.' : ''}`,
  });
  for (const [text, ...classes] of boxes) {
    el('button', { text, classes: ['ar-bc-tk', 'ar-cq-foot', ...classes], parent: win, onClick: node => node.classList.toggle('is-on', !node.classList.contains('is-on')) });
  }
  return el('button', { text: 'Bắt đầu', classes: ['ar-btn', 'ar-cq-foot'], parent: win, onClick: () => onStart(Date.now() - openedAt) });
}

for (const [answerMs, from, to] of [[600, 1000, 1500], [2000, 2000, 2500], [Infinity, 3000, 3500]]) {
  test(`Bắt đầu waits for the server's answer to the window (${answerMs} ms), at most 3 s`, async t => {
    const fixture = pageFixture(t, { self: LEADER });
    let at = null;
    const start = conquerWindow(fixture, { answerMs, onStart: (ms) => {
      at = ms;
      el('button', { classes: ['ar-jing'], parent: fixture.root });
    } });
    const started = fixture.command('start', { op: 'register' });
    assert.equal(start.clicks, 0, 'not in the same instant the window opens');
    const result = started.active ? await settle(fixture) : started;
    assert.equal(result.done, true, result.message);
    assert.equal(start.clicks, 1);
    assert.ok(at >= from && at <= to, `pressed after ${at} ms`);
  });
}

for (const [power, level, classes, clicks] of [
  [true, true, [[], []], [1, 1]],
  [true, false, [['is-on'], ['is-on']], [0, 1]],
  [true, true, [['is-lock'], ['ar-bc-off']], [0, 0]],
]) {
  test(`the leader sets the Bắt cặp boxes to ${power}, ${level} before Bắt đầu, from ${JSON.stringify(classes)}`, async t => {
    const fixture = pageFixture(t, { self: LEADER });
    let on = null;
    const labels = ['Bắt cặp theo lực chiến', 'Bắt cặp theo cấp'];
    const boxes = () => fixture.root.querySelectorAll('.ar-bc-tk');
    const start = conquerWindow(fixture, { boxes: labels.map((label, index) => [label, ...classes[index]]), onStart: () => {
      on = boxes().map(box => box.classList.contains('is-on'));
      el('button', { classes: ['ar-jing'], parent: fixture.root });
    } });
    const started = fixture.command('start', { op: 'register', matchPower: power, matchLevel: level });
    const result = started.active ? await settle(fixture) : started;
    assert.equal(result.done, true, result.message);
    assert.equal(start.clicks, 1);
    assert.deepEqual(boxes().map(box => box.clicks), clicks);
    if (!classes.flat().includes('is-lock')) assert.deepEqual(on, [power, level]);
  });
}

for (const works of [true, false]) {
  test(`a Bắt đầu the game gives no sign of is pressed once more after 10 s, which ${works ? 'works' : 'ends the step'}`, async t => {
    const fixture = pageFixture(t, { self: LEADER });
    const times = [];
    const start = conquerWindow(fixture, { onStart: (ms) => {
      times.push(ms);
      if (works && times.length === 2) el('button', { classes: ['ar-jing'], parent: fixture.root });
    } });
    const started = fixture.command('start', { op: 'register' });
    const result = started.active ? await settle(fixture, 'fixture', 200) : started;
    assert.equal(start.clicks, 2);
    assert.ok(times[1] - times[0] >= 10_000);
    assert.equal(result.done, works ? true : undefined, result.message);
    if (!works) assert.equal(result.uncertain, true);
  });
}

for (const sign of ['the registration prompt shows', 'the window is gone']) {
  test(`Bắt đầu isn't pressed again once ${sign}`, async t => {
    const fixture = pageFixture(t, { self: LEADER });
    const start = conquerWindow(fixture, { onStart: () => {
      if (sign === 'the window is gone') start.parent.shown = false;
      else el('div', { classes: ['ar-win', 'ar-confirm'], parent: fixture.root });
    } });
    const started = fixture.command('start', { op: 'register' });
    const result = started.active ? await settle(fixture, 'fixture', 200) : started;
    assert.equal(result.uncertain, true);
    assert.equal(start.clicks, 1);
  });
}

test('a registration the game refuses ends with the game\'s reason, pressed only once', async t => {
  const fixture = pageFixture(t, { self: LEADER });
  const start = conquerWindow(fixture, { onStart: () => {
    fixture.bus.emit('notice', { type: 1, text: 'Lỗi của riêng client' });
    fixture.bus.emit('notice', { type: 1, text: '<font color="#f00">Đội có người đang trong phó bản</font>', srv: true });
  } });
  const started = fixture.command('start', { op: 'register' });
  const result = started.active ? await settle(fixture) : started;
  assert.equal(result.uncertain, true);
  assert.match(result.message, /game chưa xếp hàng\. Game báo: Đội có người đang trong phó bản$/);
  assert.equal(start.clicks, 1);
});

// The Túi Liên Đấu window over the client's item store. `items` maps a slot index to an item ID, `defs` an ID to its
// data; the server answers each opening and each move with the list, as setCross gets it. `stuck` slots never move.
function bagWindow(fixture, { items = {}, defs = {}, lines = [], stuck = [], answers = true, waiting = [], onClaim = () => {} } = {}) {
  const win = el('div', { classes: ['ar-win', 'ar-win-panel-btn', 'ar-bag'], parent: fixture.root });
  win.shown = false;
  const limit = el('div', { classes: ['ar-label', 'ar-bag-limit'], parent: win });
  const column = el('div', { classes: ['ar-label', 'ar-bag-col'], parent: win });
  const draw = (amounts, limits) => {
    column.children.length = limit.children.length = 0;
    for (const text of ['Chiến trường 1', ...amounts]) el('div', { text, parent: column });
    for (const text of limits) el('div', { text, parent: limit });
  };
  const left = new Map(Object.entries(items).map(([at, id]) => [Number(at), id]));
  const { store } = fixture.game.items;
  const lists = [];
  let opens = 0;
  const setCross = list => { lists.push(list); };
  Object.assign(store, { def: id => defs[id], setCross });
  const send = () => store.setCross([...left].map(([at, id]) => ({ slot: 400 + at, id, count: 1 })));
  fixture.handlers['arena:bag-open'] = () => {
    win.shown = true;
    if (!answers) return;
    if (!opens++) draw(waiting, lines);
    send();
  };
  const grid = el('div', { classes: ['ar-bag-slots'], parent: win });
  const slots = Array.from({ length: 30 }, (_, at) => el('div', { classes: ['ar-bag-slot'], parent: grid, onClick: () => {
    if (!fixture.html.classList.contains('ar-mode-kuafu') || stuck.includes(at)) return;
    left.delete(at);
    send();
  } }));
  const batch = el('button', { text: 'Chọn nhanh', classes: ['ar-btn'], parent: win, onClick: () => fixture.html.classList.add('ar-mode-kuafu') });
  const claim = el('button', { text: 'Nhận lợi ích', classes: ['ar-btn'], parent: win, onClick: () => onClaim({ draw, send }) });
  const close = el('button', { classes: ['ar-close'], parent: win, onClick: () => { win.shown = false; } });
  // The batch mode marks the game's UI root, a descendant of the document here.
  fixture.root.children.push(fixture.html);
  return { opens: () => opens, left, slots, batch, claim, close, store, setCross, lists };
}
const QI_LINE = 'Hôm nay còn nhận được 0 / 10.000 chân khí';
const EQUIP = { kind: 2, drugType: 0 };
const POTION = { kind: 3, drugType: 16 };

test('the Túi Liên Đấu is read for today\'s danh vọng limit, its items but the potions taken one by one, and the bag sorted', async t => {
  const fixture = pageFixture(t);
  const bag = bagWindow(fixture, {
    items: { 0: 11, 1: 12, 4: 13, 7: 14 }, defs: { 11: EQUIP, 12: POTION, 13: { kind: 3, drugType: 12 }, 14: { kind: 29, drugType: 0 } },
    lines: [QI_LINE, 'Hôm nay còn nhận được 4.000 / 9.000 danh vọng'],
  });
  const started = fixture.command('start', { op: 'bag', loot: true, sort: true });
  const result = started.active ? await settle(fixture) : started;
  assert.equal(result.done, true, result.message);
  assert.deepEqual(result.bag, { left: 4000, max: 9000 });
  assert.equal(result.taken, 2);
  assert.deepEqual([...bag.left.values()], [12, 14], 'the potions stay');
  assert.match(result.message, /Giữ lại 2 ô thuốc\./);
  assert.deepEqual([bag.batch.clicks, bag.close.clicks, bag.claim.clicks, fixture.team.sorts], [1, 1, 0, 1]);
  assert.equal(limitReached(result.bag), false);
  assert.equal(bag.store.setCross, bag.setCross, 'the client is left as it was');
  assert.equal(bag.lists.length, 3, 'the client still gets every list');
});

const DONE_LINE = 'Đã đạt giới hạn danh vọng hôm nay (0 / 10.000)';
const OPEN_LINE = 'Hôm nay còn nhận được 500 / 10.000 danh vọng';

test('Nhận lợi ích is pressed once before the limit is read, then the items are taken', async t => {
  const fixture = pageFixture(t);
  const bag = bagWindow(fixture, {
    items: { 0: 11, 1: 12 }, defs: { 11: EQUIP, 12: POTION }, lines: [OPEN_LINE], waiting: ['Danh vọng cần: 500'],
    onClaim: ({ draw, send }) => { draw([], [DONE_LINE]); send(); },
  });
  const result = await (fixture.command('start', { op: 'bag', claim: true, loot: true, sort: false }), settle(fixture));
  assert.equal(result.done, true, result.message);
  assert.deepEqual([bag.claim.clicks, result.taken], [1, 1]);
  assert.deepEqual(result.bag, { left: 0, max: 10_000 });
  assert.match(result.message, /Đã nhận lợi ích\./);
});

test('Nhận lợi ích is left alone with nothing waiting or the switch off', async t => {
  for (const [claim, waiting] of [[true, []], [false, ['Danh vọng cần: 500']]]) {
    await t.test(`claim ${claim}, ${waiting.length} waiting`, async inner => {
      const fixture = pageFixture(inner);
      const bag = bagWindow(fixture, { lines: [OPEN_LINE], waiting });
      const started = fixture.command('start', { op: 'bag', claim, loot: false, sort: false });
      const result = started.active ? await settle(fixture) : started;
      assert.deepEqual([result.done, bag.claim.clicks, result.bag.left], [true, 0, 500]);
    });
  }
});

test('a claim the game gives no sign of asks for the list once more, is never pressed again, and says so', async t => {
  const fixture = pageFixture(t);
  const bag = bagWindow(fixture, { lines: [OPEN_LINE], waiting: ['Danh vọng cần: 500'] });
  const result = await (fixture.command('start', { op: 'bag', claim: true, loot: false, sort: false }), settle(fixture));
  assert.deepEqual([result.done, bag.claim.clicks, bag.opens()], [true, 1, 2]);
  assert.match(result.message, /Nhận lợi ích nhưng chưa xác nhận được/);
});

test('with only potions in the Túi Liên Đấu nothing is pressed', async t => {
  const fixture = pageFixture(t);
  const bag = bagWindow(fixture, { items: { 2: 12 }, defs: { 12: POTION } });
  const started = fixture.command('start', { op: 'bag', loot: true, sort: false });
  const result = started.active ? await settle(fixture) : started;
  assert.equal(result.done, true, result.message);
  assert.deepEqual([bag.batch.clicks, bag.slots[2].clicks, result.taken], [0, 0, 0]);
});

test('an item whose data never loads is asked for and left, and one that stays put ends the taking', async t => {
  const fixture = pageFixture(t);
  const bag = bagWindow(fixture, { items: { 0: 99, 1: 11 }, defs: { 11: EQUIP } });
  const asked = [];
  bag.store.askDefs = ids => asked.push(...ids);
  const result = await (fixture.command('start', { op: 'bag', loot: true, sort: false }), settle(fixture));
  assert.equal(result.done, true, result.message);
  assert.deepEqual([...new Set(asked)], [99]);
  assert.deepEqual([...bag.left.values()], [99]);
  assert.match(result.message, /chưa nhận ra được/);
});

test('an item that stays put, as with a full bag, is clicked once and the rest left', async t => {
  const fixture = pageFixture(t);
  const bag = bagWindow(fixture, { items: { 0: 11, 1: 11 }, defs: { 11: EQUIP }, stuck: [0] });
  const result = await (fixture.command('start', { op: 'bag', loot: true, sort: false }), settle(fixture));
  assert.equal(result.done, true, result.message);
  assert.deepEqual([bag.slots[0].clicks, bag.slots[1].clicks, result.taken], [1, 0, 0]);
  assert.match(result.message, /hành lý đã đầy/);
});

test('with no list from the server nothing is taken, and the client is left as it was when stopped', async t => {
  const fixture = pageFixture(t);
  const bag = bagWindow(fixture, { items: { 0: 11 }, defs: { 11: EQUIP }, answers: false });
  const result = await (fixture.command('start', { op: 'bag', loot: true, sort: false }), settle(fixture));
  assert.equal(result.done, true, result.message);
  assert.equal(bag.slots[0].clicks, 0);
  fixture.command('start', { op: 'bag', loot: true, sort: false });
  assert.notEqual(bag.store.setCross, bag.setCross);
  fixture.command('stop');
  assert.equal(bag.store.setCross, bag.setCross);
});

for (const [line, bagged, reached] of [
  ['Đã đạt giới hạn danh vọng hôm nay (0 / 9.000)', { left: 0, max: 9000 }, true],
  ['Đã đạt giới hạn chân khí hôm nay (0 / 10.000)', null, false],
]) {
  test(`the limit line "${line}" ${reached ? 'ends' : "doesn't end"} the day`, async t => {
    const fixture = pageFixture(t);
    bagWindow(fixture, { lines: [line] });
    const started = fixture.command('start', { op: 'bag', loot: false, sort: false });
    const result = started.active ? await settle(fixture) : started;
    assert.deepEqual(result.bag, bagged);
    assert.equal(limitReached(result.bag), reached);
  });
}

// A flag or a Thần Phù: an NPC actor the server adds under its own id, its owner shown by the name's color.
const arenaObject = (fixture, id, name, color, tx, ty) => fixture.actor({
  id, kind: 2, frameMonster: true, cfgId: 9000 + id, name, nameStyle: { color }, tx, ty,
});

test('in a Vân Đài match, the read lists the flags with their owners, the Thần Phù, and only enemy players', async t => {
  const fixture = pageFixture(t);
  fixture.enterArena(20215, '#ffff00');
  arenaObject(fixture, 501, 'Cờ Đông', '#ffff00', 70, 100);
  arenaObject(fixture, 502, 'Cờ Tây', '#1e90ff', 90, 120);
  arenaObject(fixture, 503, 'Cờ Giữa', '#ff0000', 85, 105);
  arenaObject(fixture, 601, 'Thần Phù', '#ffffff', 82, 112);
  fixture.actor({ id: 7, kind: 1, name: '[3] Kẻ Địch', tx: 84, ty: 110, nameStyle: { color: '#1e90ff' } });
  fixture.actor({ id: 8, kind: 1, name: LEADER, tx: 81, ty: 110, nameStyle: { color: '#ffff00' } });
  fixture.actor({ id: 9, kind: 1, name: 'Đã Ngã', tx: 86, ty: 110, dead: true });
  fixture.actor({ id: 0xc0000000 + 12, kind: 2, name: 'Thương Nhân', tx: 60, ty: 60, nameStyle: { color: '#ffffff' } });
  fixture.actor({ id: 31, kind: 3, mobType: 3, name: 'Thủ Lĩnh', hp: 5000, tx: 60, ty: 30 });
  fixture.actor({ id: 32, kind: 3, mobType: 0, name: 'Quái', hp: 100, tx: 61, ty: 30 });
  const cast = el('div', { classes: ['ar-cast'], parent: fixture.root });
  fixture.game.items.ground = {
    items: new Map([[901, { id: 901, item: 201, tx: 83, ty: 111 }], [902, { id: 902, item: -1, tx: 84, ty: 111 }]]),
    waitLeft: id => (id === 902 ? 20 : 0),
  };

  const { facts } = fixture.command('read', { names: [LEADER, 'Nhị Đệ', 'Tam Muội'] });
  assert.equal(facts.arena, true);
  assert.deepEqual(facts.match, {
    flagMap: true, side: 'yellow', at: { tx: 80, ty: 110 },
    flags: [
      { id: 501, name: 'Cờ Đông', tx: 70, ty: 100, owner: 'yellow', ours: true },
      { id: 502, name: 'Cờ Tây', tx: 90, ty: 120, owner: 'blue', ours: false },
      { id: 503, name: 'Cờ Giữa', tx: 85, ty: 105, owner: 'none', ours: false },
    ],
    charms: [{ id: 601, name: 'Thần Phù', tx: 82, ty: 112 }],
    enemies: [{ id: 7, name: 'Kẻ Địch', tx: 84, ty: 110 }],
    bosses: [{ id: 31, name: 'Thủ Lĩnh', tx: 60, ty: 30 }],
    drops: [{ id: 901, tx: 83, ty: 111 }],
    casting: true,
  });

  cast.shown = false;
  const blue = fixture.command('read', {}).facts.match;
  assert.equal(blue.casting, false);
  assert.deepEqual(blue.enemies.map(each => each.id), [7, 8], 'with no names given, nobody is spared');
});

test('in a match, a player on the game\'s party list is not an enemy even when no names are given', async t => {
  const fixture = pageFixture(t);
  fixture.enterArena(20215, '#ffff00');
  fixture.actor({ id: 7, kind: 1, name: 'Kẻ Địch', tx: 84, ty: 110 });
  fixture.actor({ id: 8, kind: 1, name: 'Đồng Đội', tx: 81, ty: 110 });
  fixture.scene.pins = new Map([['team', [42, 8]]]);
  assert.deepEqual(fixture.command('read', {}).facts.match.enemies.map(each => each.id), [7]);
});

test('on Thập Tự the read is not the flags map, and a side the client did not paint reads as none', async t => {
  const fixture = pageFixture(t);
  fixture.enterArena(20222, '#ffffff');
  const { match } = fixture.command('read', { names: [] }).facts;
  assert.equal(match.flagMap, false);
  assert.equal(match.side, null);
  assert.deepEqual(match.flags, []);
});

test('outside the arena the read has no match', async t => {
  const fixture = pageFixture(t);
  fixture.actor({ id: 7, kind: 1, name: 'Kẻ Địch', tx: 84, ty: 110 });
  const { facts } = fixture.command('read', { names: [LEADER] });
  assert.equal(facts.arena, false);
  assert.equal('match' in facts, false);
});

// A Vân Đài match as yellow, with one flag of each owner and a Thần Phù.
function matchFixture(t) {
  const fixture = pageFixture(t);
  fixture.enterArena(20215, '#ffff00');
  const flags = {
    ours: arenaObject(fixture, 501, 'Cờ Đông', '#ffff00', 70, 100),
    blue: arenaObject(fixture, 502, 'Cờ Tây', '#1e90ff', 90, 120),
  };
  const charm = arenaObject(fixture, 601, 'Thần Phù', '#ffffff', 82, 112);
  const clicks = [];
  fixture.game.onNpcClick = actor => { clicks.push(actor.id); fixture.handlers.npcClick?.(actor); };
  const cast = el('div', { classes: ['ar-cast'], parent: fixture.root });
  cast.shown = false;
  return { fixture, flags, charm, clicks, cast };
}

test('a capture clicks the flag once and is confirmed by the game\'s success notice', async t => {
  const { fixture, clicks, cast } = matchFixture(t);
  const started = fixture.command('start', { op: 'capture', id: 502 });
  assert.equal(started.active, true);
  assert.equal(started.message, 'Đang chiếm cờ…');
  assert.deepEqual(clicks, [502]);
  cast.shown = true;
  fixture.advance(300);
  assert.equal(fixture.command('status').active, true);
  cast.shown = false;
  fixture.bus.emit('notice', { type: 0, text: 'Chiếm cờ thành công' });
  const result = await settle(fixture);
  assert.equal(result.done, true, result.message);
  assert.deepEqual(clicks, [502]);
});

// Vân Đài's islands: open tiles only where `island(x, y)` names one, walkable only within it, and jumps of up to 20 tiles
// that land after `flight` polls.
function islands(fixture, island) {
  const { game, scene } = fixture;
  const { main } = scene;
  const jumps = [];
  let flying = 0;
  scene.grid = { solid: (x, y) => island(x, y) === null, nearestWalkable: (x, y) => (island(x, y) === null ? null : [x, y]) };
  game.findRoute = (x, y) => (island(x, y) === island(main.tx, main.ty) ? Int16Array.from([main.tx, main.ty, x, y]) : null);
  game.jump = {
    state: { permit: true },
    preview: (x, y, out) => Object.assign(out, { x, y, ok: game.jump.ready !== false }),
    tryJump(x, y) {
      assert.ok(Math.hypot(x - main.tx, y - main.ty) <= 20, 'within the game\'s limit');
      assert.notEqual(island(x, y), null, 'onto an island');
      jumps.push([x, y]);
      [main.tx, main.ty] = [x, y];
      flying = 2;
      return true;
    },
    isFlying: () => flying > 0 && flying-- > 0,
  };
  return jumps;
}
const strips = x => (x >= 0 && x % 15 < 8 ? Math.floor(x / 15) : null);

test('a flag on another Vân Đài island is jumped to, island by island, then clicked once', async t => {
  const { fixture, clicks } = matchFixture(t);
  Object.assign(fixture.scene.main, { tx: 5, ty: 40 });
  arenaObject(fixture, 504, 'Cờ Xa', '#1e90ff', 63, 40);
  const jumps = islands(fixture, strips);
  assert.equal(fixture.command('start', { op: 'capture', id: 504 }).message, 'Đang tới cờ…');
  for (let at = 0; at < 60 && !clicks.length; at++) {
    fixture.advance(300);
    assert.equal(fixture.command('status').active, true);
  }
  assert.deepEqual(clicks, [504]);
  assert.ok(jumps.length >= 3 && jumps.length <= 5, `${jumps.length} jumps`);
  assert.equal(strips(fixture.scene.main.tx), strips(63));
  fixture.bus.emit('notice', { type: 0, text: 'Chiếm cờ thành công' });
  assert.equal((await settle(fixture)).done, true);
  assert.deepEqual(clicks, [504]);
});

test('a flag the client can walk to is clicked without a jump', t => {
  const { fixture, clicks } = matchFixture(t);
  Object.assign(fixture.scene.main, { tx: 0, ty: 40 });
  arenaObject(fixture, 504, 'Cờ Gần', '#1e90ff', 7, 40);
  const jumps = islands(fixture, strips);
  fixture.command('start', { op: 'capture', id: 504 });
  assert.deepEqual(clicks, [504]);
  assert.deepEqual(jumps, []);
});

test('a flag on another island is given up without a click when the map allows no jump, or none can go in time', async t => {
  const { fixture, clicks } = matchFixture(t);
  Object.assign(fixture.scene.main, { tx: 5, ty: 40 });
  arenaObject(fixture, 504, 'Cờ Xa', '#1e90ff', 63, 40);
  const jumps = islands(fixture, strips);
  fixture.game.jump.state.permit = false;
  assert.equal(fixture.command('start', { op: 'capture', id: 504 }, 'a').failed, true);
  // No Thể lực: it waits for it, up to the step's limit.
  Object.assign(fixture.game.jump, { state: { permit: true }, ready: false });
  assert.equal(fixture.command('start', { op: 'capture', id: 504 }, 'b').active, true);
  assert.equal((await settle(fixture, 'b', 300)).failed, true);
  assert.deepEqual(jumps, []);
  assert.deepEqual(clicks, []);
});

test('a read names the character\'s ID now, which a match on another server changes, while steps keep to theirs', t => {
  const { fixture } = matchFixture(t);
  fixture.html.classList.toggle('vl-arena', false);
  fixture.game.self = { id: 9042 };
  const { facts } = fixture.command('read', {});
  assert.equal(facts.characterId, 9042);
  assert.equal(facts.arena, true, 'the map alone says it is a match');
  assert.equal(fixture.command('start', { op: 'capture', id: 502 }).active, false);
  fixture.scene.main.name = 'Nhị Đệ';
  fixture.game.self = { id: 0 };
  assert.equal(fixture.command('read', {}).facts, undefined);
});

test('a registration agreed to counts once the match\'s server takes over, but not before Đồng ý is pressed', async t => {
  const fixture = pageFixture(t);
  fixture.command('start', { op: 'agree', leader: LEADER, names: [LEADER, ...MEMBERS], waitMs: 5000 }, 'a');
  fixture.game.self = { id: 9042 };
  assert.equal((await settle(fixture, 'a')).done, undefined);
  fixture.game.self = { id: 42 };
  const { agree } = confirmWindow(fixture);
  fixture.command('start', { op: 'agree', leader: LEADER, names: [LEADER, ...MEMBERS], waitMs: 5000 }, 'b');
  fixture.game.self = { id: 9042 };
  assert.equal((await settle(fixture, 'b')).done, true);
  assert.equal(agree.clicks, 1);
});

test('an exit that drops the match server\'s connection counts as having left', async t => {
  const { fixture } = matchFixture(t);
  const { exit } = resultWindow(fixture);
  exit.onClick = null;
  exit.click = () => { exit.clicks++; fixture.game.self = { id: 9042 }; };
  fixture.command('start', { op: 'exit' });
  const result = await settle(fixture);
  assert.equal(result.done, true, result.message);
  assert.equal(exit.clicks, 1);
});

test('a capture fails on the server\'s refusal notice, with its text', async t => {
  const { fixture, clicks } = matchFixture(t);
  fixture.command('start', { op: 'capture', id: 502 });
  fixture.bus.emit('notice', { type: 1, text: 'Cờ đang bị chiếm' });
  const result = await settle(fixture);
  assert.equal(result.failed, true);
  assert.equal(result.done, undefined);
  assert.equal(result.message, 'Cờ đang bị chiếm');
  assert.deepEqual(clicks, [502]);
});

test('a capture also ends when the flag turns our color, and fails when the cast bar ends without success', async t => {
  const { fixture, flags, cast } = matchFixture(t);
  fixture.command('start', { op: 'capture', id: 502 }, 'a');
  flags.blue.nameStyle = { color: '#ffff00' };
  assert.equal((await settle(fixture, 'a')).done, true);

  arenaObject(fixture, 503, 'Cờ Giữa', '#ff0000', 85, 105);
  fixture.command('start', { op: 'capture', id: 503 }, 'b');
  cast.shown = true;
  fixture.advance(300);
  fixture.command('status', undefined, 'b');
  cast.shown = false;
  const result = await settle(fixture, 'b');
  assert.equal(result.failed, true);
  assert.match(result.message, /gián đoạn/);
});

test('a capture of a flag that is already ours is refused without a click', async t => {
  const { fixture, clicks } = matchFixture(t);
  const result = fixture.command('start', { op: 'capture', id: 501 });
  assert.equal(result.active, false);
  assert.equal(result.done, undefined);
  assert.deepEqual(clicks, []);
  assert.equal(fixture.command('status').active, false, 'no step is left running');
});

test('a Thần Phù is clicked once and picked when its actor leaves the scene', async t => {
  const { fixture, clicks } = matchFixture(t);
  const started = fixture.command('start', { op: 'charm', id: 601 });
  assert.equal(started.message, 'Đang nhặt Thần Phù…');
  fixture.advance(300);
  assert.equal(fixture.command('status').active, true);
  fixture.scene.chars.delete(601);
  const result = await settle(fixture);
  assert.equal(result.done, true, result.message);
  assert.deepEqual(clicks, [601]);
});

test('a walk starts the client\'s route once and ends on arrival; a stopped walk halts', async t => {
  const { fixture } = matchFixture(t);
  const { game, scene } = fixture;
  const routes = [];
  let halts = 0;
  game.findRoute = (x, y) => Int16Array.from([scene.main.tx, scene.main.ty, x, y]);
  game.startRoute = route => { routes.push(route); game.route = route; scene.main.moving = true; };
  game.haltHere = () => { halts++; game.route = null; scene.main.moving = false; };
  game.route = null;
  const started = fixture.command('start', { op: 'walk', tx: 60, ty: 30 }, 'w');
  assert.equal(started.active, true);
  assert.equal(started.message, 'Đang tới chỗ boss…');
  assert.equal(routes.length, 1);
  fixture.advance(300);
  assert.equal(fixture.command('status', undefined, 'w').active, true);
  Object.assign(scene.main, { tx: 62, ty: 31 });
  const result = await settle(fixture, 'w');
  assert.equal(result.done, true, result.message);
  assert.equal(routes.length, 1);
  assert.equal(halts, 0);

  Object.assign(scene.main, { tx: 80, ty: 110, moving: false });
  game.route = null;
  fixture.command('start', { op: 'walk', tx: 60, ty: 30 }, 'x');
  fixture.command('stop', undefined, 'x');
  assert.equal(halts, 1);
});

// The match's result window with its exit button, labeled `label`; pressing it leaves the arena.
function resultWindow(fixture, label = 'Thoát thi đấu') {
  const win = el('div', { classes: ['ar-win', 'ar-result'], parent: fixture.root });
  const exit = el('button', { text: label, classes: ['ar-btn', 'ar-rs-exit'], parent: win, onClick: () => {
    win.shown = false;
    fixture.scene.info = { id: 20002, name: 'Tương Dương' };
    fixture.html.classList.toggle('vl-arena', false);
  } });
  return { win, exit };
}

test('the result\'s exit is pressed once and confirmed by leaving the arena', async t => {
  const { fixture } = matchFixture(t);
  const { exit } = resultWindow(fixture);
  const started = fixture.command('start', { op: 'exit' });
  assert.equal(started.message, 'Đã bấm Thoát thi đấu. Đang chờ game đưa về…');
  const result = await settle(fixture);
  assert.equal(result.done, true, result.message);
  assert.equal(exit.clicks, 1);
});

test('an exit button with other text is not pressed', async t => {
  const { fixture } = matchFixture(t);
  const { exit } = resultWindow(fixture, 'Nhận thưởng');
  const result = fixture.command('start', { op: 'exit' });
  assert.equal(result.active, false);
  assert.equal(result.done, false);
  assert.equal(result.skip, true);
  assert.equal(exit.clicks, 0);
});

test('outside the arena every match step is refused', async t => {
  const fixture = pageFixture(t);
  const clicks = [];
  fixture.game.onNpcClick = actor => clicks.push(actor.id);
  fixture.game.findRoute = () => Int16Array.from([80, 110, 60, 30]);
  fixture.game.startRoute = () => assert.fail('no walk outside the arena');
  fixture.game.haltHere = () => {};
  arenaObject(fixture, 502, 'Cờ Tây', '#1e90ff', 90, 120);
  arenaObject(fixture, 601, 'Thần Phù', '#ffffff', 82, 112);
  const { exit } = resultWindow(fixture);
  for (const settings of [{ op: 'capture', id: 502 }, { op: 'charm', id: 601 }, { op: 'walk', tx: 60, ty: 30 }, { op: 'exit' }]) {
    const result = fixture.command('start', settings);
    assert.equal(result.active, false, settings.op);
    assert.equal(result.done, undefined, settings.op);
    assert.match(result.message, /Không ở trong trận/, settings.op);
  }
  assert.deepEqual(clicks, []);
  assert.equal(exit.clicks, 0);
});
