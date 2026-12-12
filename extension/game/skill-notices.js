// Injected in the isolated world of the opted-in game document. Observes DOM only.
(() => {
  if (globalThis.__mctSkillNoticeObserver) return;
  globalThis.__mctSkillNoticeObserver = true;
  const selector = '.tip-right-line.tip-tu-co';
  const noticePattern = /^Độ luyện\s+(.+?)\s+đã đạt tối đa, hãy thăng cấp!$/i;
  let watching = false;

  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== 'mct-skill-notices') return;
    if (watching || document.visibilityState !== 'visible') {
      port.postMessage({ type: 'stopped', reason: watching ? 'Another panel is already watching this game tab.' : 'The game tab is not visible.' });
      return;
    }
    watching = true;
    let stopped = false;
    const priorText = new WeakMap();
    const recentlySeen = new Map();

    function check(element, emit) {
      if (!element.isConnected) return;
      const text = element.textContent.trim().normalize('NFC');
      const name = text.length <= 160 ? text.match(noticePattern)?.[1]?.trim() : null;
      if (!name || name.length > 100) { priorText.delete(element); return; }
      if (priorText.get(element) === text) return;
      if (!element.getClientRects().length) return;
      priorText.set(element, text);
      const now = Date.now();
      for (const [oldName, seen] of recentlySeen) if (now - seen >= 10000) recentlySeen.delete(oldName);
      const duplicate = recentlySeen.has(name);
      recentlySeen.set(name, now);
      if (emit && !duplicate) port.postMessage({ type: 'notice', name });
    }

    const observer = new MutationObserver(records => {
      const candidates = new Set();
      for (const { target, addedNodes } of records) {
        const current = target.nodeType === 1 ? target : target.parentElement;
        const parent = current?.closest(selector);
        if (parent) candidates.add(parent);
        for (const node of addedNodes) {
          if (node.nodeType !== 1 || !node.isConnected) continue;
          if (node.matches(selector)) candidates.add(node);
          for (const found of node.querySelectorAll(selector)) candidates.add(found);
        }
      }
      for (const candidate of candidates) check(candidate, true);
    });

    function cleanup() {
      if (stopped) return;
      stopped = true;
      observer.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onLeave);
      watching = false;
    }
    function onLeave() {
      cleanup();
      try { port.postMessage({ type: 'stopped', reason: 'The game tab was hidden or navigated away.' }); } catch { /* panel already closed */ }
    }
    function onVisibility() {
      if (document.visibilityState !== 'visible') onLeave();
    }

    // Do not emit notifications that predate Start.
    for (const existing of document.querySelectorAll(selector)) check(existing, false);
    port.onDisconnect.addListener(cleanup);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onLeave);
    observer.observe(document.documentElement, { subtree: true, childList: true, characterData: true });
    port.postMessage({ type: 'ready' });
  });
})();
