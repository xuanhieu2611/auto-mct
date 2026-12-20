import { DUNGEONS, dungeonById } from '../routines/dungeon.mjs';
import { showHolder } from './ui.mjs';

// What each run does, for the player choosing one.
const ABOUT = {
  'lien-tram': 'Từ Tương Dương, tự vào Liên Trảm độ khó Sơ (lượt Thường). Dọn quái, đánh từng boss, rồi ra cổng.',
  'thien-quan': 'Từ Tương Dương, tự tới Truyền Tống và vào Thiên Quan độ khó Sơ (lượt Thường). Nếu đã ở trong, dọn tiếp từ ải hiện tại. Ở cổng mỗi ải, Auto MCT bấm Xác nhận một lần để dùng 1 Hoa Hồng, rồi đánh tiếp khi ải sau tải xong.',
  'doanh-trai': 'Từ Tương Dương, tự tới Truyền Tống và vào Doanh Trại độ khó Sơ (lượt Thường). Nếu đã ở trong, dọn tiếp từ tầng hiện tại.',
  'luong-nghi': 'Từ Tương Dương, đội trưởng có thể tự mở lượt Thường độ khó Sơ. Tổ đội tự xác nhận trong game. Dọn 5 lượt Thủ Vệ, đánh Chủ Lưỡng Nghi, rồi ra cổng.',
};

// Shows a phó bản session (runner/dungeon-session.mjs) and passes the player's actions to it.
// `loot` gives the Tự Đánh pickup filter, null with Nhặt đồ off, or undefined while it can't start.
// `lootLabel` says in a few words what that filter picks up.
// `show(session)` shows another account's session in the same controls, with no phó bản chosen for it yet.
export function mountDungeonPanel({ document, session, loot, lootLabel, otherBusy, holder, onChange }) {
  const byId = id => document.getElementById(id);
  const choice = byId('dungeon-choice');
  const oneShot = byId('dungeon-one-shot');
  const bossSpacing = byId('dungeon-boss-spacing');
  const revive = byId('dungeon-revive');
  const check = byId('check-dungeon');
  const start = byId('start-dungeon');
  const stop = byId('stop-dungeon');
  const progress = byId('dungeon-progress');
  const status = byId('dungeon-status');
  const facts = byId('dungeon-facts');
  const badge = byId('dungeon-state');
  const lockNote = byId('dungeon-lock');
  const about = byId('dungeon-about');
  const lootText = byId('dungeon-loot');
  const lootLink = lootText.nextElementSibling;
  const busy = () => session.busy();
  let shownFacts = null;
  let detach = () => {};

  for (const dungeon of DUNGEONS) {
    const option = document.createElement('option');
    option.value = dungeon.id;
    option.textContent = `${dungeon.name} · cấp ${dungeon.level}`;
    choice.append(option);
  }

  function sync() {
    const locked = busy() || otherBusy();
    revive.disabled = bossSpacing.disabled = oneShot.disabled = choice.disabled = check.disabled = start.disabled = locked;
    lootLink.disabled = busy();
    about.textContent = ABOUT[choice.value] ?? '';
    lootText.textContent = lootLabel();
    showHolder(lockNote, busy() ? null : holder());
  }
  function render({ phase, message, progress: counts, dungeonId, oneShot: runningOneShot, bossSpacing: runningSpacing, revive: runningRevive, facts: found }) {
    const focused = document.activeElement;
    // The phó bản running is the one chosen.
    if (phase !== 'off' && dungeonId) {
      choice.value = dungeonId;
      oneShot.checked = runningOneShot ?? dungeonById(dungeonId)?.oneShot ?? false;
      bossSpacing.checked = runningSpacing === true;
      revive.checked = runningRevive !== false;
    }
    badge.textContent = {
      starting: 'Đang khởi động', entry: 'Đang vào phó bản', clear: 'Đang dọn quái', bosses: 'Đánh boss', gate: 'Qua cổng', exit: 'Đang ra', stopping: 'Đang dừng', off: 'Tắt',
    }[phase];
    badge.dataset.mode = phase === 'off' ? 'off' : 'on';
    badge.hidden = phase === 'off';
    if (message !== status.textContent) status.textContent = message;
    progress.textContent = counts;
    start.hidden = phase !== 'off';
    stop.hidden = phase === 'off';
    stop.disabled = phase === 'stopping';
    if (found !== shownFacts) showFacts(found);
    sync();
    if ((focused === start && start.hidden) || (focused === stop && (stop.hidden || stop.disabled))) status.focus();
    onChange();
  }
  const bossLine = ({ name, mobType, hp, maxHp, dead, noHit, attackable, goneInMs, away }) => [
    `${name || 'Unnamed'} · mobType ${mobType ?? '?'}`, `HP ${hp ?? '?'}/${maxHp ?? '?'}`, dead ? 'dead' : 'not dead',
    noHit && 'noHit', attackable === null ? 'attack check unavailable' : attackable ? 'attackable' : 'not attackable',
    goneInMs !== null && `gone in ${(goneInMs / 1000).toFixed(1)} s`, `${away} tiles`,
  ].filter(Boolean).join(' · ');
  const guardLine = ({ cfgId, sex, file, alive, at }) =>
    `Guard: cfgId ${cfgId ?? '?'} · sex ${sex ?? '?'} · model ${file ?? '?'} · ${alive} alive · nearest at (${at[0]}, ${at[1]})`;
  function showFacts(found) {
    shownFacts = found;
    facts.hidden = !found;
    if (!found) return;
    const { sceneId, sceneName, size, at, monsters, bosses = [], guardVariants = [], nextGateOpen, hud } = found;
    const lines = [
      `${sceneName || 'Unknown map'} · ${sceneId ?? '?'}${size ? ` · ${size[0]}×${size[1]} tiles` : ''} · you at (${at[0]}, ${at[1]})`,
      ...monsters.map(group => `${group.name || 'Unnamed'} · mobType ${group.mobType ?? '?'} · ${group.alive} alive${group.dead ? `, ${group.dead} dead` : ''} · farthest ${group.farthest} tiles`),
      monsters.length ? '' : 'No monsters in sight.',
      ...guardVariants.map(guardLine),
      nextGateOpen !== undefined && `Next gate (16, 15): ${nextGateOpen === null ? 'not reported' : nextGateOpen ? 'open' : 'closed'}`,
      ...bosses.map(boss => `Boss: ${bossLine(boss)}`),
      ...hud.map(line => `HUD: ${line}`),
    ].filter(Boolean);
    facts.replaceChildren(...lines.map(text => {
      const item = document.createElement('li');
      item.textContent = text;
      return item;
    }));
  }

  check.addEventListener('click', () => {
    if (!check.disabled) void session.check();
  });
  start.addEventListener('click', event => {
    const dungeon = dungeonById(choice.value);
    if (start.disabled || start.hidden || event.detail >= 2 || !dungeon) return;
    void session.start(dungeon, loot(), oneShot.checked, bossSpacing.checked, revive.checked);
  });
  function choose() {
    oneShot.checked = dungeonById(choice.value)?.oneShot ?? false;
  }
  choice.addEventListener('change', () => {
    choose();
    sync();
  });
  stop.addEventListener('click', () => session.stop());
  function show(next) {
    detach();
    session = next;
    choice.selectedIndex = 0;
    bossSpacing.checked = false;
    revive.checked = true;
    choose();
    shownFacts = undefined;
    detach = session.subscribe(render);
    render(session.snapshot());
  }
  show(session);
  return { sync, show };
}
