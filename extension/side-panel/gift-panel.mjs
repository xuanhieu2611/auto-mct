// Shows a Nhận quà session (runner/gift-session.mjs) in the Khác tab and passes the player's actions to it. Claiming
// moves nothing, so it runs beside the routines that control the character and never locks them.
// `show(session)` shows another account's session in the same controls.
export function mountGiftPanel({ document, session }) {
  const byId = id => document.getElementById(id);
  const start = byId('start-gifts');
  const stop = byId('stop-gifts');
  const status = byId('gifts-status');
  let detach = () => {};

  function render({ phase, message }) {
    const focused = document.activeElement;
    if (message !== status.textContent) status.textContent = message;
    start.hidden = phase !== 'off';
    stop.hidden = phase === 'off';
    stop.disabled = phase === 'stopping';
    if ((focused === start && start.hidden) || (focused === stop && (stop.hidden || stop.disabled))) status.focus();
  }

  start.addEventListener('click', event => {
    if (start.hidden || event.detail >= 2) return;
    void session.start();
  });
  stop.addEventListener('click', () => session.stop());
  function show(next) {
    detach();
    session = next;
    detach = session.subscribe(render);
    render(session.snapshot());
  }
  show(session);
  return show;
}
