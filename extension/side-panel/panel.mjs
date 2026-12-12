import { createDemoAdapter } from '../game/demo-adapter.mjs';
import { inspectActiveTab, requestH5Access } from '../game/inspect.mjs';
import { createNativeUpgrade } from '../game/native-upgrade.mjs';
import { watchSkillNotices } from '../game/watch-skill-notices.mjs';
import { createNotificationUpgrades } from '../runner/notification-upgrades.mjs';
import { createUpgradeRunner } from '../runner/upgrade-runner.mjs';
import { TEST_CHI_LIMIT } from '../routines/skill-upgrade.mjs';

const byId = id => document.getElementById(id);
const dryRun = byId('dry-run');
const approve = byId('approve');
const stop = byId('stop');
const reset = byId('reset');
const inspect = byId('inspect');
const readSkills = byId('read-skills');
const skillSelect = byId('learned-skill');
const skillPreview = byId('skill-preview');
const nativeControls = byId('native-controls');
const nativeStatus = byId('native-status');
const allowTestChi = byId('allow-test-chi');
const prepareNative = byId('prepare-native');
const approveNative = byId('approve-native');
const cancelNative = byId('cancel-native');
const nativeUpgrade = createNativeUpgrade(chrome);
const startAuto = byId('start-auto');
const stopAuto = byId('stop-auto');
const allowH5 = byId('allow-h5');
const copy = byId('copy');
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
byId('test-chi-label').textContent = `Allow less than ${vnNumber.format(TEST_CHI_LIMIT)} chân khí for this test only`;
const detailNotes = {
  available: 'Compare these values with the same skill in Võ công. This is not an eligibility check.',
  unknown: 'Some upgrade details are missing or inconsistent. Unknown costs are not zero.',
  capped: 'The client marks this skill as capped. No next-level costs are shown.',
  'not-supported': 'The standard skill upgrade view does not apply to this skill type.',
};
let runner;
let skillSnapshot = null;
let retryWithSkills = false;
let nativeTarget = null;
let nativeReady = false;
let nativeBusy = false;
let checkingGame = false;
const notificationUpgrades = createNotificationUpgrades({
  readGame: () => inspectActiveTab(chrome, true),
  watch: (target, handlers) => watchSkillNotices(chrome, target, handlers),
  upgrades: nativeUpgrade,
  onState: renderAuto,
});

function autoOwnsTab() {
  const { active, stopping } = notificationUpgrades.getState();
  return active || stopping;
}

function syncTabControls() {
  const busy = checkingGame || nativeBusy || autoOwnsTab();
  readSkills.disabled = inspect.disabled = busy;
  skillSelect.disabled = busy || !skillSnapshot?.skills.length;
  startAuto.disabled = busy || nativeReady || nativeUpgrade.locked;
  stopAuto.disabled = !notificationUpgrades.getState().active;
}

function renderAuto({ active, completed, message, ready }) {
  byId('auto-status').textContent = `${message}${completed ? ` Upgraded this run: ${completed}.` : ''}`;
  const candidates = byId('auto-ready');
  candidates.hidden = !active || !ready.length;
  candidates.textContent = ready.length ? `Already ready at start (not upgraded): ${ready.slice(0, 6).join(', ')}${ready.length > 6 ? ` and ${ready.length - 6} more` : ''}.` : '';
  renderNativeControls();
}

function selectedSkill() {
  return skillSnapshot?.skills.find(({ id }) => String(id) === skillSelect.value);
}

function renderNativeControls(message) {
  const skill = selectedSkill();
  nativeControls.hidden = !skill;
  prepareNative.disabled = checkingGame || autoOwnsTab() || nativeBusy || nativeReady || nativeUpgrade.locked || !nativeTarget || skill?.details !== 'available';
  allowTestChi.disabled = prepareNative.disabled;
  approveNative.hidden = !nativeReady;
  approveNative.disabled = nativeBusy;
  cancelNative.hidden = !nativeReady && !nativeBusy;
  nativeStatus.textContent = message ?? (nativeUpgrade.locked
    ? 'Check the previous upgrade in-game before reopening this panel. No retry was sent.'
    : !nativeTarget ? 'Read learned skills again to prepare an upgrade.' : 'Preview an upgrade to check menu-free compatibility and the exact cost.');
  syncTabControls();
}

function render(state) {
  byId('status').textContent = state.message;
  dryRun.disabled = state.busy || state.locked;
  approve.disabled = state.busy || state.locked || !state.plan;
  stop.disabled = !state.busy && !state.plan;
  reset.disabled = state.busy;
  copy.disabled = state.log.length === 0;
  byId('log').textContent = state.log.join('\n') || 'No demo actions yet.';
  byId('copy-status').textContent = '';
}

function resetDemo() {
  runner = createUpgradeRunner(createDemoAdapter(), render);
  render(runner.getState());
}
resetDemo();
dryRun.addEventListener('click', () => runner.dryRun());
approve.addEventListener('click', () => runner.approveOnce());
stop.addEventListener('click', () => runner.takeOver());
reset.addEventListener('click', resetDemo);
copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(runner.getState().log.join('\n'));
    byId('copy-status').textContent = 'Copied.';
  } catch {
    byId('copy-status').textContent = 'Could not copy. You can select the log text manually.';
  }
});
function renderSkillDetails() {
  nativeUpgrade.clear();
  nativeReady = false;
  allowTestChi.checked = false;
  renderNativeControls();
  const skill = selectedSkill();
  const details = byId('skill-values');
  const note = byId('skill-detail-note');
  details.replaceChildren();
  note.textContent = '';
  if (!skill) return;
  const format = value => Number.isSafeInteger(value) ? vnNumber.format(value) : 'Unknown';
  for (const [label, value] of [
    ['Cấp kỹ năng (current skill level)', skill.level],
    ['Đẳng cấp yêu cầu (required character level)', skill.need],
    ['Tiền đồng tiêu hao (đồng cost)', skill.copper],
    ['Chân khí tiêu hao (without Võ Công Đơn)', skill.chi],
  ]) {
    const term = document.createElement('dt');
    const definition = document.createElement('dd');
    term.textContent = label;
    const noNextLevel = skill.details === 'capped' || skill.details === 'not-supported';
    definition.textContent = value === null && noNextLevel ? 'Not applicable' : format(value);
    details.append(term, definition);
  }
  note.textContent = detailNotes[skill.details] ?? detailNotes.unknown;
}

function showSkillSnapshot(snapshot, target = null) {
  skillSnapshot = snapshot;
  nativeTarget = target;
  skillPreview.hidden = !snapshot;
  if (!snapshot) {
    nativeUpgrade.clear();
    nativeReady = false;
    renderNativeControls();
    return;
  }
  const { skills, characterLevel } = snapshot;
  const selectPrompt = new Option(skills.length ? 'Choose a learned skill' : 'No learned skills could be read', '');
  skillSelect.replaceChildren(selectPrompt);
  for (const skill of [...skills].sort((a, b) => a.name.localeCompare(b.name, 'vi') || a.id - b.id)) {
    skillSelect.add(new Option(`${skill.name} (#${skill.id})`, String(skill.id)));
  }
  skillSelect.disabled = !skills.length;
  const charLevel = characterLevel === null ? '' : ` Character level: ${vnNumber.format(characterLevel)}.`;
  byId('skill-snapshot-note').textContent = `Snapshot from ${new Date().toLocaleTimeString()}.${charLevel} Click Read learned skills to refresh.`;
  renderSkillDetails();
}

async function checkGame(includeSkills) {
  const status = byId('inspect-status');
  const list = byId('capabilities');
  list.replaceChildren();
  list.hidden = true;
  allowH5.hidden = true;
  retryWithSkills = includeSkills;
  checkingGame = true;
  showSkillSnapshot(null);
  status.textContent = includeSkills ? 'Reading learned skills…' : 'Checking…';
  try {
    const { message, result, needsH5Access, target } = await inspectActiveTab(chrome, includeSkills);
    status.textContent = message;
    allowH5.hidden = !needsH5Access;
    if (!result) return;
    if (result.clientFound && includeSkills) {
      showSkillSnapshot(result.skillSnapshot, target);
      return;
    }
    for (const [key, label] of Object.entries(fields)) {
      const row = document.createElement('li');
      row.textContent = `${label}: ${result[key] === true ? 'Yes' : 'No'}`;
      list.append(row);
    }
    list.hidden = false;
  } catch {
    status.textContent = 'The tab could not be checked.';
  } finally {
    checkingGame = false;
    renderNativeControls();
  }
}
inspect.addEventListener('click', () => checkGame(false));
readSkills.addEventListener('click', () => checkGame(true));
skillSelect.addEventListener('change', renderSkillDetails);

function setNativeBusy(busy, message) {
  nativeBusy = busy;
  renderNativeControls(message);
}

prepareNative.addEventListener('click', async () => {
  if (prepareNative.disabled) return;
  const spendChiForTest = allowTestChi.checked;
  allowTestChi.checked = false;
  setNativeBusy(true, 'Checking the selected skill and the current cost…');
  const result = await nativeUpgrade.prepare(nativeTarget, selectedSkill()?.id, { allowTestChi: spendChiForTest });
  nativeReady = result.kind === 'preview';
  const plan = result.plan;
  setNativeBusy(false, plan
    ? `${plan.name}: level ${plan.level} → ${plan.nextLevel} for ${vnNumber.format(plan.copperCost)} đồng, ${vnNumber.format(plan.chiCost)} chân khí, no Võ Công Đơn. ${result.route === 'desktop-client' ? 'Desktop menu-free. ' : ''}Approval expires in 30 seconds.`
    : result.message);
});

approveNative.addEventListener('click', async () => {
  if (!nativeReady || nativeBusy) return;
  nativeReady = false;
  setNativeBusy(true, 'Rechecking and verifying one upgrade…');
  const result = await nativeUpgrade.submit();
  if (result.kind === 'verified') {
    nativeTarget = null;
    const skill = selectedSkill();
    if (skill?.id === result.plan.skillId) {
      Object.assign(skill, { level: result.plan.nextLevel, details: 'unknown', need: null, copper: null, chi: null });
      renderSkillDetails();
    }
    const chiResult = result.plan.chiCost > 0 ? ` Used ${vnNumber.format(result.plan.chiCost)} chân khí.` : '';
    setNativeBusy(false, `Verified ${result.plan.name} at level ${result.plan.nextLevel}.${chiResult} Read learned skills again for the next upgrade cost.`);
  } else {
    setNativeBusy(false, result.message);
  }
});

cancelNative.addEventListener('click', () => {
  nativeUpgrade.clear();
  nativeReady = false;
  renderNativeControls(nativeBusy ? 'Stopping. An already submitted upgrade cannot be undone.' : 'Approval cancelled. Nothing was sent.');
});
allowH5.addEventListener('click', async () => {
  allowH5.disabled = true;
  checkingGame = true;
  renderNativeControls();
  try {
    if (await requestH5Access(chrome)) await checkGame(retryWithSkills);
    else byId('inspect-status').textContent = 'Site access was not granted. Nothing was checked.';
  } catch {
    byId('inspect-status').textContent = 'Chrome could not grant site access. Use the extension’s Site access setting and retry.';
  } finally {
    allowH5.disabled = false;
    checkingGame = false;
    renderNativeControls();
  }
});

startAuto.addEventListener('click', () => {
  if (startAuto.disabled) return;
  showSkillSnapshot(null);
  void notificationUpgrades.start();
});
stopAuto.addEventListener('click', () => notificationUpgrades.stop());
window.addEventListener('pagehide', () => notificationUpgrades.stop());
renderAuto(notificationUpgrades.getState());
