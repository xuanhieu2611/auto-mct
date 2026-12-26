import { isGameUrl } from './inspect.mjs';
import { watchPage } from './watch-page.mjs';

// Watches for Tab in the active game tab. Resolves null when the active tab isn't the game, else { close, say, hush, current }:
// `say(text)` shows a line over the game and `hush()` clears it, and `current()` says whether this is still the game tab to
// watch. The extension's player can move to another game tab; in the app an account's game page is always its own.
export async function watchPkKey(api, { onPress, onStop, signal }) {
  const active = async () => {
    const [tab] = await api.tabs.query({ active: true, currentWindow: true });
    return tab?.id != null && isGameUrl(tab.url) ? tab.id : null;
  };
  const tabId = await active();
  if (tabId === null) return null;
  const { close, send } = await watchPage(api, { tabId }, {
    file: 'game/pk-key.js', name: 'mct-pk-key', failed: 'Không gắn được phím Tab.',
    onMessage: message => { if (message.type === 'press') onPress(); },
    onStop, signal,
  });
  return {
    close,
    say: text => send({ type: 'say', text }),
    hush: () => send({ type: 'hush' }),
    current: async () => {
      if (api.host) return true;
      const now = await active();
      return now === null || now === tabId;
    },
  };
}
