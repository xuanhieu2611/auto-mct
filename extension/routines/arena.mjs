// Liên Đấu 3vs3: three of the player's own accounts in the desktop app play the game's cross-server 3v3 arena
// together. The team is the three accounts running Liên Đấu 3vs3 in the app at once; the one with Làm đội trưởng on
// leads (arenaTeam). It forms the game's team with exactly the other two, kicks anyone else, and presses Bắt đầu. The
// two members accept the leader's team invite and agree to the game's registration prompt. In a match each fights
// enemies near it with our Tự Đánh, captures flags on Vân Đài, and may pick up Thần Phù and walk toward the boss spot on
// Thập Tự (matchStep); after the result it presses Thoát thi đấu once if the game hasn't sent it back. After a match
// each may press Nhận lợi ích, take the Túi Liên Đấu's items but the potions into the bag and sort the bag, and the run ends at the day's danh vọng limit or
// when the arena's hours end. The accounts coordinate through the app's team channel (app/team.mjs); the extension has
// no teammates, so it never runs this. Every decision here reads the facts the arena page and the team channel report.

// The arena's two maps, from the client's arena plugin: Vân Đài, where the side holding more flags when time ends wins,
// and Thập Tự, where the side with more kills wins.
export const VAN_DAI = 20215;
export const THAP_TU = 20222;
export const ARENA_SCENES = Object.freeze([VAN_DAI, THAP_TU]);
// The level the game asks of every member.
export const MIN_LEVEL = 20;
// The arena's daily hours in Vietnam's time (UTC+7), as minutes from midnight, from the game's own guide:
// 01:00-02:00, 09:00-12:00, 14:00-17:00, and 22:30-23:30.
export const HOURS = Object.freeze([[60, 120], [540, 720], [840, 1020], [1350, 1410]]);

// Phases each account publishes on the team channel, with its `role` ('leader' or 'member'). `form` is the leader's
// word that it is forming the game's team; `team:N` its word that the team is exactly the three for round N; `ready:N`
// a member's word that it waits for round N's registration prompt. The leader's rounds only go up, even across its runs,
// so a member that started later, or kept running while the leader started again, never mistakes an old round.
export const WAITING = 'wait';
export const FORMING = 'form';
export const MATCH = 'match';
export const AFTER = 'after';
export const DONE = 'done';
export const STOPPED = 'stopped';
export const teamPhase = round => `team:${round}`;
export const readyPhase = round => `ready:${round}`;
// The round a `team:N` or `ready:N` phase names, or null.
export function phaseRound(phase, kind) {
  const match = typeof phase === 'string' ? new RegExp(`^${kind}:(\\d+)$`).exec(phase) : null;
  return match ? Number(match[1]) : null;
}
// A teammate that ended, or left the app, can't play another match.
export const gone = state => !state || state.phase === DONE || state.phase === STOPPED;
// Whether an account's published state says it runs Liên Đấu 3vs3 now.
export const running = state => !!state && (state.role === 'leader' || state.role === 'member')
  && typeof state.phase === 'string' && !gone(state);
// A teammate in a match or reading its Túi Liên Đấu may take a while before it answers.
export const playing = state => state?.phase === MATCH || state?.phase === AFTER;

// A character name as the game shows it, without a cross-server "[n] " tag.
export const plainName = name => String(name ?? '').trim().replace(/^\[\d+\]\s*/, '').trim();

// The player's choices, saved per account: Làm đội trưởng (`lead`), on for exactly one account of the team, and the
// switches. `matchPower` and `matchLevel` are the game's two Bắt cặp boxes, which only the leader sets. Names aren't saved: the team is the accounts running Liên Đấu 3vs3 at once.
export function normalizeArenaSettings(raw) {
  const settings = raw && typeof raw === 'object' ? raw : {};
  return {
    lead: settings.lead === true,
    matchPower: settings.matchPower !== false,
    matchLevel: settings.matchLevel !== false,
    preferBoss: settings.preferBoss === true,
    charms: settings.charms !== false,
    drops: settings.drops !== false,
    claim: settings.claim !== false,
    loot: settings.loot === true,
    sort: settings.sort === true,
    stopAtLimit: settings.stopAtLimit !== false,
  };
}

const COUNT_WORDS = ['không', 'một', 'hai', 'ba', 'bốn', 'năm', 'sáu'];
const countWord = count => COUNT_WORDS[count] ?? String(count);

// The team, from this account (`self`: { name, role }) and the other accounts' states on the channel (`others`), of
// which those `running` count. One of:
// - ready: `team` is { leader, members }, the members in name order, so every account finds the same team.
// - wait: not yet; `message` says what is awaited, and `missing` what is still missing, for a timeout's message.
// - stop: more than three running, more than one leader, or two accounts with one character name.
export function arenaTeam(self, others) {
  const runners = [self, ...others.filter(running)];
  const names = runners.map(state => state.name);
  const all = [self.name, ...others.map(state => state.name)];
  const twice = names.find(name => all.filter(each => each === name).length > 1);
  if (twice) return { kind: 'stop', message: `Có hai tài khoản cùng nhân vật ${twice}. Hãy chỉ mở mỗi nhân vật một lần.` };
  if (runners.length > 3) {
    return {
      kind: 'stop',
      message: `Có ${countWord(runners.length)} tài khoản đang chạy Liên Đấu 3vs3: ${[...names].sort().join(', ')}. Một đội chỉ có ba tài khoản.`,
    };
  }
  const leaders = runners.filter(state => state.role === 'leader').map(state => state.name).sort();
  if (leaders.length > 1) return { kind: 'stop', message: `Có ${countWord(leaders.length)} tài khoản bật Làm đội trưởng: ${leaders.join(', ')}.` };
  const short = 3 - runners.length;
  if (!short && leaders.length) {
    const members = runners.filter(state => state.role === 'member').map(state => state.name).sort();
    return { kind: 'ready', team: { leader: leaders[0], members } };
  }
  const noLeader = 'chưa có tài khoản nào bật Làm đội trưởng';
  if (!short) return { kind: 'wait', message: 'Chưa có tài khoản nào bật Làm đội trưởng…', missing: noLeader };
  const accounts = `${short} tài khoản bấm Liên Đấu 3vs3`;
  if (leaders.length) return { kind: 'wait', message: `Đang chờ thêm ${accounts}…`, missing: `còn thiếu ${accounts}` };
  return { kind: 'wait', message: `Đang chờ thêm ${accounts}, ${noLeader}…`, missing: `còn thiếu ${accounts} và ${noLeader}` };
}

// The team's three names, the leader first.
export const teamNames = team => [team.leader, ...team.members];

// Minutes from midnight in Vietnam's time.
const vnMinutes = now => {
  const date = new Date(now + 7 * 3_600_000);
  return date.getUTCHours() * 60 + date.getUTCMinutes();
};
// Whether the arena is open at `now`.
export const arenaOpen = now => HOURS.some(([from, to]) => vnMinutes(now) >= from && vnMinutes(now) < to);
export const HOURS_TEXT = '01:00-02:00, 09:00-12:00, 14:00-17:00 và 22:30-23:30';

// The leader's next step toward a team of exactly the three (`team`: { leader, members }), from the team window as the arena page read it
// (`roster`: { inTeam, leader, members: [names] }) and the names it already invited this round. One of:
// - create: no team yet; press Tạo nhóm.
// - kick: `name` isn't one of the three; remove them.
// - invite: `name` is missing and not invited yet.
// - wait: every missing member was invited; read the team again.
// - ready: the team is exactly the three, led by this account.
// - stop: the account is in someone else's team, which it won't leave on its own.
export function formStep(team, self, roster, invited = []) {
  if (!roster.inTeam) return { kind: 'create' };
  if (roster.leader !== self) {
    return { kind: 'stop', message: `${self} đang ở nhóm của ${roster.leader || 'người khác'}. Hãy rời nhóm đó rồi bắt đầu lại.` };
  }
  const names = teamNames(team);
  const outsider = roster.members.find(name => !names.includes(name));
  if (outsider) return { kind: 'kick', name: outsider };
  const missing = team.members.filter(name => !roster.members.includes(name));
  if (!missing.length) return { kind: 'ready' };
  const next = missing.find(name => !invited.includes(name));
  return next ? { kind: 'invite', name: next } : { kind: 'wait', missing };
}

// A member's next step: in the leader's team already, needing an invite, or in a team it won't leave on its own.
export function joinStep(team, self, roster) {
  if (!roster.inTeam) return { kind: 'join' };
  if (roster.leader === team.leader && roster.members.includes(self)) return { kind: 'joined' };
  return { kind: 'stop', message: `${self} đang ở nhóm của ${roster.leader || 'người khác'}. Hãy rời nhóm đó rồi bắt đầu lại.` };
}

// Tự Đánh in a match: the whole arena map, enemy players only (and, with Ưu tiên đánh Boss, the enemy boss first),
// teammates spared, and no revive of ours: the arena revives on its own. With Nhặt đồ trong trận it also picks up every
// kind of item within DROP_RANGE before anything else, firing at whoever is in reach on the way, without jumping. Otherwise it
// jumps as the player's Tự PK switch Nhảy liên tục khi PK and its style say.
export const arenaFight = (settings, { jumpToPlayers, pkJumpStyle = 'around' }) => ({
  targetMode: 'playersOnly', wholeMap: true, bossFirst: settings.preferBoss, revive: false, townOnDeath: false,
  loot: settings.drops ? { categories: ['money', 'equip', 'task', 'drug', 'material', 'other'], minLevel: 0, minQuality: 0, ownSect: false } : null,
  lootAside: settings.drops ? { reach: DROP_RANGE } : null,
  oneShot: false, elites: true, jumpToPlayers, pkJumpStyle, spare: 'party',
});

// The match's objectives, in tiles and milliseconds. An enemy this near is fought before any objective; a Thần Phù or
// an item on the ground is picked up only this near. The boss spot on Thập Tự is only ShibaAutoMKH's claim (docs/findings/arena.md): with
// Ưu tiên đánh Boss and nothing in sight, the character walks there until this near. A failed capture is tried again
// after FLAG_SKIP_MS, a failed pickup after CHARM_SKIP_MS; an item Tự Đánh leaves on the ground doesn't hold up the
// objectives for DROP_SKIP_MS. The result's exit is pressed once, this long after the result
// window shows, if the game hasn't sent the character back by then.
export const ENEMY_NEAR = 6;
export const CHARM_RANGE = 10;
export const DROP_RANGE = 10;
export const BOSS_SPOT = Object.freeze({ tx: 60, ty: 30 });
export const BOSS_NEAR = 6;
export const FLAG_SKIP_MS = 20_000;
export const CHARM_SKIP_MS = 60_000;
export const DROP_SKIP_MS = 60_000;
export const EXIT_AFTER_MS = 10_000;

// An item's key in `skips`, apart from the flags' and Thần Phù's IDs.
const dropKey = drop => `drop:${drop.id}`;

const tiles = (a, b) => Math.max(Math.abs(a.tx - b.tx), Math.abs(a.ty - b.ty));

// The keys of the items on the ground near enough to pick up.
export const dropsNear = match => (match.drops ?? []).filter(drop => tiles(match.at, drop) <= DROP_RANGE).map(dropKey);

// The next objective in a match, from the arena page's `match` facts. `skips` maps an object's id to the time it may be
// tried again. One of:
// - wait: a capture is being cast; let it finish.
// - fight: an enemy is within ENEMY_NEAR, with Nhặt đồ trong trận an item is within DROP_RANGE (Tự Đánh picks it up),
//   or there is nothing else to do.
// - capture: on Vân Đài, the nearest flag that isn't ours.
// - charm: with Nhặt Thần Phù, the nearest Thần Phù within CHARM_RANGE.
// - walk: with Ưu tiên đánh Boss, on Thập Tự with no boss or enemy in sight, toward BOSS_SPOT.
export function matchStep(match, settings, sceneId, skips, now) {
  if (match.casting) return { kind: 'wait' };
  const here = match.at;
  if (match.enemies.some(enemy => tiles(here, enemy) <= ENEMY_NEAR)) return { kind: 'fight' };
  const free = object => !(skips.get(object.id) > now);
  if (settings.drops && dropsNear(match).some(drop => !(skips.get(drop) > now))) return { kind: 'fight' };
  const nearest = list => list.reduce((best, item) => (!best || tiles(here, item) < tiles(here, best) ? item : best), null);
  if (sceneId === VAN_DAI) {
    const flag = nearest(match.flags.filter(item => !item.ours && free(item)));
    if (flag) return { kind: 'capture', id: flag.id, name: flag.name };
  }
  if (settings.charms) {
    const charm = nearest(match.charms.filter(item => free(item) && tiles(here, item) <= CHARM_RANGE));
    if (charm) return { kind: 'charm', id: charm.id };
  }
  if (sceneId === THAP_TU && settings.preferBoss && !match.bosses.length && !match.enemies.length
    && tiles(here, BOSS_SPOT) > BOSS_NEAR) {
    return { kind: 'walk', ...BOSS_SPOT };
  }
  return { kind: 'fight' };
}

// How long a failed objective of `kind` ('capture' or 'charm') is passed over.
export const skipFor = kind => (kind === 'charm' ? CHARM_SKIP_MS : FLAG_SKIP_MS);

// Whether the Túi Liên Đấu's limit line (`bag`: { left, max }) says no more danh vọng today.
export const limitReached = bag => Number.isSafeInteger(bag?.left) && bag.left <= 0 && bag.max > 0;

// The run's last line.
export const arenaSummary = matches => `Đã đấu ${matches} trận Liên Đấu 3vs3.`;
