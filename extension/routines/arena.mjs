// Liên Đấu 3vs3: three of the player's own accounts in the desktop app play the game's cross-server 3v3 arena
// together. One account leads: it forms the game's team with exactly the two configured members, kicks anyone else,
// and presses Bắt đầu. The two members accept the leader's team invite and agree to the game's registration prompt.
// In a match each fights enemies near it with our Tự Đánh, captures flags on Vân Đài, and may pick up Thần Phù and walk
// toward the boss spot on Thập Tự (matchStep); after the result it presses Thoát thi đấu once if the game hasn't sent it
// back. After a match each may take the Túi Liên Đấu's items into the bag and sort the bag, and the run ends at the
// day's chân khí limit or when the arena's hours end. The accounts coordinate through the app's team channel
// (app/team.mjs); the extension has no teammates, so it never runs this. Every decision here reads the facts the arena
// page and the team channel report.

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
// Names are at most this long in the panel.
export const NAME_MAX = 40;

// Phases each account publishes on the team channel. `team:N` is the leader's word that the team is exactly the three
// for round N; `ready:N` is a member's word that it waits for round N's registration prompt.
export const WAITING = 'wait';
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

// A character name as the game shows it, without a cross-server "[n] " tag.
export const plainName = name => String(name ?? '').trim().replace(/^\[\d+\]\s*/, '').trim();
const nameArg = value => (typeof value === 'string' ? plainName(value).slice(0, NAME_MAX) : '');

// The player's choices, saved per account: the leader's and the two members' character names, and the switches.
// Every account of the team can hold the same choices: each finds its own role by its character's name.
export function normalizeArenaSettings(raw) {
  const settings = raw && typeof raw === 'object' ? raw : {};
  const members = Array.isArray(settings.members) ? settings.members : [];
  return {
    leader: nameArg(settings.leader),
    members: [nameArg(members[0]), nameArg(members[1])],
    preferBoss: settings.preferBoss === true,
    charms: settings.charms !== false,
    loot: settings.loot === true,
    sort: settings.sort === true,
    stopAtLimit: settings.stopAtLimit !== false,
  };
}

// Why the names can't form a team, or ''.
export function settingsProblem(settings) {
  const names = [settings.leader, ...settings.members];
  if (names.some(name => !name)) return 'Hãy điền tên đội trưởng và hai thành viên.';
  if (new Set(names).size !== 3) return 'Tên đội trưởng và hai thành viên phải khác nhau.';
  return '';
}

// This account's role, by its character's name: 'leader', 'member', or null when the team doesn't name it.
export function arenaRole(settings, self) {
  if (self && self === settings.leader) return 'leader';
  if (self && settings.members.includes(self)) return 'member';
  return null;
}

// The team's three names, the leader first.
export const teamNames = settings => [settings.leader, ...settings.members];
// The other two accounts of the team, as this one waits for them.
export const mates = (settings, self) => teamNames(settings).filter(name => name !== self);

// Minutes from midnight in Vietnam's time.
const vnMinutes = now => {
  const date = new Date(now + 7 * 3_600_000);
  return date.getUTCHours() * 60 + date.getUTCMinutes();
};
// Whether the arena is open at `now`.
export const arenaOpen = now => HOURS.some(([from, to]) => vnMinutes(now) >= from && vnMinutes(now) < to);
export const HOURS_TEXT = '01:00-02:00, 09:00-12:00, 14:00-17:00 và 22:30-23:30';

// The leader's next step toward a team of exactly the three, from the team window as the arena page read it
// (`roster`: { inTeam, leader, members: [names] }) and the names it already invited this round. One of:
// - create: no team yet; press Tạo nhóm.
// - kick: `name` isn't one of the three; remove them.
// - invite: `name` is missing and not invited yet.
// - wait: every missing member was invited; read the team again.
// - ready: the team is exactly the three, led by this account.
// - stop: the account is in someone else's team, which it won't leave on its own.
export function formStep(settings, self, roster, invited = []) {
  if (!roster.inTeam) return { kind: 'create' };
  if (roster.leader !== self) {
    return { kind: 'stop', message: `${self} đang ở nhóm của ${roster.leader || 'người khác'}. Hãy rời nhóm đó rồi bắt đầu lại.` };
  }
  const names = teamNames(settings);
  const outsider = roster.members.find(name => !names.includes(name));
  if (outsider) return { kind: 'kick', name: outsider };
  const missing = settings.members.filter(name => !roster.members.includes(name));
  if (!missing.length) return { kind: 'ready' };
  const next = missing.find(name => !invited.includes(name));
  return next ? { kind: 'invite', name: next } : { kind: 'wait', missing };
}

// A member's next step: in the leader's team already, needing an invite, or in a team it won't leave on its own.
export function joinStep(settings, self, roster) {
  if (!roster.inTeam) return { kind: 'join' };
  if (roster.leader === settings.leader && roster.members.includes(self)) return { kind: 'joined' };
  return { kind: 'stop', message: `${self} đang ở nhóm của ${roster.leader || 'người khác'}. Hãy rời nhóm đó rồi bắt đầu lại.` };
}

// Tự Đánh in a match: the whole arena map, enemy players only (and, with Ưu tiên đánh Boss, the enemy boss first),
// teammates spared, no loot, and no revive of ours: the arena revives on its own. It jumps as the player's Tự Đánh
// switch Nhảy liên tục khi PK and its style say.
export const arenaFight = (settings, { jumpToPlayers, pkJumpStyle = 'around' }) => ({
  targetMode: 'playersOnly', wholeMap: true, bossFirst: settings.preferBoss, loot: null, revive: false, townOnDeath: false,
  oneShot: false, elites: true, jumpToPlayers, pkJumpStyle, spare: 'party',
});

// The match's objectives, in tiles and milliseconds. An enemy this near is fought before any objective; a Thần Phù is
// picked up only this near. The boss spot on Thập Tự is only ShibaAutoMKH's claim (docs/findings/arena.md): with
// Ưu tiên đánh Boss and nothing in sight, the character walks there until this near. A failed capture is tried again
// after FLAG_SKIP_MS, a failed pickup after CHARM_SKIP_MS. The result's exit is pressed once, this long after the result
// window shows, if the game hasn't sent the character back by then.
export const ENEMY_NEAR = 6;
export const CHARM_RANGE = 10;
export const BOSS_SPOT = Object.freeze({ tx: 60, ty: 30 });
export const BOSS_NEAR = 6;
export const FLAG_SKIP_MS = 20_000;
export const CHARM_SKIP_MS = 60_000;
export const EXIT_AFTER_MS = 10_000;

const tiles = (a, b) => Math.max(Math.abs(a.tx - b.tx), Math.abs(a.ty - b.ty));

// The next objective in a match, from the arena page's `match` facts. `skips` maps an object's id to the time it may be
// tried again. One of:
// - wait: a capture is being cast; let it finish.
// - fight: an enemy is within ENEMY_NEAR, or there is nothing else to do.
// - capture: on Vân Đài, the nearest flag that isn't ours.
// - charm: with Nhặt Thần Phù, the nearest Thần Phù within CHARM_RANGE.
// - walk: with Ưu tiên đánh Boss, on Thập Tự with no boss or enemy in sight, toward BOSS_SPOT.
export function matchStep(match, settings, sceneId, skips, now) {
  if (match.casting) return { kind: 'wait' };
  const here = match.at;
  if (match.enemies.some(enemy => tiles(here, enemy) <= ENEMY_NEAR)) return { kind: 'fight' };
  const free = object => !(skips.get(object.id) > now);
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

// Whether the Túi Liên Đấu's limit line (`bag`: { left, max }) says no more chân khí today.
export const limitReached = bag => Number.isSafeInteger(bag?.left) && bag.left <= 0 && bag.max > 0;

// The run's last line.
export const arenaSummary = matches => `Đã đấu ${matches} trận Liên Đấu 3vs3.`;
