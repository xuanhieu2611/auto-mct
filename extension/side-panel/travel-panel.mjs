import { createPageAdapter } from '../game/page-adapter.mjs';
import { teleportPage } from '../game/teleport-page.mjs';
import { travelPage } from '../game/travel-page.mjs';
import { makeSpot, spotLabel, validSpot } from '../routines/travel.mjs';
import { createReturnTrip } from '../runner/return-trip.mjs';
import { showHolder } from './ui.mjs';

export function mountTravelPanel({ document, window, api, otherBusy, holder, onChange }) {
  const byId = id => document.getElementById(id);
  const remember = byId('remember-spot');
  const start = byId('start-travel');
  const stop = byId('stop-travel');
  const spotText = byId('travel-spot');
  const status = byId('travel-status');
  const badge = byId('travel-state');
  const lockNote = byId('travel-lock');
  const quoteBox = byId('travel-quote');
  const approve = byId('approve-travel');
  const cancel = byId('cancel-travel');
  const vnNumber = new Intl.NumberFormat('vi-VN');
  const walker = createPageAdapter(api, travelPage);
  const trip = createReturnTrip({ walker, teleport: createPageAdapter(api, teleportPage), onState: render });
  let spot = null;
  let reading = false;
  const busy = () => reading || trip.getState().phase !== 'off';

  function sync() {
    const locked = busy() || otherBusy();
    remember.disabled = locked;
    start.disabled = locked || !spot;
    showHolder(lockNote, busy() ? null : holder());
  }
  function render({ phase, message, quote }) {
    const focused = document.activeElement;
    badge.textContent = {
      starting: 'Starting', on: 'Walking', reading: 'Reading', approval: 'Approve', entering: 'Teleporting', stopping: 'Stopping', off: 'Off',
    }[phase];
    badge.dataset.mode = phase === 'off' ? 'off' : 'on';
    badge.hidden = phase === 'off';
    if (message !== status.textContent) status.textContent = message;
    quoteBox.hidden = !quote;
    if (quote) {
      byId('travel-quote-name').textContent = quote.name;
      byId('travel-quote-level').textContent = quote.levelMax > 0 ? `Level ${quote.levelMin}–${quote.levelMax}` : `Level ${quote.levelMin}+`;
      byId('travel-quote-cost').textContent = vnNumber.format(quote.cost);
      byId('travel-quote-copper').textContent = vnNumber.format(quote.copper);
      byId('travel-quote-after').textContent = vnNumber.format(quote.copper - quote.cost);
      byId('travel-approve-cost').textContent = vnNumber.format(quote.cost);
    }
    start.hidden = phase !== 'off';
    stop.hidden = phase === 'off' || phase === 'approval';
    stop.disabled = phase === 'stopping' || phase === 'entering';
    sync();
    if (quote && focused !== approve && focused !== cancel) quoteBox.focus();
    else if ((focused === start && start.hidden) || (focused === stop && (stop.hidden || stop.disabled))
      || ((focused === approve || focused === cancel) && quoteBox.hidden)) status.focus();
    onChange();
  }
  function save(next, note) {
    if (!next) return false;
    spot = next;
    spotText.textContent = spotLabel(spot);
    if (note) status.textContent = note;
    sync();
    // Session storage keeps the spot while the panel is closed, until Chrome restarts.
    api.storage.session.set({ spot }).catch(() => {});
    return true;
  }

  remember.addEventListener('click', async () => {
    if (remember.disabled) return;
    reading = true;
    sync();
    onChange();
    try {
      const { target, needsH5Access, message } = await walker.prepare();
      if (!target) status.textContent = needsH5Access ? 'Use Read skills to allow H5 access first.' : message;
      else {
        const result = await walker.command(target, '', 'here');
        const next = makeSpot(target, result.spot);
        if (!save(next, next && `Remembered ${spotLabel(next)}.`)) status.textContent = result.message || 'Could not read your position.';
      }
    } catch {
      status.textContent = 'Could not read your position in this game tab.';
    } finally {
      reading = false;
      sync();
      onChange();
    }
  });
  start.addEventListener('click', event => {
    if (start.disabled || start.hidden || event.detail >= 2 || !spot) return;
    void trip.start(spot);
  });
  approve.addEventListener('click', event => {
    if (event.detail >= 2) return;
    trip.approve();
  });
  cancel.addEventListener('click', () => trip.stop());
  stop.addEventListener('click', () => trip.stop());
  window.addEventListener('pagehide', () => trip.stop());
  api.storage.session.get('spot').then(({ spot: stored }) => {
    if (!spot && validSpot(stored)) save(stored);
  }, () => {});
  sync();
  return {
    busy, sync,
    rememberTrainingSpot: (target, here) => save(makeSpot(target, here)),
    // Tự Đánh's walk back after a death: the same trip as Go back, waiting out a loading map.
    async goBack({ target, spot: here }) {
      const home = makeSpot(target, here);
      if (!home) return { arrived: false, message: 'The training spot could not be read.' };
      if (busy() || otherBusy()) return { arrived: false, message: 'Another routine is running.' };
      save(home);
      return trip.start(home, { patient: true });
    },
  };
}
