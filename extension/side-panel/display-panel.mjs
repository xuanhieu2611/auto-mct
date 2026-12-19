import { attachBroadcastFilter } from '../game/broadcast-filter.mjs';

const KEY = 'hideBroadcasts'; // Shared with game/broadcast-filter.js.

// Presentation only: the switch is saved in this Chrome profile, and the injected filter follows it live.
// Returns `show(api)`, which shows another account's switch; an account's switch is remembered once read.
export function mountDisplayPanel({ document, api }) {
  const toggle = document.getElementById('hide-broadcasts');
  const known = new WeakMap();
  let current;
  function show(next) {
    const shown = current = next;
    const storage = shown.storage.local;
    toggle.checked = known.get(storage) ?? true;
    storage.get(KEY).then((saved) => {
      known.set(storage, saved[KEY] !== false);
      if (current === shown) toggle.checked = known.get(storage);
    }, () => {});
    attachBroadcastFilter(shown);
  }
  toggle.addEventListener('change', () => {
    known.set(current.storage.local, toggle.checked);
    current.storage.local.set({ [KEY]: toggle.checked }).catch(() => {});
    if (toggle.checked) attachBroadcastFilter(current);
  });
  show(api);
  return show;
}
