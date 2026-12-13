import { inspectActiveTab, isGameUrl } from './inspect.mjs';

// Runs a self-contained main-world routine in the game document that `prepare` found.
export function createPageAdapter(api, func, fixedSettings = {}) {
  async function active(target) {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    return tab?.id === target.tabId && isGameUrl(tab.url) && new URL(tab.url).origin === target.origin;
  }

  return {
    prepare: () => inspectActiveTab(api, true),
    async command(target, runId, name, settings = {}) {
      if (name === 'start' && !(await active(target))) throw new Error('Game tab is no longer active');
      const [reply] = await api.scripting.executeScript({
        target: { tabId: target.tabId, documentIds: [target.documentId] },
        world: 'MAIN', func,
        args: [name, target.origin, target.characterId, runId, { ...settings, ...fixedSettings }],
      });
      if (reply?.documentId !== target.documentId || !reply.result) throw new Error('The game document changed');
      return reply.result;
    },
  };
}
