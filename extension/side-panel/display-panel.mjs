import { attachBroadcastFilter } from '../game/broadcast-filter.mjs';

const KEY = 'hideBroadcasts'; // Shared with game/broadcast-filter.js.

// Presentation only. The broadcast switch is saved in this Chrome profile, and the injected filter follows it live.
// The Đồ họa nhẹ switch belongs to the account's graphics session (runner/graphics-session.mjs), which saves it and
// keeps it applied. Returns `show(api, graphics)`, which shows another account's switches; an account's broadcast
// switch is remembered once read. `onChange` hears when either switch shows a new state.
export function mountDisplayPanel({ document, api, graphics, onChange = () => {} }) {
  const toggle = document.getElementById('hide-broadcasts');
  const low = document.getElementById('low-graphics');
  const lowStatus = document.getElementById('low-graphics-status');
  const known = new WeakMap();
  let current;
  let detach = () => {};

  function render({ on, message }) {
    low.checked = on;
    if (message !== lowStatus.textContent) lowStatus.textContent = message;
    onChange();
  }

  function show(next, nextGraphics) {
    const shown = current = next;
    const storage = shown.storage.local;
    toggle.checked = known.get(storage) ?? true;
    storage.get(KEY).then((saved) => {
      known.set(storage, saved[KEY] !== false);
      if (current !== shown) return;
      toggle.checked = known.get(storage);
      onChange();
    }, () => {});
    attachBroadcastFilter(shown);
    detach();
    graphics = nextGraphics;
    detach = graphics.subscribe(render);
    render(graphics.snapshot());
  }
  toggle.addEventListener('change', () => {
    known.set(current.storage.local, toggle.checked);
    current.storage.local.set({ [KEY]: toggle.checked }).catch(() => {});
    if (toggle.checked) attachBroadcastFilter(current);
  });
  low.addEventListener('change', () => {
    void graphics.setOn(low.checked);
  });
  show(api, graphics);
  return show;
}
