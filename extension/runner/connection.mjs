import { connectionPage } from '../game/connection-page.mjs';
import { isGameUrl } from '../game/inspect.mjs';

// Reads the game's connection in the account's own page, whatever document it shows now: connection-page.mjs's facts with
// that document's ID and origin. A page that is loading or shows something else reads as `login`. The extension only
// sees the active tab, so another one there reads as `away`; the app's account always has its game view.
export function createConnection(api) {
  const inApp = Boolean(api.host);
  return {
    async read() {
      const none = { state: 'login', documentId: null, origin: null, characterId: null, droppedMs: null };
      try {
        const [tab] = await api.tabs.query({ active: true, currentWindow: true });
        if (tab?.id == null || !isGameUrl(tab.url)) return { ...none, state: inApp ? 'login' : 'away' };
        const { origin } = new URL(tab.url);
        const [reply] = await api.scripting.executeScript({
          target: { tabId: tab.id }, world: 'MAIN', func: connectionPage, args: ['read', origin],
        });
        return { ...none, ...reply?.result, documentId: reply?.documentId ?? null, origin };
      } catch {
        return none;
      }
    },
  };
}
