// Shows a Liên Đấu 3vs3 session (runner/arena-session.mjs) in the Khác tab and passes the player's actions to it.
// Every change of a choice is saved to the session at once: Làm đội trưởng (`lead`, on for exactly one of the three
// accounts) and the match and bag switches. No names are typed; the session learns its teammates from the accounts
// running it in the app. The block, and its Cài đặt section, show only where the session has teammates, in the desktop
// app; the extension hides them. Liên Đấu 3vs3 moves the character, so it starts only while no other routine controls it; `holder` names the one
// that does. `show(session)` shows another account's session.
export function mountArenaPanel({ document, session, otherBusy, holder, onChange }) {
  const byId = id => document.getElementById(id);
  const block = byId('arena-block');
  const section = byId('set-arena');
  const lead = byId('arena-lead');
  const preferBoss = byId('arena-prefer-boss');
  const charms = byId('arena-charms');
  const loot = byId('arena-loot');
  const sort = byId('arena-sort');
  const stopAtLimit = byId('arena-stop-at-limit');
  const start = byId('start-arena');
  const stop = byId('stop-arena');
  const status = byId('arena-status');
  const lockNote = byId('arena-lock');
  const controls = [lead, preferBoss, charms, loot, sort, stopAtLimit];
  let detach = () => {};

  function sync() {
    const running = session.busy();
    const locked = running || otherBusy();
    for (const control of controls) control.disabled = locked;
    start.disabled = locked;
    const heading = running ? null : holder();
    lockNote.hidden = !heading;
    lockNote.textContent = heading ? `Chờ ${heading.textContent} dừng` : '';
  }
  function render({ phase, message, settings, available }) {
    block.hidden = section.hidden = !available;
    lead.checked = settings.lead;
    preferBoss.checked = settings.preferBoss;
    charms.checked = settings.charms;
    loot.checked = settings.loot;
    sort.checked = settings.sort;
    stopAtLimit.checked = settings.stopAtLimit;
    if (message !== status.textContent) status.textContent = message;
    start.hidden = phase !== 'off';
    stop.hidden = phase === 'off';
    stop.disabled = phase === 'stopping';
    sync();
    const focused = document.activeElement;
    if ((focused === start && start.hidden) || (focused === stop && (stop.hidden || stop.disabled))) status.focus();
    onChange();
  }
  const save = () => {
    void session.saveSettings({
      lead: lead.checked, preferBoss: preferBoss.checked, charms: charms.checked, loot: loot.checked, sort: sort.checked,
      stopAtLimit: stopAtLimit.checked,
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
