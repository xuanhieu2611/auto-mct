import { sameSpot } from '../routines/outings.mjs';
import { spotLabel } from '../routines/travel.mjs';
import {
  mountCombatLog, renderSectionSummary, reportHeading, setHidden, setText, summaryLines,
} from './combat-view.mjs';
import { showHolder } from './ui.mjs';
import { mountWalkTest } from './walk-test.mjs';
import { DEFAULT_TRAINING_SETTINGS, MAX_POTIONS, MAX_SPOTS, formatInterceptNames, spareNames, trainingStartSettings } from './training-settings.mjs';

// Shows a training session (runner/training-session.mjs) and passes the player's actions to it.
// `otherBusy` says a routine outside the session controls the character, and `holder` names it, or the one running.
// `onLootChanged` hears of any settings change, since Phó bản shows the Nhặt đồ settings.
// `reveal(element)` brings a control into view wherever it sits, in Luyện or in a Cài đặt section.
// The controls sit on Luyện, as quick choices (#training-quick) and the Người chơi box (#training-players), and in Cài
// đặt's Luyện group (#settings-train), which says while Tự Đánh runs that its controls are locked. While it runs, Luyện
// hides the quick choices and the Người chơi box, and its live box (#training-live) shows the run.
// `show(session, api)` shows another account's session in the same controls, as if they had just mounted for it.
// Status updates change only what they change on screen: stats in place, and log rows only while the log is open.
export function mountCombatPanel({
  document, api, session, clipboard, otherBusy, holder = () => null, onChange, onLootChanged, reveal = () => {},
}) {
  const start = document.getElementById('start-training');
  const stop = document.getElementById('stop-training');
  const dockNote = document.getElementById('training-dock-note');
  const quick = document.getElementById('training-quick');
  const players = document.getElementById('training-players');
  const live = document.getElementById('training-live');
  const appliedNote = document.getElementById('training-applied-note');
  const settingsGroup = document.getElementById('settings-train');
  const settingsAreas = [quick, players, settingsGroup];
  const targetMode = document.getElementById('training-target-mode');
  const interceptName = document.getElementById('training-intercept-name');
  const targetNote = document.getElementById('training-target-note');
  const wholeMap = document.getElementById('training-whole-map');
  const rangeRow = document.getElementById('training-range-row');
  const range = document.getElementById('training-range');
  const playerRow = document.getElementById('training-player-range-row');
  const playerRange = document.getElementById('training-player-range');
  const oneShot = document.getElementById('training-one-shot');
  const oneShotWalk = document.getElementById('training-one-shot-walk');
  const elites = document.getElementById('training-elites');
  const tenthKill = document.getElementById('training-tenth-kill');
  const jumpRow = document.getElementById('training-jump-row');
  const jumpToPlayers = document.getElementById('training-jump');
  const pkJumpStyleRow = document.getElementById('training-pk-jump-style-row');
  const pkJumpStyle = document.getElementById('training-pk-jump-style');
  const spareRow = document.getElementById('training-spare-row');
  const spareOptions = [...document.getElementById('training-spare').querySelectorAll('input')];
  const spareNamesInput = document.getElementById('training-spare-names');
  const revive = document.getElementById('training-revive');
  const walkBack = document.getElementById('training-walk-back');
  const repair = document.getElementById('training-repair');
  const repairStone = document.getElementById('training-repair-stone');
  const expPill = document.getElementById('training-exp-pill');
  const bossHunt = document.getElementById('training-boss-hunt');
  const bossList = document.getElementById('training-boss-list');
  const refreshBosses = document.getElementById('training-refresh-bosses');
  const bossStatus = document.getElementById('training-boss-status');
  const bossPicker = document.getElementById('training-boss-picker');
  const socBau = document.getElementById('training-soc-bau');
  let shownBosses;
  let bossOptions = [];
  const selectedBosses = () => bossOptions.filter(option => option.checked).map(option => option.value);
  function renderBosses(catalog, names) {
    shownBosses = catalog;
    const rows = [...catalog, ...names.filter(name => !catalog.some(row => row.name === name)).map(name => ({ name }))];
    bossOptions = [];
    bossList.replaceChildren(...rows.map(({ name, level, map }) => {
      const label = document.createElement('label');
      label.className = 'check';
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = name;
      input.checked = names.includes(name);
      bossOptions.push(input);
      const text = document.createElement('span');
      text.textContent = [name, level && `Cấp ${level}`, map].filter(Boolean).join(' · ');
      label.append(input, text);
      return label;
    }));
    bossList.hidden = rows.length === 0;
  }
  const spotRotation = document.getElementById('training-spot-rotation');
  const spotList = document.getElementById('training-spots');
  const addSpot = document.getElementById('training-add-spot');
  const spotStatus = document.getElementById('training-add-spot-status');
  let spots = [];
  let removeSpots = [];
  let readingSpot = null;
  const potions = document.getElementById('training-potions');
  const potionEditor = document.getElementById('training-potion-editor');
  const potionCap = document.getElementById('training-potion-cap');
  const potionList = document.getElementById('training-potion-list');
  for (const label of ['Thuốc', 'Số lượng']) {
    const heading = document.createElement('span');
    heading.className = 'field-lbl';
    heading.textContent = label;
    potionList.append(heading);
  }
  const potionRows = Array.from({ length: MAX_POTIONS }, (_, index) => {
    const name = document.createElement('input');
    const count = document.createElement('input');
    name.className = count.className = 'input';
    name.type = 'text';
    count.type = 'number';
    count.min = '1';
    count.max = '9999';
    count.step = '1';
    count.inputMode = 'numeric';
    name.setAttribute('aria-label', `Thuốc ${index + 1}`);
    count.setAttribute('aria-label', `Số lượng thuốc ${index + 1}`);
    potionList.append(name, count);
    return { name, count };
  });
  const potionInputs = () => [potionCap, ...potionRows.flatMap(({ name, count }) => name.value.trim() ? [count] : [])];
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
  const log = mountCombatLog({ document, name: 'training', clipboard, describe: reportLines });
  const walkTest = mountWalkTest({ document, onReset: () => session.resetWalkTest() }); // TEMPORARY
  const badge = document.getElementById('training-state');
  let loaded = false;
  let lastSaved = DEFAULT_TRAINING_SETTINGS;
  let shown = null;
  let shownOuting = null;
  let refreshingBosses;
  let detach = () => {};
  const busy = () => session.trainingBusy();
  const categories = () => lootOptions.filter(option => option.checked).map(option => option.value);
  function readSettings() {
    return {
      targetMode: targetMode.value, interceptName: interceptName.value, wholeMap: wholeMap.checked,
      range: Number(range.value), playerRange: Number(playerRange.value),
      oneShot: oneShot.checked, oneShotWalk: oneShotWalk.value, elites: elites.checked, tenthKill: tenthKill.checked, jumpToPlayers: jumpToPlayers.checked,
      pkJumpStyle: pkJumpStyle.value,
      spare: { ...Object.fromEntries(spareOptions.map(option => [option.value, option.checked])), names: spareNames(spareNamesInput.value) },
      revive: revive.checked, walkBack: walkBack.checked, repair: repair.checked, repairStone: repairStone.checked, expPill: expPill.checked,
      spots, spotRotation: spotRotation.checked,
      bossHunt: { enabled: bossHunt.checked, names: selectedBosses() }, socBau: socBau.checked,
      potions: {
        enabled: potions.checked, cap: Number(potionCap.value),
        items: potionRows.map(({ name, count }) => ({ name: name.value, count: Number(count.value) })),
      },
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
    lastSaved = saved;
    targetMode.value = saved.targetMode;
    interceptName.value = saved.interceptName;
    wholeMap.checked = saved.wholeMap;
    range.value = saved.range;
    playerRange.value = saved.playerRange;
    oneShot.checked = saved.oneShot;
    oneShotWalk.value = saved.oneShotWalk;
    elites.checked = saved.elites;
    tenthKill.checked = saved.tenthKill;
    jumpToPlayers.checked = saved.jumpToPlayers;
    pkJumpStyle.value = saved.pkJumpStyle;
    for (const option of spareOptions) option.checked = saved.spare[option.value];
    spareNamesInput.value = saved.spare.names.join(', ');
    revive.checked = saved.revive;
    walkBack.checked = saved.walkBack;
    repair.checked = saved.repair;
    repairStone.checked = saved.repairStone;
    expPill.checked = saved.expPill;
    bossHunt.checked = saved.bossHunt?.enabled === true;
    renderBosses(session.snapshot().bosses ?? [], saved.bossHunt?.names ?? []);
    socBau.checked = saved.socBau === true;
    spotRotation.checked = saved.spotRotation && saved.spots.length >= 2;
    renderSpots(saved.spots);
    potions.checked = saved.potions.enabled;
    potionCap.value = saved.potions.cap;
    potionRows.forEach(({ name, count }, index) => {
      name.value = saved.potions.items[index]?.name ?? '';
      count.value = saved.potions.items[index]?.count ?? '';
    });
    lootToggle.checked = saved.loot.enabled;
    for (const option of lootOptions) option.checked = saved.loot.categories.includes(option.value);
    lootLevel.value = saved.loot.minLevel;
    lootQuality.value = saved.loot.minQuality;
    lootSect.checked = saved.loot.ownSect;
    lootQuality.dispatchEvent(new Event('change', { bubbles: true }));
  }
  // Only what is on, so a saved setting that spends items or can hit players is never out of sight.
  // One group per Cài đặt section, plus the quick choices and the Người chơi box. Each group is { fold, label, parts },
  // and each part [text, strong]: strong marks what spends items or can hit players. `fold` names the summary each
  // group fills, if any: a section's, or for the quick choices and Người chơi, the Đang áp dụng line that stands in for
  // them while the run hides them. Khi chết's comes from settings-list.mjs, since it shows Phó bản's revive too.
  function summaryGroups() {
    const hitsPlayers = targetMode.value !== 'monsters';
    const watchedNames = formatInterceptNames(interceptName.value);
    const canSpare = hitsPlayers || !!watchedNames;
    const groups = [
      ['target', 'Mục tiêu', [[targetMode.selectedOptions[0].textContent, hitsPlayers]]],
      ['range', 'Phạm vi', wholeMap.checked ? [['Toàn bản đồ']] : [
        [`${range.value || '?'} ô`],
        targetMode.value === 'players' && [`người chơi ${playerRange.value || '?'} ô`],
      ]],
      ['fight', 'Cách đánh', [
        elites.checked && ['Tinh Anh'],
        oneShot.checked && ['Một chiêu'],
        oneShot.checked && !wholeMap.checked && oneShotWalk.value !== 'loop' && ['Tới quái gần nhất'],
        oneShot.checked && !wholeMap.checked && oneShotWalk.value === 'nearestArea' && ['Diện rộng trước'],
        tenthKill.checked && ['Liên trảm 10'],
      ]],
      ['loot', 'Nhặt đồ', [lootToggle.checked && [lootLabel(), !categories().length]]],
      [null, 'Khi chết', [
        revive.checked && ['Hồi sinh', true],
        walkBack.checked && ['Quay lại'],
      ]],
      ['items', 'Dùng đồ', [
        expPill.checked && ['Kinh Nghiệm Đơn x2', true],
        repairStone.checked && ['Đá Mài', true],
      ]],
      ['outings', 'Chuyến phụ', [
        repair.checked && ['Sửa đồ', true],
        potions.checked && ['Mua thuốc', true],
        bossHunt.checked && selectedBosses().length > 0 && ['Săn Boss thế giới'],
        socBau.checked && ['Săn Sóc Báu'],
        spotRotation.checked && !wholeMap.checked && spots.length >= 2 && ['Đổi chỗ luyện'],
      ]],
      ['players', 'Người chơi', [
        watchedNames && [`Chặn ${watchedNames}`],
        ...spareOptions.filter(option => canSpare && option.checked).map(option => [option.nextElementSibling.textContent]),
        canSpare && spareNames(spareNamesInput.value).length > 0 && ['Chừa theo tên'],
        hitsPlayers && jumpToPlayers.checked && [pkJumpStyle.value === 'retreat' ? 'Lùi giữ tầm' : 'Nhảy'],
      ]],
    ];
    return groups.map(([fold, label, parts]) => ({ fold, label, parts: parts.filter(Boolean) }));
  }
  // Each group as [label, parts]. The copied log lists only those with something on.
  const summaryRows = groups => groups.map(({ label, parts }) => [label, parts]);
  const foldSums = Object.fromEntries(['fight', 'loot', 'items', 'outings'].map(fold => [fold, document.getElementById(`set-${fold}-sum`)]));
  const quickLines = Object.fromEntries(['target', 'range', 'players'].map(fold => [fold, {
    line: document.getElementById(`training-applied-${fold}`), sum: document.getElementById(`training-${fold}-sum`),
  }]));
  let shownSummary = null;
  function renderSummary(running) {
    const groups = summaryGroups();
    const key = JSON.stringify([running, groups]);
    if (key === shownSummary) return;
    shownSummary = key;
    // Each section's header, and its line in Đang áp dụng, says what inside it is on, or Tắt, so a closed one hides
    // nothing that spends or hits players. While the run hides the quick choices and Người chơi, Đang áp dụng shows
    // them too, Người chơi only when something in it is on.
    for (const { fold, parts } of groups) {
      const quickLine = quickLines[fold];
      if (quickLine) {
        setHidden(quickLine.line, !running || (fold === 'players' && !parts.length));
        renderSectionSummary(quickLine.sum, parts);
      } else if (fold) renderSectionSummary(foldSums[fold], parts);
    }
  }
  function sync() {
    const locked = session.busy() || otherBusy();
    settingsGroup.toggleAttribute('data-locked', session.busy());
    const running = Boolean(busy());
    setHidden(quick, running);
    setHidden(players, running);
    live.toggleAttribute('data-running', running);
    setText(appliedNote, session.busy() ? 'Khóa khi đang chạy' : 'Bấm một dòng để đổi');
    showHolder(dockNote, running ? null : holder(), running ? '' : 'Tắt Tự Đánh của game trước khi bắt đầu.');
    const selected = categories();
    equipFilters.disabled = !selected.includes('equip');
    lootFilters.hidden = !lootToggle.checked || busy();
    lootFilters.disabled = lootFilters.hidden || locked;
    lootNote.hidden = selected.length > 0;
    revive.disabled = walkBack.disabled = lootToggle.disabled = targetMode.disabled = wholeMap.disabled = range.disabled = playerRange.disabled = locked;
    oneShot.disabled = elites.disabled = tenthKill.disabled = jumpToPlayers.disabled = interceptName.disabled = locked;
    // It only changes the walks of one-shot farming inside a training area.
    oneShotWalk.disabled = locked || !oneShot.checked || wholeMap.checked;
    for (const option of spareOptions) option.disabled = locked;
    spareNamesInput.disabled = locked;
    repair.disabled = repairStone.disabled = expPill.disabled = potions.disabled = locked;
    bossHunt.disabled = refreshBosses.disabled = locked || !loaded;
    // The boss checklist only matters, and only shows, while Săn Boss thế giới is on.
    bossPicker.hidden = !bossHunt.checked;
    for (const option of bossOptions) option.disabled = locked || !loaded;
    socBau.disabled = locked || !loaded;
    spotRotation.disabled = locked || !loaded || wholeMap.checked || spots.length < 2;
    addSpot.disabled = locked || !loaded || !!readingSpot || spots.length >= MAX_SPOTS;
    for (const button of removeSpots) button.disabled = locked || !!readingSpot;
    potionEditor.hidden = !potions.checked;
    potionCap.disabled = locked || potionEditor.hidden;
    for (const { name, count } of potionRows) {
      name.disabled = count.disabled = potionCap.disabled;
      count.required = Boolean(name.value.trim());
    }
    rangeRow.hidden = wholeMap.checked;
    playerRow.hidden = wholeMap.checked || targetMode.value !== 'players';
    jumpRow.hidden = targetMode.value === 'monsters';
    spareRow.hidden = jumpRow.hidden && !formatInterceptNames(interceptName.value);
    pkJumpStyleRow.hidden = jumpRow.hidden || !jumpToPlayers.checked;
    pkJumpStyle.disabled = locked || pkJumpStyleRow.hidden;
    playerRange.min = range.validity.valid ? range.value : 1;
    start.disabled = locked || !loaded || !!readingSpot || (lootToggle.checked && !selected.length);
    const note = targetMode.selectedOptions[0].dataset.note;
    targetNote.textContent = note ?? '';
    targetNote.hidden = !note;
    if (targetNote.hidden) targetMode.removeAttribute('aria-describedby');
    else targetMode.setAttribute('aria-describedby', targetNote.id);
    renderSummary(running);
    onLootChanged?.();
  }
  // Settings show once they load, or at once when the session already has them. Later changes come from here.
  function update(snap) {
    walkTest.render(snap.walkTest);
    if (!loaded && snap.settings) {
      applySettings(snap.settings);
      loaded = true;
      sync();
    }
    if (snap.bosses && JSON.stringify(snap.bosses) !== JSON.stringify(shownBosses)) renderBosses(snap.bosses, selectedBosses());
    if (bossStatus.textContent !== (snap.bossMessage ?? '')) bossStatus.textContent = snap.bossMessage ?? '';
    bossStatus.hidden = !snap.bossMessage;
    if (snap.training !== shown || snap.outing !== shownOuting || refreshingBosses !== snap.refreshingBosses) {
      refreshingBosses = snap.refreshingBosses;
      render(snap.training, snap.outing);
    } else sync();
  }
  function render(training, outing) {
    shown = training;
    shownOuting = outing;
    const { events, stats } = training;
    const phase = outing?.active ? 'on' : training.phase;
    const showOuting = outing && (phase === 'on' || training.message === outing.message);
    const message = showOuting ? `Chuyến phụ: ${outing.message}` : training.message;
    const focused = document.activeElement;
    setText(badge, { starting: 'Đang khởi động', on: 'Đang chạy', stopping: 'Đang dừng', off: 'Tắt' }[phase]);
    badge.dataset.mode = phase === 'on' ? 'on' : 'off';
    // Start and Stop already say On and Off.
    badge.hidden = phase === 'on' || phase === 'off';
    if (message !== status.textContent) status.textContent = message;
    status.hidden = !message;
    log.render(events ?? []);
    renderStats(stats);
    start.hidden = busy();
    stop.hidden = !busy();
    stop.disabled = phase === 'stopping';
    sync();
    if ((focused === start && start.hidden) || (focused === stop && (stop.hidden || stop.disabled))) (status.hidden ? stop : status).focus();
    onChange();
  }
  // Totals with per-hour rates. Đồng is the net change, and EXP is a percentage of a level.
  const copper = new Intl.NumberFormat('vi', { notation: 'compact', maximumSignificantDigits: 3, signDisplay: 'exceptZero' });
  const percent = new Intl.NumberFormat('vi', { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' });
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
  // The time, each total, and each rate keep their own node, and only text that changed is set.
  const timeText = document.createTextNode('');
  statTime.replaceChildren(timeText);
  function statCell(cell) {
    const total = document.createTextNode('');
    const rate = document.createElement('small');
    cell.replaceChildren(total, rate);
    return (text) => {
      if (total.data !== text.total) total.data = text.total;
      setText(rate, text.rate);
    };
  }
  const showCopper = statCell(statCopper);
  const showExp = statCell(statExp);
  function renderStats(stats) {
    shownStats = stats;
    setHidden(statsList, !stats);
    if (!stats) return;
    const time = duration(stats.ms);
    if (timeText.data !== time) timeText.data = time;
    showCopper(copperText(stats));
    showExp(expText(stats));
  }
  // What a copied log says above its notes: the version, settings, metrics, and status.
  function reportLines() {
    const lines = [
      reportHeading(api),
      ...summaryLines(summaryRows(summaryGroups())),
    ];
    if (shownStats) {
      const both = ({ total, rate }) => rate ? `${total} (${rate})` : total;
      lines.push(`Thời gian ${duration(shownStats.ms)} · Đồng ${both(copperText(shownStats))} · EXP ${both(expText(shownStats))}`);
    }
    lines.push(...walkTest.lines());
    if (status.textContent) lines.push(`Trạng thái: ${status.textContent}`);
    return lines;
  }
  function changed() {
    sync();
    // An invalid number is still being typed; the next valid edit saves everything. A player range
    // below a raised training range still saves, and Start asks for a larger one.
    const playerRangeTyped = playerRange.validity.valid || playerRange.validity.rangeUnderflow;
    if (loaded && range.validity.valid && playerRangeTyped && lootLevel.validity.valid
      && potionInputs().every(input => input.validity.valid)) void saveSettings(readSettings()).catch(() => {});
  }
  function spotNote(message = '') {
    spotStatus.textContent = message;
    spotStatus.hidden = !message;
  }
  function renderSpots(saved) {
    spots = saved;
    removeSpots = [];
    spotList.replaceChildren(...spots.map((spot, index) => {
      const item = document.createElement('li');
      const label = document.createElement('span');
      label.textContent = `${spotLabel(spot)} `;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn btn-ghost btn-small';
      remove.textContent = 'Bỏ';
      remove.setAttribute('aria-label', `Bỏ ${spotLabel(spot)}`);
      remove.addEventListener('click', () => {
        if (remove.disabled) return;
        spotNote();
        saveSpots(spots.filter((_, i) => i !== index));
      });
      removeSpots.push(remove);
      item.append(label, remove);
      return item;
    }));
    spotList.hidden = spots.length === 0;
  }
  function saveSettings(next) {
    lastSaved = next;
    return session.saveSettings(next);
  }
  function saveSpots(next) {
    renderSpots(next);
    if (spots.length < 2) spotRotation.checked = false;
    sync();
    // Save the list even if a different field is still being edited and not valid yet.
    const own = session;
    void saveSettings({ ...lastSaved, spots, spotRotation: spotRotation.checked }).catch(() => {
      if (session === own) spotNote('Không lưu được các chỗ luyện.');
    });
  }
  refreshBosses.addEventListener('click', () => {
    if (!refreshBosses.disabled) void session.refreshBosses().catch(() => {});
  });
  addSpot.addEventListener('click', async () => {
    if (addSpot.disabled) return;
    const own = readingSpot = {};
    spotNote();
    sync();
    try {
      const { spot, message } = await session.readCurrentSpot();
      if (readingSpot !== own) return;
      if (!spot) spotNote(message || 'Không đọc được chỗ luyện hiện tại.');
      else if (spots.some(saved => sameSpot(saved, spot))) spotNote('Chỗ luyện này đã có trong danh sách.');
      else saveSpots([...spots, spot]);
    } catch {
      if (readingSpot === own) spotNote('Không đọc được chỗ luyện hiện tại.');
    } finally {
      if (readingSpot === own) {
        readingSpot = null;
        sync();
      }
    }
  });
  start.addEventListener('click', event => {
    if (start.disabled || start.hidden || event.detail >= 2) return;
    const invalid = [!wholeMap.checked && range, !wholeMap.checked && targetMode.value === 'players' && playerRange,
      lootToggle.checked && !equipFilters.disabled && lootLevel, ...(potions.checked ? potionInputs() : [])]
      .find(input => input && !input.checkValidity());
    if (invalid) {
      reveal(invalid);
      invalid.reportValidity();
      return;
    }
    const started = trainingStartSettings(readSettings());
    if (!started) return;
    void session.start(started);
  });
  for (const area of settingsAreas) {
    area.addEventListener('change', changed);
    area.addEventListener('input', changed);
  }
  stop.addEventListener('click', () => void session.stop());
  // Nothing typed, opened, or copied for the account shown before carries over. Until the new account's saved
  // settings load, the controls show the defaults and Start stays off.
  function show(next, nextApi = api) {
    detach();
    const switching = Boolean(shown);
    session = next;
    api = nextApi;
    loaded = false;
    shown = null;
    readingSpot = null;
    spotNote();
    if (switching) {
      log.reset();
      if (!session.snapshot().settings) applySettings(DEFAULT_TRAINING_SETTINGS);
    }
    detach = session.subscribe(update);
    update(session.snapshot());
  }
  show(session);
  return { sync, loot: sharedLoot, lootLabel, show };
}
