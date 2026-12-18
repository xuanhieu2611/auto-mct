import { createCombatAdapter } from '../game/combat-adapter.mjs';
import { createCombatRun } from '../runner/combat-run.mjs';
import { createWalkBack } from '../runner/walk-back.mjs';
import { loadTrainingSettings, saveTrainingSettings } from './training-settings.mjs';

// `goBack(home)` walks to where training started, `{ target, spot }`, and resolves with { arrived, message }.
// `onLootChanged` hears of any settings change, since Phó bản shows the Nhặt đồ settings.
export function mountCombatPanel({ document, window, api, clipboard, otherBusy, onTrainingSpot, goBack, onChange, onLootChanged }) {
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
  const copyLog = document.getElementById('copy-training-log');
  const copyStatus = document.getElementById('copy-training-status');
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
  // What Phó bản picks up, in a few words.
  function lootLabel() {
    if (!lootToggle.checked) return 'Tắt';
    const names = lootOptions.filter(option => option.checked).map(option => option.nextElementSibling.textContent);
    if (!names.length) return 'Chưa chọn loại vật phẩm';
    return names.length === lootOptions.length ? 'Mọi loại vật phẩm' : names.join(', ');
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
  // Each row is [label, parts], and each part [text, strong].
  function summaryRows() {
    const hitsPlayers = targetMode.value !== 'monsters';
    const rows = [
      ['Mục tiêu', [
        [targetMode.selectedOptions[0].textContent, hitsPlayers],
        hitsPlayers && spare.value !== 'none' && [spare.selectedOptions[0].textContent],
        hitsPlayers && jumpToPlayers.checked && ['Nhảy'],
      ]],
      ['Phạm vi', wholeMap.checked ? [['Toàn bản đồ']] : [
        [`${range.value || '?'} ô`],
        targetMode.value === 'players' && [`người chơi ${playerRange.value || '?'} ô`],
      ]],
      ['Thêm', [
        fightsMonsters() && elites.checked && ['Tinh Anh'],
        fightsMonsters() && oneShot.checked && ['Một chiêu'],
        lootToggle.checked && ['Nhặt đồ', !categories().length],
        revive.checked && ['Hồi sinh', true],
        walkBack.checked && ['Quay lại'],
      ]],
    ];
    return rows.map(([label, items]) => [label, items.filter(Boolean)]).filter(([, parts]) => parts.length);
  }
  function renderSummary() {
    summary.replaceChildren(...summaryRows().flatMap(([label, parts]) => {
      const key = document.createElement('span');
      key.className = 'sum-key';
      key.textContent = label;
      const value = document.createElement('span');
      value.className = 'summary-parts';
      value.append(...parts.map(([text, strong]) => {
        const part = document.createElement('span');
        part.textContent = text;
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
    onLootChanged?.();
  }
  function render({ phase, message, events, stats }) {
    const focused = document.activeElement;
    badge.textContent = { starting: 'Đang khởi động', on: 'Đang chạy', stopping: 'Đang dừng', off: 'Tắt' }[phase];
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
    noteCount.textContent = `${notes.length} ghi chú`;
    shownEvents = events;
    logList.replaceChildren(...events.toReversed().map(({ at, text, count }) => {
      const item = document.createElement('li');
      const time = document.createElement('time');
      const when = new Date(at);
      time.dateTime = when.toISOString();
      time.textContent = clock(when);
      const line = document.createElement('span');
      line.textContent = eventText({ text, count });
      item.append(time, line);
      return item;
    }));
  }
  // Totals with per-hour rates. Đồng is the net change, and EXP is a percentage of a level.
  const copper = new Intl.NumberFormat('vi', { notation: 'compact', maximumSignificantDigits: 3, signDisplay: 'exceptZero' });
  const percent = new Intl.NumberFormat('vi', { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' });
  const clock = when => when.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
  let shownEvents = [];
  let shownStats = null;
  function duration(ms) {
    const seconds = Math.floor(ms / 1000);
    const hours = Math.floor(seconds / 3600);
    const minutes = String(Math.floor(seconds / 60) % 60);
    return `${hours ? `${hours}:${minutes.padStart(2, '0')}` : minutes}:${String(seconds % 60).padStart(2, '0')}`;
  }
  // Rates swing too much in the first minute to read.
  const rated = (stats, value, format) => ({
    total: value === null ? 'không rõ' : format(value),
    rate: value !== null && stats.ms >= 60_000 ? `${format(value * 3_600_000 / stats.ms)}/giờ` : '',
  });
  const copperText = stats => rated(stats, stats.copper, value => copper.format(value));
  const expText = stats => rated(stats, stats.exp, value => `${percent.format(value)}%`);
  function renderStats(stats) {
    shownStats = stats;
    statsList.hidden = !stats;
    if (!stats) return;
    statTime.textContent = duration(stats.ms);
    const show = (cell, { total, rate }) => {
      const small = document.createElement('small');
      small.textContent = rate;
      cell.replaceChildren(total, small);
    };
    show(statCopper, copperText(stats));
    show(statExp, expText(stats));
  }
  const eventText = ({ text, count }) => count > 1 ? `${text} (×${count})` : text;
  // Plain text a player can paste into a message to report a problem: the version, settings, metrics,
  // and every note, oldest first.
  function logReport() {
    const version = api.runtime?.getManifest?.().version;
    const lines = [
      [`Auto MCT${version ? ` ${version}` : ''}`, api.host ? 'ứng dụng' : 'tiện ích Chrome', new Date().toLocaleString('vi-VN', { hour12: false })].join(' · '),
      ...summaryRows().map(([label, parts]) => `${label}: ${parts.map(([text]) => text).join(', ')}`),
    ];
    if (shownStats) {
      const both = ({ total, rate }) => rate ? `${total} (${rate})` : total;
      lines.push(`Thời gian ${duration(shownStats.ms)} · Đồng ${both(copperText(shownStats))} · EXP ${both(expText(shownStats))}`);
    }
    if (status.textContent) lines.push(`Trạng thái: ${status.textContent}`);
    lines.push('', ...shownEvents.map(event => `${clock(new Date(event.at))}  ${eventText(event)}`));
    return lines.join('\n');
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
    void runner.start(session);
  });
  // A session that a death ended in town walks back and trains again, if the player chose that when starting.
  async function ended(result) {
    const { walkBack: wanted, home, settings: session } = chain ?? {};
    if (!result.sentToTown || !wanted || !home) return;
    const died = status.textContent;
    status.textContent = `${died} Đang đi về chỗ luyện…`;
    const note = await walkBacks.afterDeath(home, session);
    if (note) status.textContent = `${died} ${note}`;
  }
  async function resume(session) {
    if (busy() || otherBusy()) return 'Một chức năng khác đang chạy, nên Tự Đánh không chạy lại.';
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
  copyLog.addEventListener('click', async () => {
    try {
      await clipboard.writeText(logReport());
      copyStatus.textContent = 'Đã sao chép.';
    } catch {
      copyStatus.textContent = 'Không sao chép được. Bạn có thể bôi đen và sao chép nhật ký bằng tay.';
    }
  });
  window.addEventListener('pagehide', () => void runner.stop());
  sync();
  void loadTrainingSettings(storage).then(saved => {
    applySettings(saved);
    loaded = true;
    sync();
    // Loot with no item type can't start, and the reason is inside the settings.
    if (lootToggle.checked && !categories().length) settings.open = true;
  });
  return { busy, sync, loot: sharedLoot, lootLabel };
}
