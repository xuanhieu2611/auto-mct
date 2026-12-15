import { attachBroadcastFilter } from '../game/broadcast-filter.mjs';

const KEY = 'hideBroadcasts'; // Shared with game/broadcast-filter.js.

// Presentation only: the switch is saved in this Chrome profile, and the injected filter follows it live.
export function mountDisplayPanel({ document, api }) {
  const toggle = document.getElementById('hide-broadcasts');
  const storage = api.storage.local;
  storage.get(KEY).then(saved => { toggle.checked = saved[KEY] !== false; }, () => {});
  toggle.addEventListener('change', () => {
    storage.set({ [KEY]: toggle.checked }).catch(() => {});
    if (toggle.checked) attachBroadcastFilter(api);
  });
  attachBroadcastFilter(api);
}
