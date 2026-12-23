// Served in place of the extension's empty side-panel/host.mjs. It runs before panel.mjs and gives the shared panel
// code `chrome.host.showAccounts`, through which the window's one panel shows the selected account: that account's
// Chrome stand-in, for its storage and version, and its sessions from the session host. Both reach main only through
// the preload's mctBridge.
import { createChromeApi } from '/app-host/chrome-api.mjs';
import { connectPanel } from '/app-host/session-proxy.mjs';

const bridge = globalThis.mctBridge;
// One stand-in per account, kept across showings, so the panel can remember what it read for each.
const apis = new Map();

function accountApi(accountId) {
  if (!apis.has(accountId)) {
    apis.set(accountId, createChromeApi({
      version: bridge.version,
      storageGet: (area, keys) => bridge.storageGet(accountId, area, keys),
      storageSet: (area, items) => bridge.storageSet(accountId, area, items),
    }));
  }
  return apis.get(accountId);
}

globalThis.chrome = {
  runtime: { lastError: undefined, getManifest: () => ({ version: bridge.version }) },
  host: {
    hiddenPagesRunFullSpeed: true,
    showAccounts: ({ loading, show, shortcut }) => connectPanel(bridge, {
      loading,
      shortcut,
      show: ({ accountId, sessions }) => show({ accountId, sessions, api: accountApi(accountId) }),
    }),
  },
};
