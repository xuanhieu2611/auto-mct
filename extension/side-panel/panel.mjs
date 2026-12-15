import { mountCombatPanel } from './combat-panel.mjs';
import { mountDemoPanel } from './demo-panel.mjs';
import { mountDisplayPanel } from './display-panel.mjs';
import { mountDungeonPanel } from './dungeon-panel.mjs';
import { mountSkillPanel } from './skill-panel.mjs';
import { mountTravelPanel } from './travel-panel.mjs';
import { mountUi } from './ui.mjs';

mountDemoPanel(document, navigator.clipboard);
let training;
let dungeon;
let travel;
// Training, phó bản, trips, and manual upgrades all control the character, so only one runs at a time.
const skill = mountSkillPanel({
  document, window, api: chrome,
  trainingBusy: () => (training?.busy() ?? false) || (dungeon?.busy() ?? false) || (travel?.busy() ?? false),
  onControlsChanged: () => { training?.sync(); dungeon?.sync(); travel?.sync(); },
});
training = mountCombatPanel({
  document, window, api: chrome,
  otherBusy: () => skill.isBusy() || (dungeon?.busy() ?? false) || (travel?.busy() ?? false),
  onTrainingSpot: (target, spot) => travel?.rememberTrainingSpot(target, spot),
  onChange: skill.sync,
});
dungeon = mountDungeonPanel({
  document, window, api: chrome,
  loot: training.loot,
  otherBusy: () => skill.isBusy() || training.busy() || (travel?.busy() ?? false),
  onChange: skill.sync,
});
travel = mountTravelPanel({
  document, window, api: chrome,
  otherBusy: () => skill.isBusy() || training.busy() || dungeon.busy(),
  onChange: skill.sync,
});
mountDisplayPanel({ document, api: chrome });
mountUi(document);
