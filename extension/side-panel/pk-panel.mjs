import { mountCombatLog, renderSummaryGrid, reportHeading, setText, summaryLines } from './combat-view.mjs';
import { DEFAULT_PK_SETTINGS } from './pk-settings.mjs';
import { spareNames } from './training-settings.mjs';
import { showHolder } from './ui.mjs';

// Shows a Tự PK session (runner/pk-session.mjs) in the PK tab and passes the player's actions to it. Every valid change
// of a setting is saved to the session at once, and the settings lock while it runs. Tự PK controls the character, so
// it starts only while no other routine does; `holder` names the one that does. `show(session, api)` shows another
// account's session in the same controls, as if they had just mounted for it.
export function mountPkPanel({ document, api, session, clipboard, otherBusy, holder, onChange }) {
  const byId = id => document.getElementById(id);
  const start = byId('start-pk');
  const stop = byId('stop-pk');
  const status = byId('pk-status');
  const badge = byId('pk-state');
  const lockNote = byId('pk-lock');
  const settings = byId('pk-settings');
  const summary = byId('pk-summary');
  const wholeMap = byId('pk-whole-map');
  const rangeRow = byId('pk-range-row');
  const range = byId('pk-range');
  const jumpToPlayers = byId('pk-jump');
  const pkJumpStyleRow = byId('pk-jump-style-row');
  const pkJumpStyle = byId('pk-jump-style');
  const spareOptions = [...byId('pk-spare').querySelectorAll('input')];
  const spareNamesInput = byId('pk-spare-names');
  const log = mountCombatLog({ document, name: 'pk', clipboard, describe: reportLines });
  let loaded = false;
  let shown = null;
  let shownSummary = null;
  let detach = () => {};

  function readSettings() {
    return {
      wholeMap: wholeMap.checked, range: Number(range.value), jumpToPlayers: jumpToPlayers.checked, pkJumpStyle: pkJumpStyle.value,
      spare: { ...Object.fromEntries(spareOptions.map(option => [option.value, option.checked])), names: spareNames(spareNamesInput.value) },
    };
  }
  function applySettings(saved) {
    wholeMap.checked = saved.wholeMap;
    range.value = saved.range;
    jumpToPlayers.checked = saved.jumpToPlayers;
    pkJumpStyle.value = saved.pkJumpStyle;
    for (const option of spareOptions) option.checked = saved.spare[option.value];
    spareNamesInput.value = saved.spare.names.join('\n');
  }
  // Rows [label, parts] for the collapsed card and the copied log. Every part can hit players, so none is marked.
  function summaryRows() {
    return [
      ['Phạm vi', [[wholeMap.checked ? 'Toàn bản đồ' : `${range.value || '?'} ô`]]],
      ['Người chơi', [
        ...spareOptions.filter(option => option.checked).map(option => [option.nextElementSibling.textContent]),
        ...spareNames(spareNamesInput.value).length ? [['Chừa theo tên']] : [],
        ...jumpToPlayers.checked ? [[pkJumpStyle.value === 'retreat' ? 'Lùi giữ tầm' : 'Nhảy']] : [],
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
    for (const control of [wholeMap, range, jumpToPlayers, spareNamesInput, ...spareOptions]) control.disabled = locked;
    rangeRow.hidden = wholeMap.checked;
    pkJumpStyleRow.hidden = !jumpToPlayers.checked;
    pkJumpStyle.disabled = locked || pkJumpStyleRow.hidden;
    start.disabled = locked || !loaded;
    showHolder(lockNote, running ? null : holder());
    // Status updates come often, so the summary is built again only when it changed.
    const rows = summaryRows();
    const key = JSON.stringify(rows);
    if (key !== shownSummary) {
      shownSummary = key;
      renderSummaryGrid(summary, rows);
    }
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
  // An invalid number is still being typed; the next valid edit saves everything.
  function changed() {
    sync();
    if (loaded && range.validity.valid) void session.saveSettings(readSettings()).catch(() => {});
  }
  settings.addEventListener('change', changed);
  settings.addEventListener('input', changed);
  start.addEventListener('click', event => {
    if (start.disabled || start.hidden || event.detail >= 2) return;
    if (!wholeMap.checked && !range.checkValidity()) {
      settings.open = true;
      range.reportValidity();
      return;
    }
    settings.open = false;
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
      settings.open = true;
      log.reset();
      if (!session.snapshot().settings) applySettings(DEFAULT_PK_SETTINGS);
    }
    detach = session.subscribe(update);
    update(session.snapshot());
  }
  show(session);
  return { sync, show };
}
