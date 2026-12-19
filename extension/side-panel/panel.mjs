import { createCombatAdapter } from '../game/combat-adapter.mjs';
import { createPageAdapter } from '../game/page-adapter.mjs';
import { teleportPage } from '../game/teleport-page.mjs';
import { travelPage } from '../game/travel-page.mjs';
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
let dungeon;
let skill;
// Tự Đánh and its walk back after a death, which keep going whatever the panel shows.
const session = createTrainingSession({
  combat: createCombatAdapter(chrome),
  walker: createPageAdapter(chrome, travelPage),
  teleport: createPageAdapter(chrome, teleportPage),
  storage: chrome.storage.local,
  otherBusy: () => skill.isBusy() || dungeon.busy(),
});
// The section heading of another running routine, or null, so a locked section can name it.
function runningElsewhere(self) {
  const id = [[session, 'training-heading'], [dungeon, 'dungeon-heading']]
    .find(([routine]) => routine && routine !== self && routine.busy())?.[1];
  return id ? document.getElementById(id) : null;
}
// Training, phó bản, trips, and manual upgrades all control the character, so only one runs at a time.
let training;
skill = mountSkillPanel({
  document, window, api: chrome,
  trainingBusy: () => session.busy() || (dungeon?.busy() ?? false),
  onControlsChanged: () => { training?.sync(); dungeon?.sync(); },
});
training = mountCombatPanel({
  document, window, api: chrome, session, clipboard: navigator.clipboard,
  otherBusy: () => skill.isBusy() || (dungeon?.busy() ?? false),
  onChange: skill.sync,
  onLootChanged: () => dungeon?.sync(),
});
dungeon = mountDungeonPanel({
  document, window, api: chrome,
  loot: training.loot,
  lootLabel: training.lootLabel,
  otherBusy: () => skill.isBusy() || session.busy(),
  holder: () => runningElsewhere(dungeon),
  onChange: skill.sync,
});
mountTravelPanel({ document, window, session, onChange: skill.sync });
mountDisplayPanel({ document, api: chrome });
mountUi(document);

const version = chrome.runtime?.getManifest?.().version;
const shell = chrome.host ? 'ứng dụng Auto MCT' : 'tiện ích Chrome';
document.getElementById('about-version').textContent = version ? `Phiên bản ${version}, ${shell}.` : '';
