import { createAccountSessions } from '../runner/account-sessions.mjs';
import { mountAccessPanel } from './access-panel.mjs';
import { mountCombatPanel } from './combat-panel.mjs';
import { mountDemoPanel } from './demo-panel.mjs';
import { mountDisplayPanel } from './display-panel.mjs';
import { mountDungeonPanel } from './dungeon-panel.mjs';
import { mountSkillPanel } from './skill-panel.mjs';
import { mountTravelPanel } from './travel-panel.mjs';
import { mountUi } from './ui.mjs';
import { mountView } from './view.mjs';

// The panel as the page first parsed it, before any control was filled in, so each account the desktop app shows
// starts from it and nothing typed for one account carries over to another.
const template = document.body.cloneNode(true);

// Renders one account's sessions with that account's `api`. Each routine's session keeps going whatever the panel
// shows; the controls render it and pass actions to it. `signal` ends this rendering's listeners outside its page.
function mountPanel({ api, sessions, signal }) {
  const { training: session, dungeon: dungeonSession, skill: skillSession } = sessions;
  mountView({ document, api });
  mountAccessPanel({ document, window, api, signal });
  mountDemoPanel(document, navigator.clipboard);
  // The section heading of another running routine, or null, so a locked section can name it.
  function runningElsewhere(self) {
    const id = [[session, 'training-heading'], [dungeonSession, 'dungeon-heading']]
      .find(([routine]) => routine !== self && routine.busy())?.[1];
    return id ? document.getElementById(id) : null;
  }
  // Training, phó bản, trips, and manual upgrades all control the character, so only one runs at a time.
  let training;
  let dungeon;
  const skill = mountSkillPanel({
    document, session: skillSession,
    trainingBusy: () => session.busy() || dungeonSession.busy(),
    onControlsChanged: () => { training?.sync(); dungeon?.sync(); },
  });
  training = mountCombatPanel({
    document, api, session, clipboard: navigator.clipboard,
    otherBusy: () => skillSession.busy() || dungeonSession.busy(),
    onChange: skill.sync,
    onLootChanged: () => dungeon?.sync(),
  });
  dungeon = mountDungeonPanel({
    document, session: dungeonSession,
    loot: training.loot,
    lootLabel: training.lootLabel,
    otherBusy: () => skillSession.busy() || session.busy(),
    holder: () => runningElsewhere(dungeonSession),
    onChange: skill.sync,
  });
  mountTravelPanel({ document, session, onChange: skill.sync });
  mountDisplayPanel({ document, api });
  mountUi(document);

  const version = api.runtime?.getManifest?.().version;
  const shell = api.host ? 'ứng dụng Auto MCT' : 'tiện ích Chrome';
  document.getElementById('about-version').textContent = version ? `Phiên bản ${version}, ${shell}.` : '';
}

if (chrome.host?.showAccounts) {
  // The desktop app's window has one panel and shows the selected account in it. Its sessions run in the app's
  // session host, so switching accounts only changes what the panel shows: nothing stops or starts. Until the
  // account's own snapshots arrive the panel is blank, so nothing of the account shown before passes for it.
  let rendering = null;
  chrome.host.showAccounts({
    loading() {
      rendering?.abort();
      rendering = null;
      const blank = template.cloneNode(true);
      blank.hidden = true;
      document.body.replaceWith(blank);
    },
    show({ accountId, api, sessions }) {
      rendering = new AbortController();
      mountPanel({ api, sessions, signal: rendering.signal });
      document.body.dataset.account = accountId;
      document.body.hidden = false;
    },
  });
} else {
  // The extension builds its sessions here, and they end with the panel: closing it stops every routine.
  const sessions = createAccountSessions(chrome);
  mountPanel({ api: chrome, sessions });
  window.addEventListener('pagehide', () => {
    sessions.skill.stopAuto();
    void sessions.training.stop();
    sessions.dungeon.stop();
    sessions.training.stopTrip();
  });
}
