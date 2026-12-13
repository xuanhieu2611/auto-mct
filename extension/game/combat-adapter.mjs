import { COMBAT_LEASE_MS, combatPage } from './combat-page.mjs';
import { createPageAdapter } from './page-adapter.mjs';

export const createCombatAdapter = api => createPageAdapter(api, combatPage, { leaseMs: COMBAT_LEASE_MS });
