import { inspectActiveTab, requestH5Access } from '../game/inspect.mjs';
import { createNativeUpgrade } from '../game/native-upgrade.mjs';
import { watchSkillNotices } from '../game/watch-skill-notices.mjs';
import { createNotificationUpgrades } from '../runner/notification-upgrades.mjs';
import { TEST_CHI_LIMIT } from '../routines/skill-upgrade.mjs';
import { createSkillPreview } from './skill-preview.mjs';

export function mountSkillPanel({ document, window, api }) {
  const byId = id => document.getElementById(id);
  const inspect = byId('inspect');
  const readSkills = byId('read-skills');
  const skillSelect = byId('learned-skill');
  const nativeControls = byId('native-controls');
  const nativeStatus = byId('native-status');
  const allowTestChi = byId('allow-test-chi');
  const prepareNative = byId('prepare-native');
  const approveNative = byId('approve-native');
  const cancelNative = byId('cancel-native');
  const nativeUpgrade = createNativeUpgrade(api);
  const startAuto = byId('start-auto');
  const stopAuto = byId('stop-auto');
  const allowH5 = byId('allow-h5');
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
  byId('test-chi-label').textContent = `Allow less than ${vnNumber.format(TEST_CHI_LIMIT)} chân khí for this test only`;
  let skillSnapshot = null;
  let retryWithSkills = false;
  let nativeTarget = null;
  let nativeReady = false;
  let nativeBusy = false;
  let checkingGame = false;
  const notificationUpgrades = createNotificationUpgrades({
    readGame: () => inspectActiveTab(api, true),
    watch: (target, handlers) => watchSkillNotices(api, target, handlers),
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

  function renderSkillDetails() {
    nativeUpgrade.clear();
    nativeReady = false;
    allowTestChi.checked = false;
    renderNativeControls();
    skillPreview.showDetails(selectedSkill());
  }

  function showSkillSnapshot(snapshot, target = null) {
    skillSnapshot = snapshot;
    nativeTarget = target;
    skillPreview.showSnapshot(snapshot);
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
      const { message, result, needsH5Access, target } = await inspectActiveTab(api, includeSkills);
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
      if (await requestH5Access(api)) await checkGame(retryWithSkills);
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
}
