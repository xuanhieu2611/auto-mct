import { isGameUrl } from './inspect.mjs';

export const BROADCAST_FILTER = Object.freeze({
  id: 'broadcast-filter',
  matches: ['https://h5.mongchiton.vn/choi*'],
  js: ['game/broadcast-filter.js'],
  runAt: 'document_idle',
});

// Covers the tab that is open now, including a localhost instance or a page loaded before H5 access was granted.
// The script guards against a second copy, so this is safe next to the registered one.
export async function attachBroadcastFilter(api) {
  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  if (tab?.id == null || !isGameUrl(tab.url)) return false;
  try {
    await api.scripting.executeScript({ target: { tabId: tab.id }, files: BROADCAST_FILTER.js });
    return true;
  } catch {
    return false;
  }
}
