// Relays chrome.runtime ports between an account's panel and its game page. Pure: no electron import, so tests load it directly.
// The panel opens a port with tabs.connect, the game page's injected scripts take it with runtime.onConnect,
// and each side's messages and disconnect reach the other. A new or crashed page or panel ends every port, as in Chrome.
// - documents: the account's document IDs, so a port aimed at an old page is refused.
// - toPanel(channel, ...args) and toGame(channel, ...args): send to that view.
export const NO_RECEIVER = 'Could not establish connection. Receiving end does not exist.';

export function createPortRelay({ documents, toPanel, toGame }) {
  const open = new Set();
  const end = (portId, error) => {
    open.delete(portId);
    toPanel('port:disconnect', portId, error);
  };

  return {
    connect({ portId, documentId, name }) {
      if (!Number.isSafeInteger(portId) || portId <= 0 || open.has(portId)) return;
      try {
        documents.claim(documentId);
      } catch {
        toPanel('port:disconnect', portId, NO_RECEIVER);
        return;
      }
      open.add(portId);
      toGame('port:connect', { portId, name: String(name ?? '') });
    },
    panelMessage(portId, message) {
      if (open.has(portId)) toGame('port:message', portId, message);
    },
    panelDisconnect(portId) {
      if (open.delete(portId)) toGame('port:disconnect', portId);
    },
    gameMessage(portId, message) {
      if (open.has(portId)) toPanel('port:message', portId, message);
    },
    gameDisconnect(portId) {
      if (open.has(portId)) end(portId);
    },
    // The page had no runtime.onConnect listener.
    gameRefused(portId) {
      if (open.has(portId)) end(portId, NO_RECEIVER);
    },
    // The page is gone, so only the panel hears of it.
    pageGone() {
      for (const portId of [...open]) end(portId);
    },
    // The panel reloaded or crashed, so only the page hears of it.
    panelGone() {
      for (const portId of [...open]) {
        open.delete(portId);
        toGame('port:disconnect', portId);
      }
    },
  };
}
