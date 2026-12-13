import { combatPage } from './combat-page.mjs';
import { createPageAdapter } from './page-adapter.mjs';

export const createCombatAdapter = api => createPageAdapter(api, combatPage);
