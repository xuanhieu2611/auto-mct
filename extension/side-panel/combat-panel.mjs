import { createCombatAdapter } from '../game/combat-adapter.mjs';
import { createCombatRun } from '../runner/combat-run.mjs';
import { loadTrainingSettings, saveTrainingSettings } from './training-settings.mjs';

export function mountCombatPanel({ document, window, api, otherBusy, onTrainingSpot, onChange }) {
  const start = document.getElementById('start-training');
  const stop = document.getElementById('stop-training');
  const settings = document.getElementById('training-settings');
  const summary = document.getElementById('training-summary');
  const targetMode = document.getElementById('training-target-mode');
  const targetNote = document.getElementById('training-target-note');
  const range = document.getElementById('training-range');
  const playerRow = document.getElementById('training-player-range-row');
  const playerRange = document.getElementById('training-player-range');
  const oneShotRow = document.getElementById('training-one-shot-row');
  const oneShot = document.getElementById('training-one-shot');
  const elitesRow = document.getElementById('training-elites-row');
  const elites = document.getElementById('training-elites');
  const jumpRow = document.getElementById('training-jump-row');
  const jumpToPlayers = document.getElementById('training-jump');
  const spareRow = document.getElementById('training-spare-row');
  const spare = document.getElementById('training-spare');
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
  const log = document.getElementById('training-log');
  const logList = document.getElementById('training-events');
  const badge = document.getElementById('training-state');
  const storage = api.storage.local;
  let loaded = false;
  const runner = createCombatRun(createCombatAdapter(api), render,
    (result, target) => { if (result.spot) onTrainingSpot(target, result.spot); });
  const busy = () => runner.getState().phase !== 'off';
  const categories = () => lootOptions.filter(option => option.checked).map(option => option.value);
  // Tinh Anh and one-shot farming are about monsters, which Chỉ đánh người chơi never targets.
  const fightsMonsters = () => targetMode.value !== 'playersOnly';
  function readSettings() {
    return {
      targetMode: targetMode.value, range: Number(range.value), playerRange: Number(playerRange.value),
      oneShot: oneShot.checked, elites: elites.checked, jumpToPlayers: jumpToPlayers.checked, spare: spare.value,
      revive: revive.checked,
      loot: {
        enabled: lootToggle.checked, categories: categories(), minLevel: Number(lootLevel.value),
        minQuality: Number(lootQuality.value), ownSect: lootSect.checked,
      },
    };
  }
  // The pickup filter for a session, or null with Nhặt đồ off. Phó bản uses it too.
  function lootSettings() {
    if (!lootToggle.checked) return null;
    return {
      categories: categories(),
      minLevel: equipFilters.disabled ? 0 : Number(lootLevel.value),
      minQuality: equipFilters.disabled ? 0 : Number(lootQuality.value),
      ownSect: !equipFilters.disabled && lootSect.checked,
    };
  }
  // Like lootSettings, but undefined until saved settings load or while Nhặt đồ can't start.
  function sharedLoot() {
    if (!loaded || (lootToggle.checked && (!categories().length
      || (!equipFilters.disabled && !lootLevel.checkValidity())))) return undefined;
    return lootSettings();
  }
  function applySettings(saved) {
    targetMode.value = saved.targetMode;
    range.value = saved.range;
    playerRange.value = saved.playerRange;
    oneShot.checked = saved.oneShot;
    elites.checked = saved.elites;
    jumpToPlayers.checked = saved.jumpToPlayers;
    spare.value = saved.spare;
    revive.checked = saved.revive;
    lootToggle.checked = saved.loot.enabled;
    for (const option of lootOptions) option.checked = saved.loot.categories.includes(option.value);
    lootLevel.value = saved.loot.minLevel;
    lootQuality.value = saved.loot.minQuality;
    lootSect.checked = saved.loot.ownSect;
    lootQuality.dispatchEvent(new Event('change', { bubbles: true }));
  }
  // Only what is on, so a saved setting that spends items or can hit players is never out of sight.
  function renderSummary() {
    const parts = [
      [targetMode.selectedOptions[0].textContent, 'vi', targetMode.value !== 'monsters'],
      [`${range.value || '?'} tiles`, 'en'],
      targetMode.value === 'players' && [`Players ${playerRange.value || '?'} tiles`, 'en'],
      targetMode.value !== 'monsters' && spare.value !== 'none' && [spare.selectedOptions[0].textContent, 'vi'],
      targetMode.value !== 'monsters' && jumpToPlayers.checked && ['Nhảy', 'vi'],
      fightsMonsters() && elites.checked && ['Tinh Anh', 'vi'],
      fightsMonsters() && oneShot.checked && ['One-shot', 'en'],
      lootToggle.checked && ['Nhặt đồ', 'vi', !categories().length],
      revive.checked && ['Hồi sinh', 'vi', true],
    ].filter(Boolean);
    summary.replaceChildren(...parts.map(([text, lang, strong]) => {
      const part = document.createElement('span');
      part.textContent = text;
      part.lang = lang;
      if (strong) part.className = 'strong';
      return part;
    }));
  }
  function sync() {
    const locked = busy() || otherBusy();
    const selected = categories();
    equipFilters.disabled = !selected.includes('equip');
    lootFilters.hidden = !lootToggle.checked || busy();
    lootFilters.disabled = lootFilters.hidden || locked;
    lootNote.hidden = selected.length > 0;
    revive.disabled = lootToggle.disabled = targetMode.disabled = range.disabled = playerRange.disabled = locked;
    oneShot.disabled = elites.disabled = jumpToPlayers.disabled = spare.disabled = locked;
    playerRow.hidden = targetMode.value !== 'players';
    jumpRow.hidden = spareRow.hidden = targetMode.value === 'monsters';
    elitesRow.hidden = oneShotRow.hidden = !fightsMonsters();
    playerRange.min = range.validity.valid ? range.value : 1;
    start.disabled = locked || !loaded || (lootToggle.checked && !selected.length);
    const note = targetMode.selectedOptions[0].dataset.note;
    targetNote.textContent = note ?? '';
    targetNote.hidden = !note;
    if (targetNote.hidden) targetMode.removeAttribute('aria-describedby');
    else targetMode.setAttribute('aria-describedby', targetNote.id);
    renderSummary();
  }
  function render({ phase, message, events }) {
    const focused = document.activeElement;
    badge.textContent = { starting: 'Starting', on: 'On', stopping: 'Stopping', off: 'Off' }[phase];
    badge.dataset.mode = phase === 'on' ? 'on' : 'off';
    if (message !== status.textContent) status.textContent = message;
    renderEvents(events ?? []);
    start.hidden = busy();
    stop.hidden = !busy();
    stop.disabled = phase === 'stopping';
    sync();
    if ((focused === start && start.hidden) || (focused === stop && (stop.hidden || stop.disabled))) status.focus();
    onChange();
  }
  // Newest first, so the reason a session ended sits at the top.
  function renderEvents(events) {
    log.hidden = !events.length;
    logList.replaceChildren(...events.toReversed().map(({ at, text, count }) => {
      const item = document.createElement('li');
      const time = document.createElement('time');
      const when = new Date(at);
      time.dateTime = when.toISOString();
      time.textContent = when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const line = document.createElement('span');
      line.textContent = count > 1 ? `${text} (×${count})` : text;
      item.append(time, line);
      return item;
    }));
  }
  function changed() {
    sync();
    // An invalid number is still being typed; the next valid edit saves everything. A player range
    // below a raised training range still saves, and Start asks for a larger one.
    const playerRangeTyped = playerRange.validity.valid || playerRange.validity.rangeUnderflow;
    if (loaded && range.validity.valid && playerRangeTyped && lootLevel.validity.valid) void saveTrainingSettings(storage, readSettings()).catch(() => {});
  }
  start.addEventListener('click', event => {
    if (start.disabled || start.hidden || event.detail >= 2) return;
    const invalid = [range, targetMode.value === 'players' && playerRange,
      lootToggle.checked && !equipFilters.disabled && lootLevel]
      .find(input => input && !input.checkValidity());
    if (invalid) {
      settings.open = true;
      invalid.reportValidity();
      return;
    }
    settings.open = false;
    void runner.start({
      targetMode: targetMode.value, loot: lootSettings(), range: Number(range.value), playerRange: Number(playerRange.value),
      revive: revive.checked,
      oneShot: fightsMonsters() && oneShot.checked, elites: elites.checked, jumpToPlayers: jumpToPlayers.checked,
      spare: spare.value,
    });
  });
  settings.addEventListener('change', changed);
  settings.addEventListener('input', changed);
  stop.addEventListener('click', () => void runner.stop());
  window.addEventListener('pagehide', () => void runner.stop());
  sync();
  void loadTrainingSettings(storage).then(saved => {
    applySettings(saved);
    loaded = true;
    sync();
    // Loot with no item type can't start, and the reason is inside the settings.
    if (lootToggle.checked && !categories().length) settings.open = true;
  });
  return { busy, sync, loot: sharedLoot };
}
