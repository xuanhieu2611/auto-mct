// Runs `file` in a game page's isolated world and opens a port named `name` to it. Resolves { close, send } once the
// script says it is ready, and rejects if it can't watch there. After that `onMessage` gets each of its messages, and
// `onStop(reason)` its end, unless `close` or `signal` ended it. Without a documentId, it takes the page the tab shows now.
export async function watchPage(api, { tabId, documentId: expected }, { file, name, failed, onMessage, onStop, signal }) {
  const [{ documentId } = {}] = await api.scripting.executeScript({
    target: { tabId, ...(expected && { documentIds: [expected] }) },
    files: [file],
  });
  if (!documentId || (expected && documentId !== expected)) throw new Error('Trang game đã thay đổi.');
  signal?.throwIfAborted();
  const port = api.tabs.connect(tabId, { documentId, name });
  return new Promise((resolve, reject) => {
    let closed = false;
    let ready = false;
    const connecting = setTimeout(() => stopped(failed), 3000);
    function close() {
      if (closed) return;
      closed = true;
      clearTimeout(connecting);
      signal?.removeEventListener('abort', abort);
      try { port.disconnect(); } catch { /* listener already disconnected */ }
    }
    function abort() {
      close();
      if (!ready) reject(signal.reason);
    }
    function stopped(reason) {
      if (closed) return;
      close();
      if (ready) onStop(reason);
      else reject(new Error(reason));
    }
    function send(message) {
      if (closed) return;
      try { port.postMessage(message); } catch { /* the page is going; onDisconnect follows */ }
    }
    signal?.addEventListener('abort', abort, { once: true });
    port.onMessage.addListener(message => {
      if (closed) return;
      if (message.type === 'ready' && !ready) {
        ready = true;
        clearTimeout(connecting);
        resolve({ close, send });
      } else if (message.type === 'stopped') {
        stopped(message.reason);
      } else if (ready) {
        onMessage(message);
      }
    });
    port.onDisconnect.addListener(() => {
      // Read lastError in the callback so Chrome doesn't report an unchecked error.
      void api.runtime.lastError;
      stopped('Tab game đã ngắt kết nối.');
    });
  });
}
