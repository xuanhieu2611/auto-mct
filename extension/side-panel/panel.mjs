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

mountView({ document, api: chrome });
mountAccessPanel({ document, window, api: chrome });
mountDemoPanel(document, navigator.clipboard);
// Each routine's session keeps going whatever the panel shows. The panels render them. The desktop app runs
// them in its session host and hands the panel stand-ins for this account's sessions; the extension builds its own.
const { training: session, dungeon: dungeonSession, skill: skillSession } = chrome.host?.sessions
  ? await chrome.host.sessions()
  : createAccountSessions(chrome);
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
  document, window, session: skillSession,
  trainingBusy: () => session.busy() || dungeonSession.busy(),
  onControlsChanged: () => { training?.sync(); dungeon?.sync(); },
});
training = mountCombatPanel({
  document, window, api: chrome, session, clipboard: navigator.clipboard,
  otherBusy: () => skillSession.busy() || dungeonSession.busy(),
  onChange: skill.sync,
  onLootChanged: () => dungeon?.sync(),
});
dungeon = mountDungeonPanel({
  document, window, session: dungeonSession,
  loot: training.loot,
  lootLabel: training.lootLabel,
  otherBusy: () => skillSession.busy() || session.busy(),
  holder: () => runningElsewhere(dungeonSession),
  onChange: skill.sync,
});
mountTravelPanel({ document, window, session, onChange: skill.sync });
mountDisplayPanel({ document, api: chrome });
mountUi(document);

const version = chrome.runtime?.getManifest?.().version;
const shell = chrome.host ? 'ứng dụng Auto MCT' : 'tiện ích Chrome';
document.getElementById('about-version').textContent = version ? `Phiên bản ${version}, ${shell}.` : '';
