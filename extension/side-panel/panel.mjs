import { dungeonById } from '../routines/dungeon.mjs';
import { spotLabel } from '../routines/travel.mjs';
import { createAccountSessions } from '../runner/account-sessions.mjs';
import { mountAccessPanel } from './access-panel.mjs';
import { mountArenaPanel } from './arena-panel.mjs';
import { mountAssassinPanel } from './assassin-panel.mjs';
import { mountCombatPanel } from './combat-panel.mjs';
import { mountDailyPanel } from './daily-panel.mjs';
import { mountDemoPanel } from './demo-panel.mjs';
import { mountDisplayPanel } from './display-panel.mjs';
import { mountDungeonPanel } from './dungeon-panel.mjs';
import { mountEscortPanel } from './escort-panel.mjs';
import { mountGiftPanel } from './gift-panel.mjs';
import { mountMissionPanel } from './mission-panel.mjs';
import { mountSkillPanel } from './skill-panel.mjs';
import { mountTravelPanel } from './travel-panel.mjs';
import { mountUi } from './ui.mjs';
import { mountView } from './view.mjs';

// Renders one account's sessions with that account's `api`, and returns `show({ api, sessions })`, which renders
// another account's in the same controls. Each routine's session keeps going whatever the panel shows; the controls
// render it and pass actions to it.
function mountPanel({ api, sessions }) {
  let current = sessions;
  const showView = mountView({ document, api });
  const showAccess = mountAccessPanel({ document, window, api });
  mountDemoPanel(document, navigator.clipboard);
  // The section heading of another running routine, or null, so a locked section can name it.
  function runningElsewhere(self) {
    // Hàng ngày runs the others, so it holds them while it runs.
    const id = [['daily', 'daily-heading'], ['training', 'training-heading'], ['dungeon', 'dungeon-heading'], ['mission', 'mission-heading'], ['escort', 'escort-heading'], ['assassin', 'assassin-heading'], ['arena', 'arena-heading']]
      .find(([name]) => name !== self && current[name].busy())?.[1];
    return id ? document.getElementById(id) : null;
  }
  // Training, phó bản, missions, Vận tiêu, Thích Khách, Liên Đấu 3vs3, Hàng ngày, trips, and manual upgrades all control the character, so only one
  // runs at a time. Hàng ngày counts as running while any of its steps does.
  let training;
  let dungeon;
  let mission;
  let escort;
  let assassin;
  let arena;
  let daily;
  const skill = mountSkillPanel({
    document, session: current.skill,
    trainingBusy: () => current.training.busy() || current.dungeon.busy() || current.mission.busy() || current.escort.busy() || current.assassin.busy() || current.arena.busy() || current.daily.busy(),
    onControlsChanged: () => { training?.sync(); dungeon?.sync(); mission?.sync(); escort?.sync(); assassin?.sync(); arena?.sync(); daily?.sync(); },
  });
  training = mountCombatPanel({
    document, api, session: current.training, clipboard: navigator.clipboard,
    otherBusy: () => current.skill.busy() || current.dungeon.busy() || current.mission.busy() || current.escort.busy() || current.assassin.busy() || current.arena.busy() || current.daily.busy(),
    onChange: skill.sync,
    onLootChanged: () => { dungeon?.sync(); mission?.sync(); daily?.sync(); },
  });
  dungeon = mountDungeonPanel({
    document, session: current.dungeon,
    loot: training.loot,
    lootLabel: training.lootLabel,
    otherBusy: () => current.skill.busy() || current.training.busy() || current.mission.busy() || current.escort.busy() || current.assassin.busy() || current.arena.busy() || current.daily.busy(),
    holder: () => runningElsewhere('dungeon'),
    onChange: skill.sync,
  });
  mission = mountMissionPanel({
    document, session: current.mission,
    loot: training.loot,
    lootLabel: training.lootLabel,
    otherBusy: () => current.skill.busy() || current.training.busy() || current.dungeon.busy() || current.escort.busy() || current.assassin.busy() || current.arena.busy() || current.daily.busy(),
    holder: () => runningElsewhere('mission'),
    onChange: skill.sync,
  });
  daily = mountDailyPanel({
    document, session: current.daily,
    loot: training.loot,
    lootLabel: training.lootLabel,
    dungeonSettings: dungeon.settings,
    dungeonLabel: () => {
      const names = (current.dungeon.snapshot()?.list ?? []).filter(entry => entry.on).map(entry => dungeonById(entry.id)?.name ?? entry.id);
      return names.length ? names.join(', ') : 'Chưa chọn';
    },
    spotLabel: () => {
      const spot = current.training.snapshot()?.spot;
      return spot ? spotLabel(spot) : 'Chưa có. Bắt đầu Tự Đánh ở chỗ luyện một lần.';
    },
    otherBusy: () => current.skill.busy() || current.training.busy() || current.dungeon.busy() || current.mission.busy() || current.escort.busy() || current.assassin.busy() || current.arena.busy(),
    holder: () => runningElsewhere('daily'),
    onChange: skill.sync,
  });
  escort = mountEscortPanel({
    document, session: current.escort,
    otherBusy: () => current.skill.busy() || current.training.busy() || current.dungeon.busy() || current.mission.busy() || current.assassin.busy() || current.arena.busy() || current.daily.busy(),
    holder: () => runningElsewhere('escort'),
    onChange: skill.sync,
  });
  assassin = mountAssassinPanel({
    document, session: current.assassin,
    otherBusy: () => current.skill.busy() || current.training.busy() || current.dungeon.busy() || current.mission.busy() || current.escort.busy() || current.arena.busy() || current.daily.busy(),
    holder: () => runningElsewhere('assassin'),
    onChange: skill.sync,
  });
  arena = mountArenaPanel({
    document, session: current.arena,
    otherBusy: () => current.skill.busy() || current.training.busy() || current.dungeon.busy() || current.mission.busy() || current.escort.busy() || current.assassin.busy() || current.daily.busy(),
    holder: () => runningElsewhere('arena'),
    onChange: skill.sync,
  });
  const travel = mountTravelPanel({ document, session: current.training, onChange: skill.sync });
  const showGift = mountGiftPanel({ document, session: current.gift });
  const showDisplay = mountDisplayPanel({ document, api, graphics: current.graphics });
  mountUi(document);

  const version = api.runtime?.getManifest?.().version;
  const shell = api.host ? 'ứng dụng Auto MCT' : 'tiện ích Chrome';
  document.getElementById('about-version').textContent = version ? `Phiên bản ${version}, ${shell}.` : '';

  return ({ api: nextApi, sessions: next }) => {
    current = next;
    showView(nextApi);
    showAccess(nextApi);
    skill.show(next.skill);
    training.show(next.training, nextApi);
    dungeon.show(next.dungeon);
    mission.show(next.mission);
    escort.show(next.escort);
    assassin.show(next.assassin);
    arena.show(next.arena);
    daily.show(next.daily);
    travel.show(next.training);
    showGift(next.gift);
    showDisplay(nextApi, next.graphics);
    // Every section has its new account now, so each locks against the others' actual state.
    skill.sync();
  };
}

if (chrome.host?.showAccounts) {
  // The desktop app's window has one panel and shows the selected account in it. Its sessions run in the app's
  // session host, so switching accounts only changes what the panel shows: nothing stops or starts. The controls
  // mount once and then show each account in place. While an account's snapshots are on their way the panel is
  // hidden, so nothing of the account shown before passes for it.
  let show = null;
  chrome.host.showAccounts({
    loading() {
      document.body.hidden = true;
      delete document.body.dataset.account;
    },
    show({ accountId, api, sessions }) {
      if (show) show({ api, sessions });
      else show = mountPanel({ api, sessions });
      document.body.dataset.account = accountId;
      document.body.hidden = false;
    },
  });
} else {
  // The extension builds its sessions here, and they end with the panel: closing it stops every routine.
  const sessions = createAccountSessions(chrome);
  mountPanel({ api: chrome, sessions });
  window.addEventListener('pagehide', () => {
    // Hàng ngày first, so it starts no step after the one that stops.
    sessions.daily.stop();
    sessions.skill.stopAuto();
    void sessions.training.stop();
    sessions.dungeon.stop();
    sessions.mission.stop();
    sessions.escort.stop();
    sessions.assassin.stop();
    sessions.arena.stop();
    sessions.gift.stop();
    sessions.training.stopTrip();
  });
}
