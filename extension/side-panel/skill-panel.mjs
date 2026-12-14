import { inspectActiveTab, inspectPinnedSkills, requestH5Access } from '../game/inspect.mjs';
import { createNativeUpgrade } from '../game/native-upgrade.mjs';
import { watchSkillNotices } from '../game/watch-skill-notices.mjs';
import { createNotificationUpgrades } from '../runner/notification-upgrades.mjs';
import { TEST_CHI_LIMIT } from '../routines/skill-upgrade.mjs';
import { createSkillPreview } from './skill-preview.mjs';

export function mountSkillPanel({ document, window, api, trainingBusy, onControlsChanged }) {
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
  const nativeUpgrade = createNativeUpgrade(api);
  const autoToggle = byId('auto-upgrade');
  const autoStatus = byId('auto-status');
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
  byId('test-chi-label').textContent = `Allow up to ${vnNumber.format(TEST_CHI_LIMIT - 1)} chân khí once`;
  let skillSnapshot = null;
  let retryWithSkills = false;
  let nativeTarget = null;
  let nativePlan = null;
  let nativeBusy = false;
  let checkingGame = false;
  const notificationUpgrades = createNotificationUpgrades({
    readGame: target => target ? inspectPinnedSkills(api, target) : inspectActiveTab(api, true),
    watch: (target, handlers) => watchSkillNotices(api, target, handlers),
    upgrades: nativeUpgrade,
    onState: renderAuto,
  });

  function autoOwnsTab() {
    const { active, stopping } = notificationUpgrades.getState();
    return active || stopping;
  }

  const isBusy = () => checkingGame || nativeBusy || Boolean(nativePlan);

  function syncTabControls() {
    const busy = checkingGame || nativeBusy || autoOwnsTab();
    const manualBusy = busy || trainingBusy();
    prepareNative.disabled = prepareNative.hidden || manualBusy;
    allowTestChi.disabled = prepareNative.disabled;
    const { active, stopping } = notificationUpgrades.getState();
    const focused = document.activeElement;
    readSkills.disabled = inspect.disabled = allowH5.disabled = manualBusy;
    skillSelect.disabled = manualBusy || !skillSnapshot?.skills.length;
    // The switch shows whether auto-upgrade is on. While an upgrade drains after Off, it stays off and locked.
    autoToggle.checked = active;
    autoToggle.disabled = !active && (busy || Boolean(nativePlan) || nativeUpgrade.locked);
    autoToggle.dataset.mode = active ? 'on' : stopping ? 'stopping' : 'off';
    if (focused === autoToggle && autoToggle.disabled) autoStatus.focus();
    onControlsChanged();
  }

  function renderAuto({ active, stopping, completed, message, ready }, initial = false) {
    const count = byId('auto-count');
    count.hidden = !completed;
    count.textContent = `${vnNumber.format(completed)} upgraded this run`;
    autoStatus.textContent = initial ? '' : stopping ? 'Stopping after the current step…' : message;
    const candidates = byId('auto-ready');
    candidates.hidden = !active || !ready.length;
    if (candidates.hidden) candidates.open = false;
    byId('auto-ready-summary').textContent = `${vnNumber.format(ready.length)} ready at start`;
    byId('auto-ready-list').textContent = `${ready.slice(0, 6).join(', ')}${ready.length > 6 ? ` +${ready.length - 6} more` : ''}`;
    renderNativeControls();
  }

  function selectedSkill() {
    return skillSnapshot?.skills.find(({ id }) => String(id) === skillSelect.value);
  }

  function renderNativeControls(message) {
    const skill = selectedSkill();
    nativeControls.hidden = !skill;
    const available = Boolean(nativeTarget) && skill?.details === 'available';
    prepareNative.hidden = !available || Boolean(nativePlan) || nativeBusy || nativeUpgrade.locked;
    testOptions.hidden = prepareNative.hidden;
    byId('skill-facts').hidden = Boolean(nativePlan);
    nativeQuote.hidden = approveNative.hidden = !nativePlan;
    approveNative.disabled = nativeBusy;
    cancelNative.hidden = !nativePlan && !nativeBusy;
    cancelNative.textContent = nativeBusy ? 'Stop' : 'Cancel';
    if (nativePlan) {
      byId('quote-name').textContent = nativePlan.name;
      byId('quote-level').textContent = `Lv. ${vnNumber.format(nativePlan.level)} → ${vnNumber.format(nativePlan.nextLevel)}`;
      byId('quote-copper').textContent = vnNumber.format(nativePlan.copperCost);
      byId('quote-chi').textContent = vnNumber.format(nativePlan.chiCost);
    }
    nativeStatus.textContent = message ?? (nativeUpgrade.locked
      ? 'Check the previous upgrade in-game. No retry was sent.'
      : '');
    syncTabControls();
  }

  function renderSkillDetails() {
    nativeUpgrade.clear();
    nativePlan = null;
    allowTestChi.checked = false;
    testOptions.open = false;
    renderNativeControls();
    skillPreview.showDetails(selectedSkill());
  }

  function showSkillSnapshot(snapshot, target = null) {
    skillSnapshot = snapshot;
    nativeTarget = target;
    byId('manual-hint').hidden = Boolean(snapshot);
    skillPreview.showSnapshot(snapshot);
    renderSkillDetails();
  }

  const checkStatus = includeSkills => byId(includeSkills ? 'inspect-status' : 'compat-status');

  async function checkGame(includeSkills) {
    const status = checkStatus(includeSkills);
    const list = byId('capabilities');
    list.replaceChildren();
    list.hidden = true;
    allowH5.hidden = true;
    status.after(allowH5);
    retryWithSkills = includeSkills;
    checkingGame = true;
    showSkillSnapshot(null);
    status.textContent = includeSkills ? 'Reading learned skills…' : 'Checking…';
    try {
      const { message, result, needsH5Access, target } = await inspectActiveTab(api, includeSkills);
      status.textContent = message;
      allowH5.hidden = !needsH5Access;
      if (!result) return;
      if (includeSkills) {
        if (result.clientFound) {
          status.textContent = '';
          showSkillSnapshot(result.skillSnapshot, target);
        }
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
    setNativeBusy(true, 'Checking cost…');
    nativeStatus.focus();
    const result = await nativeUpgrade.prepare(nativeTarget, selectedSkill()?.id, { allowTestChi: spendChiForTest });
    nativePlan = result.kind === 'preview' ? result.plan : null;
    setNativeBusy(false, nativePlan ? '' : result.message);
    if (nativePlan && document.activeElement === nativeStatus) nativeQuote.focus();
  });

  approveNative.addEventListener('click', async () => {
    if (!nativePlan || nativeBusy) return;
    nativePlan = null;
    setNativeBusy(true, 'Verifying upgrade…');
    nativeStatus.focus();
    const result = await nativeUpgrade.submit();
    if (result.kind === 'verified') {
      nativeTarget = null;
      const skill = selectedSkill();
      if (skill?.id === result.plan.skillId) {
        Object.assign(skill, { level: result.plan.nextLevel, details: 'unknown', need: null, copper: null, chi: null });
        renderSkillDetails();
      }
      const chiResult = result.plan.chiCost > 0 ? ` Used ${vnNumber.format(result.plan.chiCost)} chân khí.` : '';
      setNativeBusy(false, `Verified ${result.plan.name} at level ${result.plan.nextLevel}.${chiResult}`);
    } else {
      setNativeBusy(false, result.message);
    }
  });

  cancelNative.addEventListener('click', () => {
    nativeUpgrade.clear();
    nativePlan = null;
    renderNativeControls(nativeBusy ? 'Stopping. An already submitted upgrade cannot be undone.' : 'Cancelled. Nothing was sent.');
    nativeStatus.focus();
  });
  allowH5.addEventListener('click', async () => {
    allowH5.disabled = true;
    checkingGame = true;
    renderNativeControls();
    try {
      if (await requestH5Access(api)) await checkGame(retryWithSkills);
      else checkStatus(retryWithSkills).textContent = 'Site access was not granted.';
    } catch {
      checkStatus(retryWithSkills).textContent = 'Could not grant access. Check Chrome’s Site access setting.';
    } finally {
      allowH5.disabled = false;
      checkingGame = false;
      renderNativeControls();
    }
  });

  autoToggle.addEventListener('change', () => {
    if (autoToggle.checked) {
      showSkillSnapshot(null);
      void notificationUpgrades.start();
    } else {
      notificationUpgrades.stop();
    }
    // Re-sync in case start or stop had nothing to do.
    syncTabControls();
  });
  window.addEventListener('pagehide', () => notificationUpgrades.stop());
  renderAuto(notificationUpgrades.getState(), true);
  return { isBusy, sync: syncTabControls };
}
