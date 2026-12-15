// Injected in the isolated world of the game document. Restyles the game's own broadcast lines; observes DOM only.
(() => {
  if (globalThis.__mctBroadcastFilter) return;
  globalThis.__mctBroadcastFilter = true;
  if (!['/choi', '/choi/'].includes(location.pathname)) return;
  const key = 'hideBroadcasts'; // Shared with side-panel/display-panel.mjs.
  const selector = '.tip-switch-line';
  // Server-wide achievement and PK-streak broadcasts about any player, seen on live build 0d9fd47ae15f.
  // Only these are tagged, so anything else the game shows in the same feed stays visible.
  const broadcastPattern = /^(?:Chúc mừng\s*'[^']+'\s*đạt\s*\[|\[\d+\]\S.*\shạ gục liên tiếp \d+ người chơi)/;
  const root = document.documentElement;

  // Hidden, not removed: the game still lays out, animates, and removes each line on its own timer.
  const style = document.createElement('style');
  style.textContent = `html[data-mct-hide-broadcasts] ${selector}[data-mct-broadcast] { visibility: hidden !important; }`;
  (document.head ?? root).append(style);

  function tag(line) {
    if (line.nodeType === 1 && line.matches(selector) && broadcastPattern.test(line.textContent.trim().normalize('NFC'))) {
      line.setAttribute('data-mct-broadcast', '');
    }
  }
  // Watch only the feed's own children, never the whole page, so the game's other DOM updates cost nothing.
  // `#ui` is in the page HTML; the game adds the feed to it later and could replace it.
  const ui = document.getElementById('ui');
  let feed = null;
  const lines = new MutationObserver(records => {
    for (const { addedNodes } of records) for (const node of addedNodes) tag(node);
  });
  function findFeed() {
    const next = ui.querySelector(':scope > .tip-switch');
    if (!next || next === feed) return;
    feed = next;
    lines.disconnect();
    for (const line of feed.children) tag(line);
    lines.observe(feed, { childList: true });
  }
  if (ui) {
    findFeed();
    new MutationObserver(findFeed).observe(ui, { childList: true });
  }

  const apply = value => root.toggleAttribute('data-mct-hide-broadcasts', value !== false);
  apply(true);
  chrome.storage.local.get(key).then(saved => apply(saved[key]), () => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && key in changes) apply(changes[key].newValue);
  });
})();
