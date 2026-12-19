// Served in place of the extension's empty side-panel/host.mjs. It runs before panel.mjs and gives the shared panel
// code `chrome.host.showAccounts`, through which the window's one panel shows the selected account: that account's
// Chrome stand-in, for its storage and version, and its sessions from the session host. Both reach main only through
// the preload's mctBridge.
import { createChromeApi } from '/app-host/chrome-api.mjs';
import { connectPanel } from '/app-host/session-proxy.mjs';

const bridge = globalThis.mctBridge;

function accountApi(accountId) {
  return createChromeApi({
    version: bridge.version,
    storageGet: (area, keys) => bridge.storageGet(accountId, area, keys),
    storageSet: (area, items) => bridge.storageSet(accountId, area, items),
  });
}

globalThis.chrome = {
  runtime: { lastError: undefined, getManifest: () => ({ version: bridge.version }) },
  host: {
    hiddenPagesRunFullSpeed: true,
    showAccounts: ({ loading, show }) => connectPanel(bridge, {
      loading,
      show: ({ accountId, sessions }) => show({ accountId, sessions, api: accountApi(accountId) }),
    }),
  },
};
