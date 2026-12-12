import { createDemoAdapter } from '../game/demo-adapter.mjs';
import { createUpgradeRunner } from '../runner/upgrade-runner.mjs';

export function mountDemoPanel(document, clipboard) {
  const byId = id => document.getElementById(id);
  const dryRun = byId('dry-run');
  const approve = byId('approve');
  const stop = byId('stop');
  const reset = byId('reset');
  const copy = byId('copy');
  let runner;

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
      await clipboard.writeText(runner.getState().log.join('\n'));
      byId('copy-status').textContent = 'Copied.';
    } catch {
      byId('copy-status').textContent = 'Could not copy. You can select the log text manually.';
    }
  });
}
