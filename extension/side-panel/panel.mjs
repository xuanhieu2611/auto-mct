import { mountCombatPanel } from './combat-panel.mjs';
import { mountDemoPanel } from './demo-panel.mjs';
import { mountSkillPanel } from './skill-panel.mjs';

mountDemoPanel(document, navigator.clipboard);
let training;
const skill = mountSkillPanel({
  document, window, api: chrome,
  trainingBusy: () => training?.busy() ?? false,
  onControlsChanged: () => training?.sync(),
});
training = mountCombatPanel({ document, window, api: chrome, skillBusy: skill.isBusy, onChange: skill.sync });
