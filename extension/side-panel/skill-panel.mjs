import { TEST_CHI_LIMIT } from '../routines/skill-upgrade.mjs';
import { createSkillPreview } from './skill-preview.mjs';

// Shows a Võ công session (runner/skill-session.mjs) and passes the player's actions to it.
// `trainingBusy` says another routine controls the character, which locks the manual controls.
// `show(session)` shows another account's session in the same controls.
export function mountSkillPanel({ document, session, trainingBusy, onControlsChanged }) {
  const byId = id => document.getElementById(id);
  const inspect = byId('inspect');
  const readSkills = byId('read-skills');
  const skillSelect = byId('learned-skill');
  const nativeControls = byId('native-controls');
  const nativeStatus = byId('native-status');
  const nativeQuote = byId('native-quote');
  const testOptions = byId('test-options');
  const allowTestChi = byId('allow-test-chi');
  const prepareNative = byId('prepare-native');
  const approveNative = byId('approve-native');
  const cancelNative = byId('cancel-native');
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
  const skillPreview = createSkillPreview(document, vnNumber);
  byId('test-chi-label').textContent = `Allow up to ${vnNumber.format(TEST_CHI_LIMIT - 1)} chân khí once`;
  let snap;
  let shownSkills;
  let shownSelected;
  let shownCapabilities;
  let detach = () => {};

  function syncTabControls() {
    const { checking, upgrading, plan, locked, auto: { active, stopping } } = snap;
    const busy = checking || upgrading || active || stopping;
    const manualBusy = busy || trainingBusy();
    prepareNative.disabled = prepareNative.hidden || manualBusy;
    allowTestChi.disabled = prepareNative.disabled;
    const focused = document.activeElement;
    readSkills.disabled = inspect.disabled = manualBusy;
    skillSelect.disabled = manualBusy || !snap.skills?.skills.length;
    // The switch shows whether auto-upgrade is on. While an upgrade drains after Off, it stays off and locked.
    autoToggle.checked = active;
    autoToggle.disabled = !active && (busy || Boolean(plan) || locked);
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

  const selectedSkill = () => snap.skills?.skills.find(({ id }) => String(id) === snap.selected);

  function renderNativeControls() {
    const { plan, upgrading, locked } = snap;
    const skill = selectedSkill();
    nativeControls.hidden = !skill;
    const available = snap.readTarget && skill?.details === 'available';
    prepareNative.hidden = !available || Boolean(plan) || upgrading || locked;
    testOptions.hidden = prepareNative.hidden;
    byId('skill-facts').hidden = Boolean(plan);
    nativeQuote.hidden = approveNative.hidden = !plan;
    approveNative.disabled = upgrading;
    cancelNative.hidden = !plan && !upgrading;
    cancelNative.textContent = upgrading ? 'Dừng' : 'Hủy';
    if (plan) {
      byId('quote-name').textContent = plan.name;
      byId('quote-level').textContent = `Cấp ${vnNumber.format(plan.level)} → ${vnNumber.format(plan.nextLevel)}`;
      byId('quote-copper').textContent = vnNumber.format(plan.copperCost);
      byId('quote-chi').textContent = vnNumber.format(plan.chiCost);
    }
    nativeStatus.textContent = snap.message ?? (locked
      ? 'Hãy xem lại lần nâng trước trong game. Không gửi lại.'
      : '');
  }

  // A new skill list or choice starts the details over, with the one-time chân khí allowance off.
  function renderSkills() {
    if (snap.skills !== shownSkills) {
      byId('manual-hint').hidden = Boolean(snap.skills);
      skillPreview.showSnapshot(snap.skills);
    }
    if (snap.skills) skillSelect.value = snap.selected;
    shownSkills = snap.skills;
    shownSelected = snap.selected;
    allowTestChi.checked = false;
    testOptions.open = false;
    skillPreview.showDetails(selectedSkill());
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
    if (snap.skills !== shownSkills || snap.selected !== shownSelected) renderSkills();
    if (snap.capabilities !== shownCapabilities) renderCapabilities();
    byId('inspect-status').textContent = snap.inspectMessage;
    byId('compat-status').textContent = snap.compatMessage;
    renderAuto(snap.auto);
    renderNativeControls();
    syncTabControls();
  }

  inspect.addEventListener('click', () => void session.check(false));
  readSkills.addEventListener('click', () => void session.check(true));
  skillSelect.addEventListener('change', () => session.select(skillSelect.value));

  prepareNative.addEventListener('click', async () => {
    if (prepareNative.disabled) return;
    const spendChiForTest = allowTestChi.checked;
    allowTestChi.checked = false;
    const preparing = session.prepare(spendChiForTest);
    nativeStatus.focus();
    await preparing;
    if (snap.plan && document.activeElement === nativeStatus) nativeQuote.focus();
  });

  approveNative.addEventListener('click', () => {
    if (!snap.plan || snap.upgrading) return;
    void session.approve();
    nativeStatus.focus();
  });

  cancelNative.addEventListener('click', () => {
    session.cancel();
    nativeStatus.focus();
  });

  autoToggle.addEventListener('change', () => {
    session.setAuto(autoToggle.checked);
    // Re-sync in case start or stop had nothing to do.
    syncTabControls();
  });
  function show(next) {
    detach();
    session = next;
    shownSkills = undefined;
    shownSelected = undefined;
    shownCapabilities = undefined;
    detach = session.subscribe(render);
    render(session.snapshot());
  }
  show(session);
  return { sync: syncTabControls, show };
}
