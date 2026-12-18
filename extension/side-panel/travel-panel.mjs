import { createPageAdapter } from '../game/page-adapter.mjs';
import { teleportPage } from '../game/teleport-page.mjs';
import { travelPage } from '../game/travel-page.mjs';
import { makeSpot } from '../routines/travel.mjs';
import { createReturnTrip } from '../runner/return-trip.mjs';

// The return controls are part of Tự Đánh and only appear during a walk-back.
export function mountTravelPanel({ document, window, api, otherBusy, onChange }) {
  const byId = id => document.getElementById(id);
  const panel = byId('training-return');
  const stop = byId('stop-travel');
  const status = byId('travel-status');
  const quoteBox = byId('travel-quote');
  const approve = byId('approve-travel');
  const cancel = byId('cancel-travel');
  const vnNumber = new Intl.NumberFormat('vi-VN');
  const walker = createPageAdapter(api, travelPage);
  const trip = createReturnTrip({ walker, teleport: createPageAdapter(api, teleportPage), onState: render });
  const busy = () => trip.getState().phase !== 'off';

  function render({ phase, message, quote }) {
    const focused = document.activeElement;
    panel.hidden = phase === 'off';
    if (message !== status.textContent) status.textContent = message;
    quoteBox.hidden = !quote;
    if (quote) {
      byId('travel-quote-name').textContent = quote.name;
      byId('travel-quote-level').textContent = quote.levelMax > 0 ? `Cấp ${quote.levelMin}–${quote.levelMax}` : `Cấp ${quote.levelMin}+`;
      byId('travel-quote-cost').textContent = vnNumber.format(quote.cost);
      byId('travel-quote-copper').textContent = vnNumber.format(quote.copper);
      byId('travel-quote-after').textContent = vnNumber.format(quote.copper - quote.cost);
      byId('travel-approve-cost').textContent = vnNumber.format(quote.cost);
    }
    stop.hidden = phase === 'off' || phase === 'approval';
    stop.disabled = phase === 'stopping' || phase === 'entering';
    if (panel.hidden && panel.contains(focused)) byId('training-status').focus();
    else if ((focused === stop && (stop.hidden || stop.disabled)) || (quoteBox.contains(focused) && quoteBox.hidden)) status.focus();
    onChange();
  }

  approve.addEventListener('click', event => {
    if (event.detail >= 2) return;
    trip.approve();
  });
  cancel.addEventListener('click', () => trip.stop());
  stop.addEventListener('click', () => trip.stop());
  window.addEventListener('pagehide', () => trip.stop());
  return {
    busy,
    async goBack({ target, spot: here }) {
      const home = makeSpot(target, here);
      if (!home) return { arrived: false, message: 'Không đọc được chỗ luyện.' };
      if (busy() || otherBusy()) return { arrived: false, message: 'Một chức năng khác đang chạy.' };
      return trip.start(home, { patient: true });
    },
  };
}
