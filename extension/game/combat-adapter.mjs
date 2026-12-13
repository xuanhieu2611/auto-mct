import { combatPage } from './combat-page.mjs';
import { inspectActiveTab, isGameUrl } from './inspect.mjs';

export function createCombatAdapter(api) {
  async function active(target) {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    return tab?.id === target.tabId && isGameUrl(tab.url) && new URL(tab.url).origin === target.origin;
  }

  return {
    prepare: () => inspectActiveTab(api, true),
    async command(target, runId, name, targetMode = 'monsters', loot = null) {
      if (name !== 'stop' && !(await active(target))) throw new Error('Game tab is no longer active');
      const [reply] = await api.scripting.executeScript({
        target: { tabId: target.tabId, documentIds: [target.documentId] },
        world: 'MAIN', func: combatPage,
        args: [name, target.origin, target.characterId, runId, targetMode, loot],
      });
      if (reply?.documentId !== target.documentId || !reply.result) throw new Error('The game document changed');
      return reply.result;
    },
  };
}
