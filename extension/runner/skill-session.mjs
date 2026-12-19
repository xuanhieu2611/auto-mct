import { createNotificationUpgrades } from './notification-upgrades.mjs';

const vnNumber = new Intl.NumberFormat('vi-VN');

// One account's Võ công, apart from any panel. It owns the last skills read and the skill chosen from them,
// a manual upgrade's quote and its progress, the developer compatibility check, and automatic upgrades with
// their skill-notice watcher. Manual and automatic upgrades share `upgrades`, the native upgrade controller,
// so they send one upgrade at a time and a result left uncertain locks both, for this account only.
// A panel renders `snapshot()` and hears of changes through `subscribe`; with none attached, automatic
// upgrades go on all the same.
// `inspect(includeSkills)` checks the active game tab, `readPinned(target)` reads skills again from the tab
// automatic upgrades started on, and `watch(target, handlers)` attaches the skill-notice watcher.
export function createSkillSession({ inspect, readPinned, watch, upgrades }) {
  const listeners = new Set();
  // Where the skills were read, which a manual upgrade must still be on.
  let target = null;
  let snap;
  // `message` is the manual upgrade's status line, or null for the default one.
  const notify = patch => {
    snap = { ...snap, ...patch, readTarget: Boolean(target), locked: upgrades.locked };
    for (const listener of listeners) listener(snap);
  };
  const auto = createNotificationUpgrades({
    readGame: pinned => pinned ? readPinned(pinned) : inspect(true),
    watch,
    upgrades,
    onState: state => notify({ auto: state, message: null }),
  });
  snap = {
    checking: false, inspectMessage: '', compatMessage: '', capabilities: null,
    skills: null, selected: '', readTarget: false, plan: null, upgrading: false, message: null, locked: upgrades.locked,
    // Before any change, automatic upgrades have nothing to say.
    auto: { ...auto.getState(), message: '' },
  };
  const selectedSkill = () => snap.skills?.skills.find(({ id }) => String(id) === snap.selected);
  // A new choice drops any quote for the old one.
  function choose(patch) {
    upgrades.clear();
    notify({ plan: null, message: null, ...patch });
  }
  function showSkills(skills, read = null) {
    target = read;
    choose({ skills, selected: '' });
  }

  return {
    snapshot: () => snap,
    // Returns a function that detaches the listener. Detaching never stops anything.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    // A check, a manual upgrade, or its quote controls the character. Automatic upgrades run alongside training.
    busy: () => snap.checking || snap.upgrading || Boolean(snap.plan),
    // Reads the learned skills, or with `includeSkills` false, runs the compatibility check.
    async check(includeSkills) {
      const key = includeSkills ? 'inspectMessage' : 'compatMessage';
      target = null;
      choose({ checking: true, capabilities: null, skills: null, selected: '', [key]: includeSkills ? 'Đang đọc võ công…' : 'Checking…' });
      let patch;
      try {
        const { message, result, target: read } = await inspect(includeSkills);
        patch = { [key]: message };
        if (result && includeSkills && result.clientFound) {
          patch[key] = '';
          showSkills(result.skillSnapshot, read);
        } else if (result && !includeSkills) {
          patch.capabilities = result;
        }
      } catch {
        patch = { [key]: 'Không kiểm tra được tab này.' };
      }
      notify({ ...patch, checking: false, message: null });
    },
    select: id => choose({ selected: id }),
    // Asks the game for the chosen skill's exact price. Nothing is sent.
    async prepare(allowTestChi) {
      notify({ upgrading: true, message: 'Đang xem giá…' });
      const result = await upgrades.prepare(target, selectedSkill()?.id, { allowTestChi });
      const plan = result.kind === 'preview' ? result.plan : null;
      notify({ plan, upgrading: false, message: plan ? '' : result.message });
    },
    // Sends the quoted upgrade once and checks the result.
    async approve() {
      if (!snap.plan || snap.upgrading) return;
      notify({ plan: null, upgrading: true, message: 'Đang xác minh lần nâng…' });
      const result = await upgrades.submit();
      if (result.kind !== 'verified') {
        notify({ upgrading: false, message: result.message });
        return;
      }
      const { plan } = result;
      target = null;
      if (selectedSkill()?.id === plan.skillId) {
        const skills = snap.skills.skills.map(skill => skill.id === plan.skillId
          ? { ...skill, level: plan.nextLevel, details: 'unknown', need: null, copper: null, chi: null } : skill);
        choose({ skills: { ...snap.skills, skills } });
      }
      const chiResult = plan.chiCost > 0 ? ` Đã dùng ${vnNumber.format(plan.chiCost)} chân khí.` : '';
      notify({ upgrading: false, message: `Đã xác minh ${plan.name} lên cấp ${plan.nextLevel}.${chiResult}` });
    },
    // Drops the quote, or stops watching an upgrade in flight. A sent upgrade can't be undone.
    cancel() {
      const { upgrading } = snap;
      upgrades.clear();
      notify({ plan: null, message: upgrading ? 'Đang dừng. Lần nâng đã gửi thì không hoàn tác được.' : 'Đã hủy. Chưa gửi gì.' });
    },
    setAuto(on) {
      if (on) {
        showSkills(null);
        void auto.start();
      } else {
        auto.stop();
      }
    },
    stopAuto: () => auto.stop(),
  };
}
