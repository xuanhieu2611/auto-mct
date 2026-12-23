import { CARTS, DESTINATIONS, REWARDS } from '../routines/escort.mjs';

// Shows a Vận tiêu session's choices (runner/escort-session.mjs) in Cài đặt › Vận tiêu and saves every change to the
// session at once. Its Hàng ngày row (daily-panel.mjs) runs it. The choices lock while it runs or another routine
// controls the character. `show(session)` shows another account's session.
export function mountEscortPanel({ document, session, otherBusy, onChange }) {
  const byId = id => document.getElementById(id);
  const mode = byId('escort-mode');
  const cart = byId('escort-cart');
  const destination = byId('escort-destination');
  const reward = byId('escort-reward');
  const peace = byId('escort-peace');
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
    const locked = session.busy() || otherBusy();
    for (const control of [mode, cart, destination, reward, peace]) control.disabled = locked;
    // The cart, destination, and peace choices are for a personal escort; a guild one has the bang chủ's.
    for (const node of personalOnly) node.hidden = mode.value !== 'personal';
  }
  function render({ settings }) {
    mode.value = settings.mode;
    cart.value = settings.cart;
    destination.value = settings.destination;
    reward.value = settings.reward;
    peace.checked = settings.peaceOnly;
    sync();
    onChange();
  }
  const save = () => {
    void session.saveSettings({ mode: mode.value, cart: cart.value, destination: destination.value, reward: reward.value, peaceOnly: peace.checked });
  };
  for (const control of [mode, cart, destination, reward, peace]) control.addEventListener('change', save);
  function show(next) {
    detach();
    session = next;
    detach = session.subscribe(render);
    render(session.snapshot());
  }
  show(session);
  return { sync, show };
}
