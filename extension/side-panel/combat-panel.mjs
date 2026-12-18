import { createCombatAdapter } from '../game/combat-adapter.mjs';
import { createCombatRun } from '../runner/combat-run.mjs';
import { createWalkBack } from '../runner/walk-back.mjs';
import { loadTrainingSettings, saveTrainingSettings } from './training-settings.mjs';

// `goBack(home)` walks to where training started, `{ target, spot }`, and resolves with { arrived, message }.
export function mountCombatPanel({ document, window, api, otherBusy, onTrainingSpot, goBack, onChange }) {
  const start = document.getElementById('start-training');
  const stop = document.getElementById('stop-training');
  const settings = document.getElementById('training-settings');
  const summary = document.getElementById('training-summary');
  const targetMode = document.getElementById('training-target-mode');
  const targetNote = document.getElementById('training-target-note');
  const wholeMap = document.getElementById('training-whole-map');
  const rangeRow = document.getElementById('training-range-row');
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
  const walkBack = document.getElementById('training-walk-back');
  const lootToggle = document.getElementById('training-loot');
  const lootFilters = document.getElementById('training-loot-filters');
  const lootOptions = [...lootFilters.querySelectorAll('.loot-options input[type=checkbox]')];
  const lootNote = document.getElementById('training-loot-note');
  const equipFilters = document.getElementById('training-equip-filters');
  const lootLevel = document.getElementById('training-loot-level');
  const lootQuality = document.getElementById('training-loot-quality');
  const lootSect = document.getElementById('training-loot-sect');
  const status = document.getElementById('training-status');
  const statsList = document.getElementById('training-stats');
  const statTime = document.getElementById('training-stat-time');
  const statCopper = document.getElementById('training-stat-copper');
  const statExp = document.getElementById('training-stat-exp');
  const log = document.getElementById('training-log');
  const logList = document.getElementById('training-events');
  const latest = document.getElementById('training-latest');
  const noteCount = document.getElementById('training-note-count');
  const badge = document.getElementById('training-state');
  const storage = api.storage.local;
  let loaded = false;
  // The session the player started: its settings, whether to walk back after a death, and where it started.
  // Sessions started again after walking back keep that first spot, so it doesn't drift.
  let chain = null;
  let resuming = false;
  const walkBacks = createWalkBack({ goBack, resume });
  const runner = createCombatRun(createCombatAdapter(api), render, (result, target) => {
    if (resuming || !result.spot || !chain) return;
    chain.home = { target, spot: result.spot };
    onTrainingSpot(target, result.spot);
  }, ended);
  const busy = () => runner.getState().phase !== 'off';
  const categories = () => lootOptions.filter(option => option.checked).map(option => option.value);
  // Tinh Anh and one-shot farming are about monsters, which Chỉ đánh người chơi never targets.
  const fightsMonsters = () => targetMode.value !== 'playersOnly';
  function readSettings() {
    return {
      targetMode: targetMode.value, wholeMap: wholeMap.checked, range: Number(range.value), playerRange: Number(playerRange.value),
      oneShot: oneShot.checked, elites: elites.checked, jumpToPlayers: jumpToPlayers.checked, spare: spare.value,
      revive: revive.checked, walkBack: walkBack.checked,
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
    wholeMap.checked = saved.wholeMap;
    range.value = saved.range;
    playerRange.value = saved.playerRange;
    oneShot.checked = saved.oneShot;
    elites.checked = saved.elites;
    jumpToPlayers.checked = saved.jumpToPlayers;
    spare.value = saved.spare;
    revive.checked = saved.revive;
    walkBack.checked = saved.walkBack;
    lootToggle.checked = saved.loot.enabled;
    for (const option of lootOptions) option.checked = saved.loot.categories.includes(option.value);
    lootLevel.value = saved.loot.minLevel;
    lootQuality.value = saved.loot.minQuality;
    lootSect.checked = saved.loot.ownSect;
    lootQuality.dispatchEvent(new Event('change', { bubbles: true }));
  }
  // Only what is on, so a saved setting that spends items or can hit players is never out of sight.
  function renderSummary() {
    const hitsPlayers = targetMode.value !== 'monsters';
    const rows = [
      ['Target', [
        [targetMode.selectedOptions[0].textContent, 'vi', hitsPlayers],
        hitsPlayers && spare.value !== 'none' && [spare.selectedOptions[0].textContent, 'vi'],
        hitsPlayers && jumpToPlayers.checked && ['Nhảy', 'vi'],
      ]],
      ['Range', wholeMap.checked ? [['whole map', 'en']] : [
        [`${range.value || '?'} tiles`, 'en'],
        targetMode.value === 'players' && [`players ${playerRange.value || '?'}`, 'en'],
      ]],
      ['Also', [
        fightsMonsters() && elites.checked && ['Tinh Anh', 'vi'],
        fightsMonsters() && oneShot.checked && ['One-shot', 'en'],
        lootToggle.checked && ['Nhặt đồ', 'vi', !categories().length],
        revive.checked && ['Hồi sinh', 'vi', true],
        walkBack.checked && ['Quay lại', 'vi'],
      ]],
    ];
    summary.replaceChildren(...rows.flatMap(([label, items]) => {
      const parts = items.filter(Boolean);
      if (!parts.length) return [];
      const key = document.createElement('span');
      key.className = 'sum-key';
      key.textContent = label;
      const value = document.createElement('span');
      value.className = 'summary-parts';
      value.append(...parts.map(([text, lang, strong]) => {
        const part = document.createElement('span');
        part.textContent = text;
        part.lang = lang;
        if (strong) part.className = 'strong';
        return part;
      }));
      return [key, value];
    }));
  }
  function sync() {
    const locked = busy() || otherBusy();
    const selected = categories();
    equipFilters.disabled = !selected.includes('equip');
    lootFilters.hidden = !lootToggle.checked || busy();
    lootFilters.disabled = lootFilters.hidden || locked;
    lootNote.hidden = selected.length > 0;
    revive.disabled = walkBack.disabled = lootToggle.disabled = targetMode.disabled = wholeMap.disabled = range.disabled = playerRange.disabled = locked;
    oneShot.disabled = elites.disabled = jumpToPlayers.disabled = spare.disabled = locked;
    rangeRow.hidden = wholeMap.checked;
    playerRow.hidden = wholeMap.checked || targetMode.value !== 'players';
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
  function render({ phase, message, events, stats }) {
    const focused = document.activeElement;
    badge.textContent = { starting: 'Starting', on: 'On', stopping: 'Stopping', off: 'Off' }[phase];
    badge.dataset.mode = phase === 'on' ? 'on' : 'off';
    // Start and Stop already say On and Off.
    badge.hidden = phase === 'on' || phase === 'off';
    if (message !== status.textContent) status.textContent = message;
    // A running session speaks through its log. The status line is for why it stopped or can't start.
    status.hidden = phase === 'starting' || phase === 'on';
    renderEvents(events ?? []);
    renderStats(stats);
    start.hidden = busy();
    stop.hidden = !busy();
    stop.disabled = phase === 'stopping';
    sync();
    if ((focused === start && start.hidden) || (focused === stop && (stop.hidden || stop.disabled))) (status.hidden ? stop : status).focus();
    onChange();
  }
  // Hidden until something besides the start and end of a session is noted, then headed by the
  // newest note. Inside, newest first, so the reason a session ended sits at the top.
  function renderEvents(events) {
    const notes = events.filter(event => !event.session);
    log.hidden = !notes.length;
    if (log.hidden) log.open = false;
    const newest = notes.at(-1);
    latest.textContent = newest ? eventText(newest) : '';
    noteCount.textContent = notes.length === 1 ? '1 note' : `${notes.length} notes`;
    logList.replaceChildren(...events.toReversed().map(({ at, text, count }) => {
      const item = document.createElement('li');
      const time = document.createElement('time');
      const when = new Date(at);
      time.dateTime = when.toISOString();
      time.textContent = when.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      const line = document.createElement('span');
      line.textContent = eventText({ text, count });
      item.append(time, line);
      return item;
    }));
  }
  // Totals with per-hour rates. Đồng is the net change, and EXP is a percentage of a level.
  const copper = new Intl.NumberFormat('en', { notation: 'compact', maximumSignificantDigits: 3, signDisplay: 'exceptZero' });
  const percent = new Intl.NumberFormat('en', { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  function renderStats(stats) {
    statsList.hidden = !stats;
    if (!stats) return;
    const seconds = Math.floor(stats.ms / 1000);
    const hours = Math.floor(seconds / 3600);
    const minutes = String(Math.floor(seconds / 60) % 60);
    statTime.textContent = `${hours ? `${hours}:${minutes.padStart(2, '0')}` : minutes}:${String(seconds % 60).padStart(2, '0')}`;
    // Rates swing too much in the first minute to read.
    const show = (cell, value, format) => {
      const rate = document.createElement('small');
      if (value !== null && stats.ms >= 60_000) rate.textContent = `${format(value * 3_600_000 / stats.ms)}/h`;
      cell.replaceChildren(value === null ? 'n/a' : format(value), rate);
    };
    show(statCopper, stats.copper, value => copper.format(value));
    show(statExp, stats.exp, value => `${percent.format(value)}%`);
  }
  const eventText = ({ text, count }) => count > 1 ? `${text} (×${count})` : text;
  function changed() {
    sync();
    // An invalid number is still being typed; the next valid edit saves everything. A player range
    // below a raised training range still saves, and Start asks for a larger one.
    const playerRangeTyped = playerRange.validity.valid || playerRange.validity.rangeUnderflow;
    if (loaded && range.validity.valid && playerRangeTyped && lootLevel.validity.valid) void saveTrainingSettings(storage, readSettings()).catch(() => {});
  }
  start.addEventListener('click', event => {
    if (start.disabled || start.hidden || event.detail >= 2) return;
    const invalid = [!wholeMap.checked && range, !wholeMap.checked && targetMode.value === 'players' && playerRange,
      lootToggle.checked && !equipFilters.disabled && lootLevel]
      .find(input => input && !input.checkValidity());
    if (invalid) {
      settings.open = true;
      invalid.reportValidity();
      return;
    }
    settings.open = false;
    const session = {
      targetMode: targetMode.value, loot: lootSettings(), wholeMap: wholeMap.checked,
      range: Number(range.value), playerRange: Number(playerRange.value),
      revive: revive.checked, townOnDeath: walkBack.checked,
      oneShot: fightsMonsters() && oneShot.checked, elites: elites.checked, jumpToPlayers: jumpToPlayers.checked,
      spare: spare.value,
    };
    chain = { settings: session, walkBack: walkBack.checked, home: null };
    walkBacks.reset();
    void runner.start(session);
  });
  // A session that a death ended in town walks back and trains again, if the player chose that when starting.
  async function ended(result) {
    const { walkBack: wanted, home, settings: session } = chain ?? {};
    if (!result.sentToTown || !wanted || !home) return;
    const died = status.textContent;
    status.textContent = `${died} Walking back to the training spot…`;
    const note = await walkBacks.afterDeath(home, session);
    if (note) status.textContent = `${died} ${note}`;
  }
  async function resume(session) {
    if (busy() || otherBusy()) return 'Another routine is running, so training did not start again.';
    resuming = true;
    try {
      await runner.start(session, { patient: true });
    } finally {
      resuming = false;
    }
  }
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
