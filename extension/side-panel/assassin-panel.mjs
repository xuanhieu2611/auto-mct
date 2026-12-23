import { EXTRA_MAX } from '../routines/assassin.mjs';

// Shows a Thích Khách session's choices (runner/assassin-session.mjs) in Cài đặt › Thích Khách and saves every change
// to the session at once. Its Hàng ngày row (daily-panel.mjs) runs it. The choices lock while it runs or another
// routine controls the character. `show(session)` shows another account's session.
export function mountAssassinPanel({ document, session, otherBusy, onChange }) {
  const byId = id => document.getElementById(id);
  const rerollMap = byId('assassin-reroll-map');
  const rerollDeaths = byId('assassin-reroll-deaths');
  const extras = byId('assassin-extras');
  const count = byId('assassin-extra-count');
  const countRow = byId('assassin-extra-count-row');
  const controls = [rerollMap, rerollDeaths, extras, count];
  let detach = () => {};

  for (let n = 1; n <= EXTRA_MAX; n++) count.append(Object.assign(document.createElement('option'), { value: String(n), textContent: String(n) }));

  function sync() {
    const locked = session.busy() || otherBusy();
    for (const control of controls) control.disabled = locked;
    countRow.hidden = !extras.checked;
  }
  function render({ settings }) {
    rerollMap.checked = settings.rerollMap;
    rerollDeaths.checked = settings.rerollDeaths;
    extras.checked = settings.extras;
    count.value = String(settings.extraCount);
    sync();
    onChange();
  }
  const save = () => {
    void session.saveSettings({
      rerollMap: rerollMap.checked, rerollDeaths: rerollDeaths.checked, extras: extras.checked, extraCount: Number(count.value),
    });
  };
  for (const control of controls) control.addEventListener('change', save);
  function show(next) {
    detach();
    session = next;
    detach = session.subscribe(render);
    render(session.snapshot());
  }
  show(session);
  return { sync, show };
}
