import { mountDemoPanel } from './demo-panel.mjs';
import { mountSkillPanel } from './skill-panel.mjs';

mountDemoPanel(document, navigator.clipboard);
mountSkillPanel({ document, window, api: chrome });
