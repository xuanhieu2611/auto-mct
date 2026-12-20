import { EXTRA_MAX } from '../routines/assassin.mjs';

// Shows a Thích Khách session (runner/assassin-session.mjs) in the Khác tab and passes the player's actions to it.
// Every change of a choice is saved to the session at once. Thích Khách moves the character, so it starts only while no
// other routine controls it; `holder` names the one that does. `show(session)` shows another account's session.
export function mountAssassinPanel({ document, session, otherBusy, holder, onChange }) {
  const byId = id => document.getElementById(id);
  const rerollMap = byId('assassin-reroll-map');
  const rerollDeaths = byId('assassin-reroll-deaths');
  const extras = byId('assassin-extras');
  const count = byId('assassin-extra-count');
  const countRow = byId('assassin-extra-count-row');
  const start = byId('start-assassin');
  const stop = byId('stop-assassin');
  const status = byId('assassin-status');
  const lockNote = byId('assassin-lock');
  const controls = [rerollMap, rerollDeaths, extras, count];
  let detach = () => {};

  for (let n = 1; n <= EXTRA_MAX; n++) count.append(Object.assign(document.createElement('option'), { value: String(n), textContent: String(n) }));

  function sync() {
    const running = session.busy();
    const locked = running || otherBusy();
    for (const control of controls) control.disabled = locked;
    start.disabled = locked;
    countRow.hidden = !extras.checked;
    const heading = running ? null : holder();
    lockNote.hidden = !heading;
    lockNote.textContent = heading ? `Chờ ${heading.textContent} dừng` : '';
  }
  function render({ phase, message, settings }) {
    const focused = document.activeElement;
    rerollMap.checked = settings.rerollMap;
    rerollDeaths.checked = settings.rerollDeaths;
    extras.checked = settings.extras;
    count.value = String(settings.extraCount);
    if (message !== status.textContent) status.textContent = message;
    start.hidden = phase !== 'off';
    stop.hidden = phase === 'off';
    stop.disabled = phase === 'stopping';
    sync();
    if ((focused === start && start.hidden) || (focused === stop && (stop.hidden || stop.disabled))) status.focus();
    onChange();
  }
  const save = () => {
    void session.saveSettings({
      rerollMap: rerollMap.checked, rerollDeaths: rerollDeaths.checked, extras: extras.checked, extraCount: Number(count.value),
    });
  };
  for (const control of controls) control.addEventListener('change', save);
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
