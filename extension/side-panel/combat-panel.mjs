import { createCombatAdapter } from '../game/combat-adapter.mjs';
import { createCombatRun } from '../runner/combat-run.mjs';

export function mountCombatPanel({ document, window, api, skillBusy, onChange }) {
  const start = document.getElementById('start-training');
  const stop = document.getElementById('stop-training');
  const targetMode = document.getElementById('training-target-mode');
  const targetNote = document.getElementById('training-target-note');
  const status = document.getElementById('training-status');
  const badge = document.getElementById('training-state');
  const count = document.getElementById('training-count');
  const format = new Intl.NumberFormat('vi-VN');
  const runner = createCombatRun(createCombatAdapter(api), render);
  const busy = () => runner.getState().phase !== 'off';
  function sync() {
    start.disabled = targetMode.disabled = busy() || skillBusy();
    targetNote.hidden = targetMode.value !== 'all';
    if (targetNote.hidden) targetMode.removeAttribute('aria-describedby');
    else targetMode.setAttribute('aria-describedby', targetNote.id);
  }
  function render({ phase, message, casts }) {
    const focused = document.activeElement;
    badge.textContent = { starting: 'Starting', on: 'On', stopping: 'Stopping', off: 'Off' }[phase];
    badge.dataset.mode = phase === 'on' ? 'on' : 'off';
    if (message !== status.textContent) status.textContent = message;
    count.textContent = format.format(casts);
    start.hidden = busy();
    stop.hidden = !busy();
    stop.disabled = phase === 'stopping';
    sync();
    if ((focused === start && start.hidden) || (focused === stop && (stop.hidden || stop.disabled))) status.focus();
    onChange();
  }
  start.addEventListener('click', event => {
    if (!start.disabled && !start.hidden && event.detail < 2) void runner.start(targetMode.value);
  });
  targetMode.addEventListener('change', sync);
  stop.addEventListener('click', () => void runner.stop());
  window.addEventListener('pagehide', () => void runner.stop());
  sync();
  return { busy, sync };
}
