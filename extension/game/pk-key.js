// Injected in the isolated world of the game page while Bật tắt bằng phím Tab is on. Reports each press of Tab, and
// shows a short line over the game when Tự PK can't start. H5 has no use for Tab.
(() => {
  if (globalThis.__mctPkKey) return;
  globalThis.__mctPkKey = true;
  const typing = element => !!element?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable=false])');
  let watching = false;

  chrome.runtime.onConnect.addListener(port => {
    if (port.name !== 'mct-pk-key') return;
    if (watching) {
      port.postMessage({ type: 'stopped', reason: 'Một bảng khác đang theo dõi tab game này.' });
      return;
    }
    watching = true;
    let line = null;
    let hiding;

    function onKey(event) {
      if (!event.isTrusted || event.code !== 'Tab' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
        || typing(event.target) || typing(document.activeElement)) return;
      // Tab would also move the focus off the game.
      event.preventDefault();
      if (!event.repeat) port.postMessage({ type: 'press' });
    }
    function hide() {
      clearTimeout(hiding);
      line?.remove();
      line = null;
    }
    function say(text) {
      hide();
      line = document.createElement('div');
      line.textContent = text;
      line.style.cssText = 'position:fixed;left:50%;bottom:140px;transform:translateX(-50%);z-index:60;pointer-events:none;'
        + 'max-width:80%;padding:4px 12px;border-radius:4px;background:#000000a6;color:#ff9d7a;font:13px/1.4 sans-serif;text-align:center';
      document.body.append(line);
      hiding = setTimeout(hide, 4000);
    }

    port.onMessage.addListener(message => {
      if (message.type === 'say') say(String(message.text));
      else if (message.type === 'hush') hide();
    });
    port.onDisconnect.addListener(() => {
      window.removeEventListener('keydown', onKey, true);
      hide();
      watching = false;
    });
    window.addEventListener('keydown', onKey, true);
    port.postMessage({ type: 'ready' });
  });
})();
