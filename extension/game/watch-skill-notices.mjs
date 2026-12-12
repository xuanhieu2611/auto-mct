export async function watchSkillNotices(api, target, { onNotice, onStop, signal }) {
  const [{ documentId } = {}] = await api.scripting.executeScript({
    target: { tabId: target.tabId, documentIds: [target.documentId] },
    files: ['game/skill-notices.js'],
  });
  if (documentId !== target.documentId) throw new Error('The game document changed.');
  signal?.throwIfAborted();
  const port = api.tabs.connect(target.tabId, { documentId, name: 'mct-skill-notices' });
  return new Promise((resolve, reject) => {
    let closed = false;
    let ready = false;
    const connecting = setTimeout(() => stopped('Could not attach the notification watcher.'), 3000);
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
    signal?.addEventListener('abort', abort, { once: true });
    port.onMessage.addListener(message => {
      if (closed) return;
      if (message.type === 'ready' && !ready) {
        ready = true;
        clearTimeout(connecting);
        resolve(close);
      } else if (message.type === 'notice' && ready) {
        onNotice(message.name);
      } else if (message.type === 'stopped') {
        stopped(message.reason);
      }
    });
    port.onDisconnect.addListener(() => {
      // Read lastError in the callback so Chrome doesn't report an unchecked error.
      void api.runtime.lastError;
      stopped('The game tab disconnected.');
    });
  });
}
