import { CARTS, DESTINATIONS, REWARDS } from '../routines/escort.mjs';

// Shows a Vận tiêu session (runner/escort-session.mjs) in the Khác tab and passes the player's actions to it. Every
// change of a choice is saved to the session at once. Vận tiêu moves the character, so it starts only while no other
// routine controls it; `holder` names the one that does. `show(session)` shows another account's session.
export function mountEscortPanel({ document, session, otherBusy, holder, onChange }) {
  const byId = id => document.getElementById(id);
  const mode = byId('escort-mode');
  const cart = byId('escort-cart');
  const destination = byId('escort-destination');
  const reward = byId('escort-reward');
  const peace = byId('escort-peace');
  const start = byId('start-escort');
  const stop = byId('stop-escort');
  const status = byId('escort-status');
  const lockNote = byId('escort-lock');
  const personalOnly = [...document.querySelectorAll('[data-escort-personal]')];
  let detach = () => {};

  const fill = (select, names, blank) => {
    if (blank) select.append(Object.assign(document.createElement('option'), { value: '', textContent: blank }));
    for (const name of names) select.append(Object.assign(document.createElement('option'), { value: name, textContent: name }));
  };
  fill(cart, CARTS);
  fill(destination, DESTINATIONS);
  fill(reward, REWARDS, 'Chọn phần thưởng');

  function sync() {
    const running = session.busy();
    const locked = running || otherBusy();
    for (const control of [mode, cart, destination, reward, peace]) control.disabled = locked;
    start.disabled = locked;
    // The cart, destination, and peace choices are for a personal escort; a guild one has the bang chủ's.
    for (const node of personalOnly) node.hidden = mode.value !== 'personal';
    const heading = running ? null : holder();
    lockNote.hidden = !heading;
    lockNote.textContent = heading ? `Chờ ${heading.textContent} dừng` : '';
  }
  function render({ phase, message, settings }) {
    const focused = document.activeElement;
    mode.value = settings.mode;
    cart.value = settings.cart;
    destination.value = settings.destination;
    reward.value = settings.reward;
    peace.checked = settings.peaceOnly;
    if (message !== status.textContent) status.textContent = message;
    start.hidden = phase !== 'off';
    stop.hidden = phase === 'off';
    stop.disabled = phase === 'stopping';
    sync();
    if ((focused === start && start.hidden) || (focused === stop && (stop.hidden || stop.disabled))) status.focus();
    onChange();
  }
  const save = () => {
    void session.saveSettings({ mode: mode.value, cart: cart.value, destination: destination.value, reward: reward.value, peaceOnly: peace.checked });
  };
  for (const control of [mode, cart, destination, reward, peace]) control.addEventListener('change', save);
  start.addEventListener('click', event => {
    if (start.disabled || start.hidden || event.detail >= 2) return;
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
  return { sync, show };
}
