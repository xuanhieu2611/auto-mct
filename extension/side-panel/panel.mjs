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
let training;
let dungeon;
let travel;
// The section heading of another running routine, or null, so a locked section can name it.
function runningElsewhere(self) {
  const id = [[training, 'training-heading'], [dungeon, 'dungeon-heading'], [travel, 'travel-heading']]
    .find(([routine]) => routine && routine !== self && routine.busy())?.[1];
  return id ? document.getElementById(id) : null;
}
// Training, phó bản, trips, and manual upgrades all control the character, so only one runs at a time.
const skill = mountSkillPanel({
  document, window, api: chrome,
  trainingBusy: () => (training?.busy() ?? false) || (dungeon?.busy() ?? false) || (travel?.busy() ?? false),
  onControlsChanged: () => { training?.sync(); dungeon?.sync(); travel?.sync(); },
});
training = mountCombatPanel({
  document, window, api: chrome, clipboard: navigator.clipboard,
  otherBusy: () => skill.isBusy() || (dungeon?.busy() ?? false) || (travel?.busy() ?? false),
  onTrainingSpot: (target, spot) => travel?.rememberTrainingSpot(target, spot),
  goBack: home => travel.goBack(home),
  onChange: skill.sync,
  onLootChanged: () => dungeon?.sync(),
});
dungeon = mountDungeonPanel({
  document, window, api: chrome,
  loot: training.loot,
  lootLabel: training.lootLabel,
  otherBusy: () => skill.isBusy() || training.busy() || (travel?.busy() ?? false),
  holder: () => runningElsewhere(dungeon),
  onChange: skill.sync,
});
travel = mountTravelPanel({
  document, window, api: chrome,
  otherBusy: () => skill.isBusy() || training.busy() || dungeon.busy(),
  holder: () => runningElsewhere(travel),
  onChange: skill.sync,
});
mountDisplayPanel({ document, api: chrome });
mountUi(document);

const version = chrome.runtime?.getManifest?.().version;
const shell = chrome.host ? 'ứng dụng Auto MCT' : 'tiện ích Chrome';
document.getElementById('about-version').textContent = version ? `Phiên bản ${version}, ${shell}.` : '';
