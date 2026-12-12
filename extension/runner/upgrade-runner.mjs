import { previewUpgrade, samePreview, verifyUpgrade } from '../routines/skill-upgrade.mjs';

export function createUpgradeRunner(adapter, onChange = () => {}) {
  let state = { busy: false, locked: false, plan: null, message: 'Run a dry run to preview the demo skill.', log: [] };
  let job = null;

  function update(patch) {
    if (patch.message) patch.log = [...state.log, patch.message].slice(-30);
    state = { ...state, ...patch };
    onChange(state);
  }

  async function dryRun() {
    if (job || state.locked) return;
    const current = new AbortController();
    job = current;
    update({ busy: true, plan: null, message: 'Checking the demo skill and cost…' });
    try {
      const result = previewUpgrade(await adapter.readSkill(current.signal));
      current.signal.throwIfAborted();
      update(result.ok
        ? { plan: result.plan, message: `Dry run: ${result.plan.name} ${result.plan.level} → ${result.plan.nextLevel} for ${result.plan.copperCost} đồng. Nothing spent.` }
        : { message: result.reason });
    } catch {
      update({ message: current.signal.aborted ? 'Stopped. Nothing sent.' : 'Could not read the skill. Nothing sent.' });
    } finally {
      job = null;
      update({ busy: false });
    }
  }

  async function approveOnce() {
    if (job || state.locked || !state.plan) return;
    const plan = state.plan;
    const current = new AbortController();
    let submitted = false;
    job = current;
    update({ busy: true, plan: null, message: 'Rechecking the approved target and cost…' });
    try {
      const fresh = previewUpgrade(await adapter.readSkill(current.signal));
      current.signal.throwIfAborted();
      if (!samePreview(plan, fresh)) {
        update({ message: fresh.ok ? 'The preview changed. Run a new dry run.' : fresh.reason });
        return;
      }
      submitted = true;
      await adapter.submitUpgrade({ skillId: plan.skillId, useItem: false, signal: current.signal });
      current.signal.throwIfAborted();
      const after = await adapter.readSkill(current.signal);
      current.signal.throwIfAborted();
      if (!verifyUpgrade(plan, after)) {
        update({ locked: true, message: 'Upgrade not verified. Reload the demo to reset; no retry was sent.' });
        return;
      }
      update({ message: `Verified: ${plan.name} reached level ${plan.nextLevel}. Spent ${plan.copperCost} đồng.` });
    } catch {
      update(submitted
        ? { locked: true, message: 'Submission outcome unknown. Reload the demo to reset; no retry was sent.' }
        : { message: current.signal.aborted ? 'Stopped. Nothing sent.' : 'Could not recheck the skill. Nothing sent.' });
    } finally {
      job = null;
      update({ busy: false });
    }
  }

  function takeOver() {
    job?.abort();
    update({ plan: null, message: job ? 'Stopping. An action already submitted cannot be undone.' : 'Stopped. No upgrade is approved.' });
  }

  return { getState: () => state, dryRun, approveOnce, takeOver };
}
