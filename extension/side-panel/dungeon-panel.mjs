import { createCombatAdapter } from '../game/combat-adapter.mjs';
import { crossPage } from '../game/cross-page.mjs';
import { dungeonEntryPage } from '../game/dungeon-entry-page.mjs';
import { dungeonProbe } from '../game/dungeon-probe.mjs';
import { leavePage } from '../game/leave-page.mjs';
import { createPageAdapter } from '../game/page-adapter.mjs';
import { travelPage } from '../game/travel-page.mjs';
import { DUNGEONS, dungeonById } from '../routines/dungeon.mjs';
import { createDungeonRun } from '../runner/dungeon-run.mjs';
import { showHolder } from './ui.mjs';

// What each run does, for the player choosing one.
const ABOUT = {
  'lien-tram': 'Từ Tương Dương, tự vào Liên Trảm độ khó Sơ (lượt Thường). Dọn quái, đánh từng boss, rồi ra cổng.',
  'thien-quan': 'Dọn từng ải. Ở cổng có phí, bạn tự bấm Xác nhận, và Auto MCT đánh tiếp khi ải sau tải xong.',
  'doanh-trai': 'Từ Tương Dương, tự tới Truyền Tống và vào Doanh Trại độ khó Sơ (lượt Thường). Nếu đã ở trong, dọn tiếp từ tầng hiện tại.',
  'luong-nghi': 'Từ Tương Dương, đội trưởng có thể tự mở lượt Thường độ khó Sơ. Tổ đội tự xác nhận trong game. Dọn 5 lượt Thủ Vệ, đánh Chủ Lưỡng Nghi, rồi ra cổng.',
};

// `loot` gives the Tự Đánh pickup filter, null with Nhặt đồ off, or undefined while it can't start.
// `lootLabel` says in a few words what that filter picks up.
export function mountDungeonPanel({ document, window, api, loot, lootLabel, otherBusy, holder, onChange }) {
  const byId = id => document.getElementById(id);
  const choice = byId('dungeon-choice');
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
  const probe = createPageAdapter(api, dungeonProbe);
  const runner = createDungeonRun({
    fighter: createCombatAdapter(api), walker: createPageAdapter(api, travelPage), leaver: createPageAdapter(api, leavePage),
    prober: probe, crosser: createPageAdapter(api, crossPage), entrant: createPageAdapter(api, dungeonEntryPage), onState: render,
  });
  let checking = false;
  const busy = () => checking || runner.getState().phase !== 'off';

  for (const dungeon of DUNGEONS) {
    const option = document.createElement('option');
    option.value = dungeon.id;
    option.textContent = `${dungeon.name} · cấp ${dungeon.level}`;
    choice.append(option);
  }

  function sync() {
    const locked = busy() || otherBusy();
    choice.disabled = check.disabled = start.disabled = locked;
    lootLink.disabled = busy();
    about.textContent = ABOUT[choice.value] ?? '';
    lootText.textContent = lootLabel();
    showHolder(lockNote, busy() ? null : holder());
  }
  function render({ phase, message, progress: counts }) {
    const focused = document.activeElement;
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
  function showFacts({ sceneId, sceneName, size, at, monsters, bosses = [], guardVariants = [], nextGateOpen, hud }) {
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
    facts.hidden = false;
  }

  check.addEventListener('click', async () => {
    if (check.disabled) return;
    checking = true;
    facts.hidden = true;
    status.textContent = 'Reading the map…';
    sync();
    onChange();
    try {
      const { target, message } = await probe.prepare();
      if (!target) status.textContent = message;
      else {
        const result = await probe.command(target, '', 'read');
        status.textContent = result.message;
        if (result.facts) showFacts(result.facts);
      }
    } catch {
      status.textContent = 'Could not read the map in this game tab.';
    } finally {
      checking = false;
      sync();
      onChange();
    }
  });
  start.addEventListener('click', event => {
    const dungeon = dungeonById(choice.value);
    if (start.disabled || start.hidden || event.detail >= 2 || !dungeon) return;
    const pickup = loot();
    if (pickup === undefined) {
      status.textContent = 'Kiểm tra cài đặt Nhặt đồ trong Tự Đánh trước.';
      return;
    }
    facts.hidden = true;
    void runner.start(dungeon, pickup);
  });
  choice.addEventListener('change', sync);
  stop.addEventListener('click', () => runner.stop());
  window.addEventListener('pagehide', () => runner.stop());
  sync();
  return { busy, sync };
}
