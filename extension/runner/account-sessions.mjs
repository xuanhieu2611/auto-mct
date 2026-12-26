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
import { stallPage } from '../game/stall-page.mjs';
import { supplyPage } from '../game/supply-page.mjs';
import { teleportPage } from '../game/teleport-page.mjs';
import { travelPage } from '../game/travel-page.mjs';
import { watchPkKey } from '../game/watch-pk-key.mjs';
import { watchSkillNotices } from '../game/watch-skill-notices.mjs';
import { createArenaSession } from './arena-session.mjs';
import { createAssassinSession } from './assassin-session.mjs';
import { createConnection } from './connection.mjs';
import { createDailySession, dailySteps } from './daily-session.mjs';
import { createDungeonSession } from './dungeon-session.mjs';
import { createEscortSession } from './escort-session.mjs';
import { createGiftSession } from './gift-session.mjs';
import { createGraphicsSession } from './graphics-session.mjs';
import { createMarketSession } from './market-session.mjs';
import { createMissionSession } from './mission-session.mjs';
import { createPkKey } from './pk-key.mjs';
import { createPkSession } from './pk-session.mjs';
import { createRecoverySession } from './recovery-session.mjs';
import { createSkillSession } from './skill-session.mjs';
import { createSpendLedger, SPENDS, usedOne } from './spend-ledger.mjs';
import { teamOf } from './team.mjs';
import { createTrainingSession } from './training-session.mjs';

// One account's routine sessions, built on that account's `api`: Võ công, Phó bản, Nhiệm vụ, Vận tiêu, Thích Khách, Liên Đấu 3vs3
// (only in the desktop app, whose accounts have teammates), Nhận quà, Tự Đánh with its walk back after a death, Tự PK, Hàng ngày, which
// runs the others one after another, Đồ họa nhẹ, which keeps the game's low graphics values on while switched on, Mua ở gian hàng, which
// looks up and buys the player's listed items beside them, and Kết nối lại, which goes on with whichever of them a lost connection cut off. The
// extension's panel builds them itself; the desktop app builds one set per account in its session host, apart from any panel.
export function createAccountSessions(api) {
  // Every page that acts goes through the ledger, so a cut-off routine isn't resumed over an unconfirmed spend.
  const ledger = createSpendLedger();
  const page = (func, options) => ledger.track(createPageAdapter(api, func), options);
  const fighter = () => ledger.track(createCombatAdapter(api));
  const walker = () => page(travelPage, { onResult: (name, result) => recovery.walked(name, result) });
  const skill = createSkillSession({
    inspect: includeSkills => inspectActiveTab(api, includeSkills),
    readPinned: target => inspectPinnedSkills(api, target),
    watch: (target, handlers) => watchSkillNotices(api, target, handlers),
    upgrades: createNativeUpgrade(api),
  });
  const dungeon = createDungeonSession({
    fighter: fighter(), walker: walker(), leaver: page(leavePage),
    prober: page(dungeonProbe), crosser: page(crossPage, { spends: SPENDS.cross }),
    entrant: page(dungeonEntryPage), mazeReward: page(mazeRewardPage), storage: api.storage.local,
  });
  const mission = createMissionSession({
    fighter: fighter(), walker: walker(), missioner: page(missionPage, { spends: SPENDS.mission }),
    storage: api.storage.local,
  });
  const escort = createEscortSession({
    walker: walker(), escorter: page(escortPage, { spends: SPENDS.escort }), storage: api.storage.local,
  });
  const assassin = createAssassinSession({
    walker: walker(), fighter: fighter(), assassin: page(assassinPage, { spends: SPENDS.assassin }),
    channeler: page(channelPage), storage: api.storage.local,
  });
  const arena = createArenaSession({
    arena: page(arenaPage), fighter: fighter(), storage: api.storage.local, team: teamOf(api),
    cut: () => recovery.cut(),
  });
  // Nhận quà moves nothing, so it neither waits for nor holds the routines that control the character.
  const gift = createGiftSession({ gifter: createPageAdapter(api, giftPage) });
  // Đồ họa nhẹ changes only how this game window draws, so it runs beside everything else.
  const graphics = createGraphicsSession({ page: createPageAdapter(api, graphicsPage), storage: api.storage.local });
  // Tự PK fights with the same engine as Tự Đánh, so neither starts while the other runs. It asks only while it is off
  // itself, so its own part of `characterBusy` is false then.
  const pk = createPkSession({
    combat: fighter(), storage: api.storage.local,
    otherBusy: () => characterBusy() || training.busy() || daily.busy(),
  });
  const characterBusy = () => skill.busy() || pk.busy() || dungeon.busy() || mission.busy() || escort.busy() || assassin.busy() || arena.busy();
  const training = createTrainingSession({
    combat: fighter(),
    walker: walker(),
    teleport: page(teleportPage, { spends: SPENDS.teleport }),
    supplier: page(supplyPage, { spends: SPENDS.supply, confirms: usedOne }),
    boss: page(bossPage), channeler: page(channelPage),
    storage: api.storage.local,
    otherBusy: characterBusy,
    refreshBlocked: () => characterBusy() || daily.busy(),
    onTrouble: (message, options) => recovery.trouble(message, options),
    settleSpend: () => ledger.clear(),
  });
  const daily = createDailySession({
    steps: dailySteps({ mission, dungeon, escort, assassin, arena, gift, training }),
    storage: api.storage.local,
    missionSettings: () => mission.snapshot().settings,
    otherBusy: () => characterBusy() || training.busy(),
  });
  // Mua ở gian hàng moves nothing, so it runs beside Tự Đánh, Tự PK, and Phó bản. It waits for the routines that confirm
  // their own spending or gifts by the same bag and balances.
  const market = createMarketSession({
    staller: createPageAdapter(api, stallPage), storage: api.storage.local,
    holder: () => [
      ['Nhiệm vụ', mission.busy], ['Vận tiêu', escort.busy], ['Thích Khách', assassin.busy], ['Liên Đấu 3vs3', arena.busy],
      ['Nhận quà', gift.busy], ['chuyến đi', () => training.tripBusy() || training.snapshot().outing?.active === true],
    ].find(([, running]) => running())?.[0] ?? null,
    spending: () => ledger.pending() !== null,
  });
  const connection = createConnection(api);
  const routines = { training, pk, dungeon, mission, escort, assassin, arena, daily };
  const recovery = createRecoverySession({ sessions: routines, connection, ledger });
  // What the player starts and stops goes through here, so nothing goes on by itself after their Dừng. Hàng ngày and the
  // recovery itself use the sessions directly.
  const byPlayer = Object.fromEntries(Object.entries(routines).map(([name, session]) => {
    const own = { ...session };
    for (const action of ['start', 'startQueue', 'stop', 'stopTrip']) {
      if (session[action]) own[action] = (...args) => {
        // A Start while a routine waits to go on takes its place; one that finds it running changes nothing.
        if (action.startsWith('stop') || recovery.busy()) recovery.stop();
        return session[action](...args);
      };
    }
    return [name, own];
  }));
  // Tab in the game starts and stops Tự PK as the player's own buttons do. It isn't a routine and has nothing to show.
  const pkKey = createPkKey({ pk: byPlayer.pk, recovery, attach: handlers => watchPkKey(api, handlers) });
  return { ...byPlayer, skill, gift, graphics, market, recovery, pkKey };
}
