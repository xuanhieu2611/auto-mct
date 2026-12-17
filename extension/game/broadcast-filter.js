// Injected in the isolated world of the game document. Hides the game's yellow top announcements; observes DOM only.
(() => {
  if (globalThis.__mctBroadcastFilter) return;
  globalThis.__mctBroadcastFilter = true;
  if (!['/choi', '/choi/'].includes(location.pathname)) return;
  const key = 'hideBroadcasts'; // Shared with side-panel/display-panel.mjs.
  // The yellow center-top feed, seen on live build 0d9fd47ae15f. Both its notice types land here: lines shown
  // for about 4 s and long-lasting ones shown for 8 s. Loudspeaker shouts use a second `.tip-switch.tip-loa`
  // feed and stay visible. The whole feed is hidden, whatever the wording, so new kinds of line can't slip through.
  const feedSelector = ':scope > .tip-switch:not(.tip-loa)';
  // Like the game's own mobile notice switches, a maintenance notice is never hidden.
  const keepPattern = /bảo trì/i;
  const root = document.documentElement;

  // Hidden, not removed: the game still lays out, animates, and removes each line on its own timer.
  const style = document.createElement('style');
  style.textContent = 'html[data-mct-hide-broadcasts] #ui > .tip-switch:not(.tip-loa) > .tip-switch-line:not([data-mct-keep])'
    + ' { visibility: hidden !important; }';
  (document.head ?? root).append(style);

  // The game sets a line's text right after adding it, before this observer runs.
  function tag(line) {
    if (line.nodeType === 1 && keepPattern.test(line.textContent.normalize('NFC'))) line.setAttribute('data-mct-keep', '');
  }
  // Watch only the feed's own children, never the whole page, so the game's other DOM updates cost nothing.
  // `#ui` is in the page HTML; the game adds the feed to it later and could replace it.
  const ui = document.getElementById('ui');
  let feed = null;
  const lines = new MutationObserver(records => {
    for (const { addedNodes } of records) for (const node of addedNodes) tag(node);
  });
  function findFeed() {
    const next = ui.querySelector(feedSelector);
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
