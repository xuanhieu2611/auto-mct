// Relays chrome.runtime ports between an account's sessions in the session host and its game page.
// Pure: no electron import, so tests load it directly.
// A session opens a port with tabs.connect, the game page's injected scripts take it with runtime.onConnect,
// and each side's messages and disconnect reach the other. A new or crashed page, or a stopped host, ends every
// port, as in Chrome. Each account has its own relay, so port IDs only need to be unique within an account.
// - documents: the account's document IDs, so a port aimed at an old page is refused.
// - toHost(channel, ...args) and toGame(channel, ...args): send to that side.
export const NO_RECEIVER = 'Could not establish connection. Receiving end does not exist.';

export function createPortRelay({ documents, toHost, toGame }) {
  const open = new Set();
  const end = (portId, error) => {
    open.delete(portId);
    toHost('port:disconnect', portId, error);
  };

  return {
    connect({ portId, documentId, name }) {
      if (!Number.isSafeInteger(portId) || portId <= 0 || open.has(portId)) return;
      try {
        documents.claim(documentId);
      } catch {
        toHost('port:disconnect', portId, NO_RECEIVER);
        return;
      }
      open.add(portId);
      toGame('port:connect', { portId, name: String(name ?? '') });
    },
    hostMessage(portId, message) {
      if (open.has(portId)) toGame('port:message', portId, message);
    },
    hostDisconnect(portId) {
      if (open.delete(portId)) toGame('port:disconnect', portId);
    },
    gameMessage(portId, message) {
      if (open.has(portId)) toHost('port:message', portId, message);
    },
    gameDisconnect(portId) {
      if (open.has(portId)) end(portId);
    },
    // The page had no runtime.onConnect listener.
    gameRefused(portId) {
      if (open.has(portId)) end(portId, NO_RECEIVER);
    },
    // The page is gone, so only the host hears of it.
    pageGone() {
      for (const portId of [...open]) end(portId);
    },
    // The session host stopped, so only the page hears of it.
    hostGone() {
      for (const portId of [...open]) {
        open.delete(portId);
        toGame('port:disconnect', portId);
      }
    },
  };
}
