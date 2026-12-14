import { createCombatAdapter } from '../game/combat-adapter.mjs';
import { createCombatRun } from '../runner/combat-run.mjs';

export function mountCombatPanel({ document, window, api, otherBusy, onTrainingSpot, onChange }) {
  const start = document.getElementById('start-training');
  const stop = document.getElementById('stop-training');
  const targetMode = document.getElementById('training-target-mode');
  const targetNote = document.getElementById('training-target-note');
  const range = document.getElementById('training-range');
  const oneShot = document.getElementById('training-one-shot');
  const revive = document.getElementById('training-revive');
  const lootToggle = document.getElementById('training-loot');
  const lootFilters = document.getElementById('training-loot-filters');
  const lootOptions = [...lootFilters.querySelectorAll('.loot-options input[type=checkbox]')];
  const lootNote = document.getElementById('training-loot-note');
  const equipFilters = document.getElementById('training-equip-filters');
  const lootLevel = document.getElementById('training-loot-level');
  const lootQuality = document.getElementById('training-loot-quality');
  const lootSect = document.getElementById('training-loot-sect');
  const status = document.getElementById('training-status');
  const badge = document.getElementById('training-state');
  const count = document.getElementById('training-count');
  const format = new Intl.NumberFormat('vi-VN');
  const runner = createCombatRun(createCombatAdapter(api), render,
    (result, target) => { if (result.spot) onTrainingSpot(target, result.spot); });
  const busy = () => runner.getState().phase !== 'off';
  const categories = () => lootOptions.filter(option => option.checked).map(option => option.value);
  function sync() {
    const locked = busy() || otherBusy();
    const selected = categories();
    equipFilters.disabled = !selected.includes('equip');
    lootFilters.hidden = !lootToggle.checked || busy();
    lootFilters.disabled = lootFilters.hidden || locked;
    lootNote.hidden = selected.length > 0;
    revive.disabled = lootToggle.disabled = targetMode.disabled = range.disabled = oneShot.disabled = locked;
    start.disabled = locked || (lootToggle.checked && !selected.length);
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
    if (start.disabled || start.hidden || event.detail >= 2 || !range.reportValidity()) return;
    let loot = null;
    if (lootToggle.checked) {
      if (!equipFilters.disabled && !lootLevel.reportValidity()) return;
      loot = {
        categories: categories(),
        minLevel: equipFilters.disabled ? 0 : Number(lootLevel.value),
        minQuality: equipFilters.disabled ? 0 : Number(lootQuality.value),
        ownSect: !equipFilters.disabled && lootSect.checked,
      };
    }
    void runner.start({
      targetMode: targetMode.value, loot, range: Number(range.value), revive: revive.checked,
      oneShot: oneShot.checked,
    });
  });
  targetMode.addEventListener('change', sync);
  lootToggle.addEventListener('change', sync);
  lootFilters.addEventListener('change', sync);
  stop.addEventListener('click', () => void runner.stop());
  window.addEventListener('pagehide', () => void runner.stop());
  sync();
  return { busy, sync };
}
