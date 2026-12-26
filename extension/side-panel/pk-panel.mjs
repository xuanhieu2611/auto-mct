import { mountCombatLog, reportHeading, setHidden, setText, summaryLines } from './combat-view.mjs';
import { DEFAULT_PK_SETTINGS } from './pk-settings.mjs';
import { spareNames } from './training-settings.mjs';
import { showHolder } from './ui.mjs';

// Shows a Tự PK session (runner/pk-session.mjs) on Luyện and passes the player's actions to it. Every valid change of a
// setting is saved to the session at once, and the settings lock while it runs. While it runs, the quick choices
// (#pk-quick) and the Người chơi box (#pk-players) hide and the live box (#pk-live) shows the run. Tự PK controls the
// character, so it starts only while no other routine does; `holder` names the one that does, under the dock's Bắt
// đầu. `show(session, api)` shows another account's session in the same controls, as if they had just mounted for it.
export function mountPkPanel({ document, api, session, clipboard, otherBusy, holder, onChange }) {
  const byId = id => document.getElementById(id);
  const start = byId('start-pk');
  const stop = byId('stop-pk');
  const status = byId('pk-status');
  const badge = byId('pk-state');
  const dockNote = byId('pk-dock-note');
  const quick = byId('pk-quick');
  const players = byId('pk-players');
  const live = byId('pk-live');
  const mouseMove = byId('pk-mouse-move');
  const tabKey = byId('pk-tab-key');
  const wholeMapRow = byId('pk-whole-map-row');
  const wholeMap = byId('pk-whole-map');
  const rangeRow = byId('pk-range-row');
  const range = byId('pk-range');
  const jumpToPlayers = byId('pk-jump');
  const pkJumpStyleRow = byId('pk-jump-style-row');
  const pkJumpStyle = byId('pk-jump-style');
  const enemyNames = byId('pk-enemy-names');
  const enemyGuilds = byId('pk-enemy-guilds');
  const spareOptions = [...byId('pk-spare').querySelectorAll('input')];
  const spareNamesInput = byId('pk-spare-names');
  const switchTargets = byId('pk-switch-targets');
  const log = mountCombatLog({ document, name: 'pk', clipboard, describe: reportLines });
  let loaded = false;
  let shown = null;
  let detach = () => {};

  function readSettings() {
    return {
      mouseMove: mouseMove.checked, wholeMap: wholeMap.checked, range: Number(range.value),
      jumpToPlayers: jumpToPlayers.checked, pkJumpStyle: pkJumpStyle.value,
      spare: { ...Object.fromEntries(spareOptions.map(option => [option.value, option.checked])), names: spareNames(spareNamesInput.value) },
      enemies: { names: spareNames(enemyNames.value), guilds: spareNames(enemyGuilds.value) },
      switchTargets: switchTargets.checked, tabKey: tabKey.checked,
    };
  }
  function applySettings(saved) {
    mouseMove.checked = saved.mouseMove;
    wholeMap.checked = saved.wholeMap;
    range.value = saved.range;
    jumpToPlayers.checked = saved.jumpToPlayers;
    pkJumpStyle.value = saved.pkJumpStyle;
    for (const option of spareOptions) option.checked = saved.spare[option.value];
    spareNamesInput.value = saved.spare.names.join(', ');
    enemyNames.value = saved.enemies.names.join(', ');
    enemyGuilds.value = saved.enemies.guilds.join(', ');
    switchTargets.checked = saved.switchTargets;
    tabKey.checked = saved.tabKey;
  }
  // Rows [label, parts] for the copied log. Every part can hit players, so none is marked. Di chuyển bằng chuột uses
  // neither the area nor the jumps, so it stands in for them.
  function summaryRows() {
    return [
      ['Phạm vi', [[mouseMove.checked ? 'Di chuyển bằng chuột' : wholeMap.checked ? 'Toàn bản đồ' : `${range.value || '?'} ô`]]],
      ['Người chơi', [
        ...[enemyNames, enemyGuilds].some(input => spareNames(input.value).length) ? [['Kẻ thù']] : [],
        ...spareOptions.filter(option => option.checked).map(option => [option.nextElementSibling.textContent]),
        ...spareNames(spareNamesInput.value).length ? [['Chừa theo tên']] : [],
        ...switchTargets.checked ? [['Đổi mục tiêu']] : [],
        ...jumpToPlayers.checked && !mouseMove.checked ? [[pkJumpStyle.value === 'retreat' ? 'Lùi giữ tầm' : 'Nhảy']] : [],
      ]],
    ];
  }
  // What a copied log says above its notes: the version, settings, and status.
  function reportLines() {
    const lines = [reportHeading(api), ...summaryLines(summaryRows())];
    if (status.textContent) lines.push(`Trạng thái: ${status.textContent}`);
    return lines;
  }

  function sync() {
    const running = session.busy();
    const locked = running || otherBusy();
    for (const control of [mouseMove, tabKey, wholeMap, range, jumpToPlayers, enemyNames, enemyGuilds, spareNamesInput, switchTargets, ...spareOptions]) control.disabled = locked;
    wholeMapRow.hidden = mouseMove.checked;
    rangeRow.hidden = mouseMove.checked || wholeMap.checked;
    pkJumpStyleRow.hidden = !jumpToPlayers.checked;
    pkJumpStyle.disabled = locked || pkJumpStyleRow.hidden;
    start.disabled = locked || !loaded;
    setHidden(quick, running);
    setHidden(players, running);
    live.toggleAttribute('data-running', running);
    showHolder(dockNote, running ? null : holder(), running ? '' : 'Tắt Tự Đánh của game trước khi bắt đầu.');
  }
  // Settings show once they load, or at once when the session already has them. Later changes come from here.
  function update(snap) {
    if (!loaded && snap.settings) {
      applySettings(snap.settings);
      loaded = true;
    }
    shown = snap;
    const { phase, message, events } = snap;
    const focused = document.activeElement;
    setText(badge, { starting: 'Đang khởi động', on: 'Đang chạy', stopping: 'Đang dừng', off: 'Tắt' }[phase]);
    badge.dataset.mode = phase === 'on' ? 'on' : 'off';
    // Start and Stop already say On and Off.
    badge.hidden = phase === 'on' || phase === 'off';
    // The status line stays on while it runs, since it says how Tự PK is searching for players.
    setText(status, message);
    status.hidden = !message;
    log.render(events ?? []);
    start.hidden = phase !== 'off';
    stop.hidden = phase === 'off';
    stop.disabled = phase === 'stopping';
    sync();
    if ((focused === start && start.hidden) || (focused === stop && (stop.hidden || stop.disabled))) (status.hidden ? stop : status).focus();
    onChange();
  }
  // An invalid number is still being typed; the next valid edit saves everything. Di chuyển bằng chuột hides the range,
  // so a number left unfinished there goes back to the saved one.
  function changed() {
    if (loaded && mouseMove.checked && !range.validity.valid) range.value = shown.settings.range;
    sync();
    if (loaded && range.validity.valid) void session.saveSettings(readSettings()).catch(() => {});
  }
  for (const area of [quick, players]) {
    area.addEventListener('change', changed);
    area.addEventListener('input', changed);
  }
  start.addEventListener('click', event => {
    if (start.disabled || start.hidden || event.detail >= 2) return;
    if (!rangeRow.hidden && !range.checkValidity()) {
      range.reportValidity();
      return;
    }
    void session.start();
  });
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
    if (switching) {
      log.reset();
      if (!session.snapshot().settings) applySettings(DEFAULT_PK_SETTINGS);
    }
    detach = session.subscribe(update);
    update(session.snapshot());
  }
  show(session);
  return { sync, show };
}
