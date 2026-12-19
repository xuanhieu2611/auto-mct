// The return controls are part of Tự Đánh and only appear during a walk-back. They show the training
// session's return trip and pass Stop and approval to it. `show(session)` shows another account's session.
export function mountTravelPanel({ document, session, onChange }) {
  const byId = id => document.getElementById(id);
  const panel = byId('training-return');
  const stop = byId('stop-travel');
  const status = byId('travel-status');
  const quoteBox = byId('travel-quote');
  const approve = byId('approve-travel');
  const cancel = byId('cancel-travel');
  const vnNumber = new Intl.NumberFormat('vi-VN');
  let shown = null;
  let detach = () => {};

  function render({ trip }) {
    if (trip === shown) return;
    shown = trip;
    const { phase, message, quote } = trip;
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
    session.approveTrip();
  });
  cancel.addEventListener('click', () => session.stopTrip());
  stop.addEventListener('click', () => session.stopTrip());
  function show(next) {
    detach();
    session = next;
    shown = null;
    detach = session.subscribe(render);
    render(session.snapshot());
  }
  show(session);
  return { show };
}
