// Shows a Liên Đấu 3vs3 session's choices (runner/arena-session.mjs) in Cài đặt › Liên Đấu 3vs3 and saves every change
// to the session at once: Làm đội trưởng (`lead`, on for exactly one of the three accounts) and the Bắt cặp, match,
// and bag switches. No names are typed; the session learns its teammates from the accounts running it in the app. Its Hàng
// ngày row (daily-panel.mjs) runs it. The section, and its help in Hàng ngày, show only where the session has
// teammates, in the desktop app; the extension hides them. The choices lock while it runs or another routine controls
// the character. `show(session)` shows another account's session.
export function mountArenaPanel({ document, session, otherBusy, onChange }) {
  const byId = id => document.getElementById(id);
  const about = byId('arena-about');
  const section = byId('set-arena');
  const lead = byId('arena-lead');
  const matchPower = byId('arena-match-power');
  const matchLevel = byId('arena-match-level');
  const preferBoss = byId('arena-prefer-boss');
  const charms = byId('arena-charms');
  const drops = byId('arena-drops');
  const claim = byId('arena-claim');
  const loot = byId('arena-loot');
  const sort = byId('arena-sort');
  const stopAtLimit = byId('arena-stop-at-limit');
  const controls = [lead, matchPower, matchLevel, preferBoss, charms, drops, claim, loot, sort, stopAtLimit];
  let detach = () => {};

  function sync() {
    const locked = session.busy() || otherBusy();
    for (const control of controls) control.disabled = locked;
  }
  function render({ settings, available }) {
    about.hidden = section.hidden = !available;
    lead.checked = settings.lead;
    matchPower.checked = settings.matchPower;
    matchLevel.checked = settings.matchLevel;
    preferBoss.checked = settings.preferBoss;
    charms.checked = settings.charms;
    drops.checked = settings.drops;
    claim.checked = settings.claim;
    loot.checked = settings.loot;
    sort.checked = settings.sort;
    stopAtLimit.checked = settings.stopAtLimit;
    sync();
    onChange();
  }
  const save = () => {
    void session.saveSettings({
      lead: lead.checked, matchPower: matchPower.checked, matchLevel: matchLevel.checked, preferBoss: preferBoss.checked,
      charms: charms.checked, drops: drops.checked, claim: claim.checked, loot: loot.checked, sort: sort.checked,
      stopAtLimit: stopAtLimit.checked,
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
