import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BUY_LIMIT, CATCH_GAP_MS, CATCH_STALL_MS, HUNT_RANGE, MISSIONS, REWARD_ITEM_ID, ROUND_LIMIT_MS, TOP_REWARD, buySettings, catchSettings,
  huntSettings, missionById, nextStep, npcTrip, progressText, rewardSettings, roundClock, roundOverdue, skipsRound, talkSettings,
  abandonSettings,
} from '../../extension/routines/mission.mjs';

const daily = missionById('daily');
const weekly = missionById('weekly');
const elder = { id: 1724, name: 'Trưởng Lão', sceneId: 20002, sceneName: 'Tương Dương', x: 92, y: 68 };
const assassin = { kind: 1, id: 1830, need: 20, name: 'Thích Khách Tầm Thù', sceneId: 20015, sceneName: 'Hoa Sơn', x: 100, y: 41 };

// One read of the game as the mission page reports it, from the live daily of 2026-12-19.
function facts({ mission = {}, ...rest } = {}) {
  return {
    sceneId: 20002, sceneName: 'Tương Dương', tx: 88, ty: 72, level: 90, dead: false, panel: 0, items: 65,
    mission: {
      taskId: 3002, type: 3, name: 'Nhiệm Vụ Ngày', minLevel: 20, maxLevel: 150, state: 0, counts: [], objectives: [],
      acceptNpc: elder, endNpc: elder, round: 0, max: 20, bonus: 0, active: false, pickItem: 0, pickMount: 0,
      ...mission,
    },
    ...rest,
  };
}
const doing = (counts = [0], extra = {}) => facts({ mission: { state: 1, counts, objectives: [assassin], bonus: 10, active: true, ...extra } });

test('the daily and weekly are the game’s tasks 3002 and 3001; only the daily raises its reward', () => {
  assert.deepEqual(MISSIONS.map(({ id, taskId, type, raises }) => [id, taskId, type, raises]), [['daily', 3002, 3, true], ['weekly', 3001, 5, false]]);
  assert.equal(missionById('monthly'), null);
  assert.equal(TOP_REWARD, 10);
  assert.equal(REWARD_ITEM_ID, 1014);
});

test('a round goes accept, reward panel, hunt, hand in', () => {
  assert.deepEqual(nextStep(daily, facts()), { kind: 'accept', npc: elder });
  const panel = facts({ panel: 3002, mission: { state: 1, counts: [0], objectives: [assassin], bonus: 1 } });
  assert.deepEqual(nextStep(daily, panel, { raise: 'top' }), { kind: 'reward', raise: true, prize: null });
  assert.deepEqual(nextStep(daily, panel), { kind: 'reward', raise: false, prize: null });
  assert.deepEqual(nextStep(daily, doing([7])), { kind: 'hunt', index: 0, objective: assassin });
  assert.equal(nextStep(daily, doing([20])).kind, 'wait');
  assert.deepEqual(nextStep(daily, facts({ mission: { state: 2, counts: [20], objectives: [assassin] } })), { kind: 'handin', npc: elder });
});

test('a raised daily, a weekly, or an open panel for another task is not raised', () => {
  const at = (bonus, mission = daily, type = 3, taskId = 3002) =>
    nextStep(mission, facts({ panel: taskId, mission: { taskId, type, state: 1, bonus } }), { raise: 'top' });
  assert.deepEqual(at(TOP_REWARD), { kind: 'reward', raise: false, prize: null });
  assert.deepEqual(at(1, weekly, 5, 3001), { kind: 'reward', raise: false, prize: null });
  assert.equal(nextStep(daily, facts({ panel: 3001 })).kind, 'stop');
});

test('raising for the prize happens only on the 10th and 20th rounds, below level 10', () => {
  const panel = (round, bonus = 4) => facts({ panel: 3002, mission: { state: 1, counts: [0], objectives: [assassin], round, bonus } });
  const prize = { kind: 'reward', raise: true, prize: { id: 1215, name: 'Chân Long Đồng Nhân' } };
  const none = { kind: 'reward', raise: false, prize: null };
  // `round` counts the rounds handed in, so the 10th is in progress at 9.
  assert.deepEqual(nextStep(daily, panel(9), { raise: 'prize' }), prize);
  assert.deepEqual(nextStep(daily, panel(19), { raise: 'prize' }), prize);
  for (const round of [0, 8, 10, 18]) assert.deepEqual(nextStep(daily, panel(round), { raise: 'prize' }), none);
  assert.deepEqual(nextStep(daily, panel(9, TOP_REWARD), { raise: 'prize' }), none);
  assert.deepEqual(nextStep(daily, panel(9), { raise: 'off' }), none);
  assert.deepEqual(nextStep(daily, panel(9), { raise: 'sometimes' }), none);
});

test('Chỉ làm lần 10, 20 abandons a daily’s other rounds once accepted, without raising them', () => {
  // `round` counts the rounds handed in, so the 10th is in progress at 9.
  assert.deepEqual([0, 8, 9, 10, 18, 19].map(round => skipsRound(daily, round, true)), [true, true, false, true, true, false]);
  assert.equal(skipsRound(daily, 0, false), false);
  assert.equal(skipsRound(weekly, 0, true), false, 'the weekly has no milestones to keep');
  const skip = { raise: 'top', skip: true };
  const panel = round => facts({ panel: 3002, mission: { state: 1, counts: [0], objectives: [assassin], round, bonus: 1, canAbandon: true } });
  assert.deepEqual(nextStep(daily, panel(3), skip), { kind: 'reward', raise: false, prize: null }, 'a round to abandon is never raised');
  assert.deepEqual(nextStep(daily, panel(9), skip), { kind: 'reward', raise: true, prize: null });
  assert.deepEqual(nextStep(daily, panel(9), { raise: 'prize', skip: true }).prize, { id: 1215, name: 'Chân Long Đồng Nhân' });
  assert.deepEqual(nextStep(daily, doing([7], { round: 3, canAbandon: true }), skip), { kind: 'abandon' });
  assert.equal(nextStep(daily, doing([7], { round: 9, canAbandon: true }), skip).kind, 'hunt');
  assert.equal(nextStep(daily, doing([7], { round: 3, canAbandon: true })).kind, 'hunt', 'off by default');
  // A round already met is handed in, not thrown away; an unaccepted one is accepted first.
  assert.equal(nextStep(daily, facts({ mission: { state: 2, round: 3, counts: [20], objectives: [assassin], canAbandon: true } }), skip).kind, 'handin');
  assert.equal(nextStep(daily, facts({ mission: { round: 3 } }), skip).kind, 'accept');
  const refused = nextStep(daily, doing([7], { round: 3, canAbandon: false }), skip);
  assert.equal(refused.kind, 'stop');
  assert.match(refused.message, /không cho hủy/);
  assert.deepEqual(abandonSettings(daily), { op: 'abandon', taskId: 3002, name: 'Nhiệm Vụ Ngày' });
});

test('the period’s last round ends the run as done', () => {
  const done = nextStep(daily, facts({ mission: { round: 20 } }));
  assert.equal(done.kind, 'done');
  assert.match(done.message, /20\/20 Nhiệm Vụ Ngày hôm nay/);
  assert.equal(nextStep(daily, facts({ mission: { round: 20, state: null } })).kind, 'done');
  assert.equal(nextStep(daily, facts({ mission: { state: null } })).kind, 'stop');
});

test('objectives Auto MCT doesn’t do are left to the player', () => {
  for (const kind of [9, 42]) {
    const step = nextStep(daily, doing([0], { objectives: [{ ...assassin, kind, name: 'Bì Giáp' }] }));
    assert.equal(step.kind, 'stop');
    assert.match(step.message, /tự làm trong game/);
  }
});

// A Bắt objective as the client describes it: kind 8, a name, and the tile its link walks to. Its hand-in takes a
// mount of template (horseId) 7.
const horse = { kind: 8, id: 0, need: 1, name: 'Ngựa Hoang', sceneId: 20015, sceneName: 'Hoa Sơn', x: 60, y: 80 };
const stable = (count, max = 5) => ({ stable: { count, max } });

test('a Bắt objective catches at its tile while the stable has room, then hands the mount in', () => {
  const step = nextStep(daily, { ...doing([0], { objectives: [horse], pickMount: 7 }), ...stable(2) });
  assert.deepEqual(step, { kind: 'catch', index: 0, objective: horse });
  assert.deepEqual(catchSettings(daily, step), {
    op: 'catch', taskId: 3002, index: 0, name: 'Ngựa Hoang', need: 1, sceneId: 20015, gap: CATCH_GAP_MS, stall: CATCH_STALL_MS,
  });
  assert.equal(CATCH_GAP_MS, 3200);
  assert.match(progressText(daily, doing([0], { objectives: [horse] }).mission), /Bắt Ngựa Hoang \(0\/1\)/);

  const handin = nextStep(daily, facts({ mission: { state: 2, counts: [1], objectives: [horse], pickMount: 7 } }));
  assert.deepEqual(handin, { kind: 'handin', npc: elder, mount: 7 });
  assert.deepEqual(talkSettings(daily, handin, [55]), { op: 'handin', taskId: 3002, name: 'Nhiệm Vụ Ngày', npcId: 1724, index: undefined, submit: 0, mount: 7, caught: [55] });
});

test('a full or unreadable stable stops a Bắt round before catching', () => {
  const full = nextStep(daily, { ...doing([0], { objectives: [horse] }), ...stable(5) });
  assert.equal(full.kind, 'stop');
  assert.match(full.message, /Chuồng ngựa đã đầy \(5\/5\)/);
  assert.match(nextStep(daily, doing([0], { objectives: [horse] })).message, /Không đọc được chuồng/);
  assert.equal(nextStep(daily, { ...doing([0], { objectives: [{ ...horse, name: ' ' }] }), ...stable(0) }).kind, 'stop');
  assert.equal(nextStep(daily, { ...doing([0], { objectives: [{ ...horse, sceneId: 0 }] }), ...stable(0) }).kind, 'stop');
});

// The live daily's 11th round of 2026-12-19: one Yết Chi Khấu, sold by Lưu Tư Vũ at that tile in Tương Dương.
const ring = { kind: 3, id: 110201, need: 1, name: 'Yết Chi Khấu', sceneId: 20002, sceneName: 'Tương Dương', x: 146, y: 107 };

test('a Thu thập objective buys what is still missing at its tile, then hands it in through Nộp', () => {
  const buy = nextStep(daily, doing([0], { objectives: [ring], pickItem: 110201 }));
  assert.deepEqual(buy, { kind: 'buy', index: 0, objective: ring, count: 1 });
  assert.deepEqual(nextStep(daily, doing([1], { objectives: [{ ...ring, need: 3 }] })).count, 2);
  assert.deepEqual(buySettings(daily, buy), {
    op: 'buy', taskId: 3002, index: 0, itemId: 110201, name: 'Yết Chi Khấu', count: 1, x: 146, y: 107, limit: BUY_LIMIT,
  });
  const handin = nextStep(daily, facts({ mission: { state: 2, counts: [1], objectives: [ring], pickItem: 110201 } }));
  assert.deepEqual(handin, { kind: 'handin', npc: elder, submit: 110201 });
  assert.equal(talkSettings(daily, handin).submit, 110201);
  assert.match(progressText(daily, { ...doing([0], { objectives: [ring] }).mission, round: 10 }), /Thu thập Yết Chi Khấu \(0\/1\)/);
});

test('a Tìm objective walks to that NPC and reports there', () => {
  const find = { kind: 2, id: 1510, need: 1, name: 'Anh Cô', sceneId: 20015, sceneName: 'Hoa Sơn', x: 50, y: 60 };
  assert.deepEqual(nextStep(daily, doing([0], { objectives: [find] })), {
    kind: 'find', index: 0, npc: { id: 1510, name: 'Anh Cô', sceneId: 20015, sceneName: 'Hoa Sơn', x: 50, y: 60 },
  });
});

test('levels, deaths, and a store that doesn’t match stop the run', () => {
  assert.match(nextStep(daily, facts({ level: 10 })).message, /cần cấp 20/);
  assert.match(nextStep(daily, facts({ level: 151 })).message, /cấp 150 trở xuống/);
  // A level outside the mission is one Hàng ngày passes over; a death needs the player.
  assert.equal(nextStep(daily, facts({ level: 10 })).skip, true);
  assert.equal(nextStep(daily, facts({ level: 151 })).skip, true);
  assert.match(nextStep(daily, facts({ dead: true })).message, /hồi sinh/);
  assert.equal(nextStep(daily, facts({ dead: true })).skip, undefined);
  assert.equal(nextStep(daily, facts({ mission: { type: 5 } })).kind, 'stop');
  assert.equal(nextStep(daily, { mission: null }).kind, 'stop');
  assert.equal(nextStep(daily, doing([0], { objectives: [{ ...assassin, sceneId: 0 }] })).kind, 'stop');
});

test('the panel line shows the round, the reward level, and the open objective', () => {
  assert.equal(progressText(daily, facts().mission), 'Lần 1/20');
  assert.equal(progressText(daily, doing([7]).mission), 'Lần 1/20 · Mức thưởng 10/10 · Đánh bại Thích Khách Tầm Thù (7/20)');
  assert.equal(progressText(daily, facts({ mission: { round: 20 } }).mission), 'Đã xong 20/20 hôm nay');
});

test('settings for the pages: free flight, only the objective monster, and exact reward rules', () => {
  const target = { origin: 'https://h5.mongchiton.vn', characterId: 9 };
  assert.deepEqual(npcTrip(target, elder), { ...target, sceneId: 20002, sceneName: 'Tương Dương', npcId: 1724, npcName: 'Trưởng Lão', vipFlight: true });
  const hunt = huntSettings(assassin, null);
  assert.deepEqual(hunt.quarry, { cfgId: 1830, name: 'Thích Khách Tầm Thù' });
  assert.equal(hunt.range, HUNT_RANGE);
  assert.equal(hunt.targetMode, 'monsters');
  assert.deepEqual(talkSettings(daily, { kind: 'accept', npc: elder }), {
    op: 'accept', taskId: 3002, name: 'Nhiệm Vụ Ngày', npcId: 1724, index: undefined, submit: 0, mount: 0, caught: [],
  });
  assert.deepEqual(rewardSettings(daily, { raise: true, prize: null }), { op: 'reward', taskId: 3002, raise: true, top: 10, itemId: 1014, prize: null });
  assert.deepEqual(rewardSettings(daily, { raise: true, prize: daily.prize }).prize, { id: 1215, name: 'Chân Long Đồng Nhân' });
});

test('each round gets 15 minutes from when its round number first appears, whatever happens inside it', () => {
  assert.equal(ROUND_LIMIT_MS, 15 * 60_000);
  const first = doing([0]).mission;
  const clock = roundClock(null, first, 1000);
  assert.deepEqual(clock, { round: 0, max: 20, since: 1000 });
  // Kills, a raised level, and a read without the mission keep the budget.
  assert.equal(roundClock(clock, { ...first, counts: [12], bonus: 10, state: 2 }, 500_000), clock);
  assert.equal(roundClock(clock, null, 600_000), clock);
  assert.equal(roundOverdue(daily, clock, 1000 + ROUND_LIMIT_MS - 1), null);
  assert.equal(roundOverdue(daily, clock, 1000 + ROUND_LIMIT_MS), 'Lần 1/20 Nhiệm Vụ Ngày đã quá 15 phút chưa xong. Đã dừng, nhiệm vụ vẫn giữ nguyên.');
  assert.equal(roundOverdue(daily, null, 1000 + ROUND_LIMIT_MS), null);
  // The next round starts its own budget.
  const next = roundClock(clock, { ...first, round: 1 }, 800_000);
  assert.deepEqual(next, { round: 1, max: 20, since: 800_000 });
  assert.equal(roundOverdue(daily, next, 1000 + ROUND_LIMIT_MS), null);
});
