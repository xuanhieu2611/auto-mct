import { createCombatAdapter } from '../game/combat-adapter.mjs';
import { crossPage } from '../game/cross-page.mjs';
import { dungeonEntryPage } from '../game/dungeon-entry-page.mjs';
import { dungeonProbe } from '../game/dungeon-probe.mjs';
import { inspectActiveTab, inspectPinnedSkills } from '../game/inspect.mjs';
import { leavePage } from '../game/leave-page.mjs';
import { createNativeUpgrade } from '../game/native-upgrade.mjs';
import { createPageAdapter } from '../game/page-adapter.mjs';
import { teleportPage } from '../game/teleport-page.mjs';
import { travelPage } from '../game/travel-page.mjs';
import { watchSkillNotices } from '../game/watch-skill-notices.mjs';
import { createDungeonSession } from '../runner/dungeon-session.mjs';
import { createSkillSession } from '../runner/skill-session.mjs';
import { createTrainingSession } from '../runner/training-session.mjs';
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
// Each routine's session keeps going whatever the panel shows. The panels render them.
const skillSession = createSkillSession({
  inspect: includeSkills => inspectActiveTab(chrome, includeSkills),
  readPinned: target => inspectPinnedSkills(chrome, target),
  watch: (target, handlers) => watchSkillNotices(chrome, target, handlers),
  upgrades: createNativeUpgrade(chrome),
});
const dungeonSession = createDungeonSession({
  fighter: createCombatAdapter(chrome), walker: createPageAdapter(chrome, travelPage), leaver: createPageAdapter(chrome, leavePage),
  prober: createPageAdapter(chrome, dungeonProbe), crosser: createPageAdapter(chrome, crossPage),
  entrant: createPageAdapter(chrome, dungeonEntryPage),
});
// Tự Đánh and its walk back after a death.
const session = createTrainingSession({
  combat: createCombatAdapter(chrome),
  walker: createPageAdapter(chrome, travelPage),
  teleport: createPageAdapter(chrome, teleportPage),
  storage: chrome.storage.local,
  otherBusy: () => skillSession.busy() || dungeonSession.busy(),
});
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
