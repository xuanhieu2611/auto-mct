import { arenaPage } from '../game/arena-page.mjs';
import { assassinPage } from '../game/assassin-page.mjs';
import { bossPage } from '../game/boss-page.mjs';
import { channelPage } from '../game/channel-page.mjs';
import { createCombatAdapter } from '../game/combat-adapter.mjs';
import { crossPage } from '../game/cross-page.mjs';
import { dungeonEntryPage } from '../game/dungeon-entry-page.mjs';
import { mazeRewardPage } from '../game/maze-reward-page.mjs';
import { dungeonProbe } from '../game/dungeon-probe.mjs';
import { escortPage } from '../game/escort-page.mjs';
import { giftPage } from '../game/gift-page.mjs';
import { graphicsPage } from '../game/graphics-page.mjs';
import { inspectActiveTab, inspectPinnedSkills } from '../game/inspect.mjs';
import { leavePage } from '../game/leave-page.mjs';
import { missionPage } from '../game/mission-page.mjs';
import { createNativeUpgrade } from '../game/native-upgrade.mjs';
import { createPageAdapter } from '../game/page-adapter.mjs';
import { supplyPage } from '../game/supply-page.mjs';
import { teleportPage } from '../game/teleport-page.mjs';
import { travelPage } from '../game/travel-page.mjs';
import { watchSkillNotices } from '../game/watch-skill-notices.mjs';
import { createArenaSession } from './arena-session.mjs';
import { createAssassinSession } from './assassin-session.mjs';
import { createDailySession, dailySteps } from './daily-session.mjs';
import { createDungeonSession } from './dungeon-session.mjs';
import { createEscortSession } from './escort-session.mjs';
import { createGiftSession } from './gift-session.mjs';
import { createGraphicsSession } from './graphics-session.mjs';
import { createMissionSession } from './mission-session.mjs';
import { createPkSession } from './pk-session.mjs';
import { createSkillSession } from './skill-session.mjs';
import { teamOf } from './team.mjs';
import { createTrainingSession } from './training-session.mjs';

// One account's routine sessions, built on that account's `api`: Võ công, Phó bản, Nhiệm vụ, Vận tiêu, Thích Khách, Liên Đấu 3vs3
// (only in the desktop app, whose accounts have teammates), Nhận quà, Tự Đánh with its walk back after a death, Tự PK, Hàng ngày, which
// runs the others one after another, and Đồ họa nhẹ, which keeps the game's low graphics values on while switched on. The
// extension's panel builds them itself; the desktop app builds one set per account in its session host, apart from any panel.
export function createAccountSessions(api) {
  const skill = createSkillSession({
    inspect: includeSkills => inspectActiveTab(api, includeSkills),
    readPinned: target => inspectPinnedSkills(api, target),
    watch: (target, handlers) => watchSkillNotices(api, target, handlers),
    upgrades: createNativeUpgrade(api),
  });
  const dungeon = createDungeonSession({
    fighter: createCombatAdapter(api), walker: createPageAdapter(api, travelPage), leaver: createPageAdapter(api, leavePage),
    prober: createPageAdapter(api, dungeonProbe), crosser: createPageAdapter(api, crossPage),
    entrant: createPageAdapter(api, dungeonEntryPage), mazeReward: createPageAdapter(api, mazeRewardPage), storage: api.storage.local,
  });
  const mission = createMissionSession({
    fighter: createCombatAdapter(api), walker: createPageAdapter(api, travelPage), missioner: createPageAdapter(api, missionPage),
    storage: api.storage.local,
  });
  const escort = createEscortSession({
    walker: createPageAdapter(api, travelPage), escorter: createPageAdapter(api, escortPage), storage: api.storage.local,
  });
  const assassin = createAssassinSession({
    walker: createPageAdapter(api, travelPage), fighter: createCombatAdapter(api), assassin: createPageAdapter(api, assassinPage),
    channeler: createPageAdapter(api, channelPage), storage: api.storage.local,
  });
  const arena = createArenaSession({
    arena: createPageAdapter(api, arenaPage), fighter: createCombatAdapter(api), storage: api.storage.local, team: teamOf(api),
  });
  // Nhận quà moves nothing, so it neither waits for nor holds the routines that control the character.
  const gift = createGiftSession({ gifter: createPageAdapter(api, giftPage) });
  // Đồ họa nhẹ changes only how this game window draws, so it runs beside everything else.
  const graphics = createGraphicsSession({ page: createPageAdapter(api, graphicsPage), storage: api.storage.local });
  // Tự PK fights with the same engine as Tự Đánh, so neither starts while the other runs. It asks only while it is off
  // itself, so its own part of `characterBusy` is false then.
  const pk = createPkSession({
    combat: createCombatAdapter(api), storage: api.storage.local,
    otherBusy: () => characterBusy() || training.busy() || daily.busy(),
  });
  const characterBusy = () => skill.busy() || pk.busy() || dungeon.busy() || mission.busy() || escort.busy() || assassin.busy() || arena.busy();
  const training = createTrainingSession({
    combat: createCombatAdapter(api),
    walker: createPageAdapter(api, travelPage),
    teleport: createPageAdapter(api, teleportPage),
    supplier: createPageAdapter(api, supplyPage),
    boss: createPageAdapter(api, bossPage), channeler: createPageAdapter(api, channelPage),
    storage: api.storage.local,
    otherBusy: characterBusy,
    refreshBlocked: () => characterBusy() || daily.busy(),
  });
  const daily = createDailySession({
    steps: dailySteps({ mission, dungeon, escort, assassin, arena, gift, training }),
    storage: api.storage.local,
    missionSettings: () => mission.snapshot().settings,
    otherBusy: () => characterBusy() || training.busy(),
  });
  return { training, pk, dungeon, mission, skill, escort, assassin, arena, gift, daily, graphics };
}
