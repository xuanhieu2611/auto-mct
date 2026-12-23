// Shows a Võ công session (runner/skill-session.mjs) and passes the player's actions to it: the automatic upgrade
// switch and the developer compatibility check. `trainingBusy` says another routine controls the character, which
// locks the compatibility check. `show(session)` shows another account's session in the same controls.
export function mountSkillPanel({ document, session, trainingBusy, onControlsChanged }) {
  const byId = id => document.getElementById(id);
  const inspect = byId('inspect');
  const autoToggle = byId('auto-upgrade');
  const autoStatus = byId('auto-status');
  // The compatibility check is developer-only, so its rows stay in English.
  const fields = {
    clientFound: 'Game object found',
    touchLayout: 'Touch layout',
    skillDefinitionsReady: 'Skill definitions available',
    learnedSkillsReady: 'Learned skill levels available',
    upgradeRecordsReady: 'Upgrade records available',
    playerLevelReady: 'Character level available',
    copperReady: 'Đồng balance available',
    upgradeCallbackExposed: 'Expected upgrade callback exposed',
  };
  const vnNumber = new Intl.NumberFormat('vi-VN');
  let snap;
  let shownCapabilities;
  let detach = () => {};

  function syncTabControls() {
    const { checking, locked, auto: { active, stopping } } = snap;
    const focused = document.activeElement;
    inspect.disabled = checking || active || stopping || trainingBusy();
    // The switch shows whether auto-upgrade is on. While an upgrade drains after Off, it stays off and locked.
    autoToggle.checked = active;
    autoToggle.disabled = !active && (checking || stopping || locked);
    autoToggle.dataset.mode = active ? 'on' : stopping ? 'stopping' : 'off';
    // What it spends matters before turning it on. Once on, the cost line is just noise.
    byId('auto-cost').hidden = autoToggle.dataset.mode !== 'off';
    if (focused === autoToggle && autoToggle.disabled) autoStatus.focus();
    onControlsChanged();
  }

  // The latest message and the run's count share one line.
  function renderAuto({ stopping, completed, message }) {
    const count = byId('auto-count');
    count.hidden = !completed;
    count.textContent = `Đã nâng ${vnNumber.format(completed)}`;
    autoStatus.textContent = stopping ? 'Sẽ dừng sau bước đang làm…' : message;
    byId('auto-line').hidden = !autoStatus.textContent && count.hidden;
  }

  function renderCapabilities() {
    const list = byId('capabilities');
    shownCapabilities = snap.capabilities;
    list.hidden = !shownCapabilities;
    list.replaceChildren(...Object.entries(shownCapabilities ? fields : {}).map(([key, label]) => {
      const row = document.createElement('li');
      row.textContent = `${label}: ${shownCapabilities[key] === true ? 'Yes' : 'No'}`;
      return row;
    }));
  }

  function render(next) {
    snap = next;
    if (snap.capabilities !== shownCapabilities) renderCapabilities();
    byId('compat-status').textContent = snap.compatMessage;
    renderAuto(snap.auto);
    syncTabControls();
  }

  inspect.addEventListener('click', () => void session.check());

  autoToggle.addEventListener('change', () => {
    session.setAuto(autoToggle.checked);
    // Re-sync in case start or stop had nothing to do.
    syncTabControls();
  });
  function show(next) {
    detach();
    session = next;
    shownCapabilities = undefined;
    detach = session.subscribe(render);
    render(session.snapshot());
  }
  show(session);
  return { sync: syncTabControls, show };
}
