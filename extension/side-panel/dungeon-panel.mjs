import { DUNGEONS, dungeonById } from '../routines/dungeon.mjs';
import { showHolder } from './ui.mjs';

// What each run does, for the player choosing one.
const ABOUT = {
  'lien-tram': 'Từ Tương Dương, tự vào Liên Trảm độ khó Sơ (lượt Thường). Dọn quái, đánh từng boss, rồi ra cổng.',
  'thien-quan': 'Từ Tương Dương, tự tới Truyền Tống và vào Thiên Quan độ khó Sơ (lượt Thường). Nếu đã ở trong, dọn tiếp từ ải hiện tại. Ở cổng mỗi ải, Auto MCT bấm Xác nhận một lần để dùng 1 Hoa Hồng, rồi đánh tiếp khi ải sau tải xong.',
  'doanh-trai': 'Từ Tương Dương, tự tới Truyền Tống và vào Doanh Trại độ khó Sơ (lượt Thường). Nếu đã ở trong, dọn tiếp từ tầng hiện tại.',
  'luong-nghi': 'Từ Tương Dương, đội trưởng có thể tự mở lượt Thường độ khó Sơ. Tổ đội tự xác nhận trong game. Dọn 5 lượt Thủ Vệ, đánh Chủ Lưỡng Nghi, rồi ra cổng.',
  'me-cung': 'Từ Tương Dương, tự vào Mê Cung độ khó Sơ (lượt Thường). Nếu đã ở trong, đi tiếp từ tầng hiện tại. Không đánh quái: mỗi tầng thử một trong hai cổng và nhớ cổng nào dẫn lên. Tới tầng 16 thì ra cổng về Tương Dương. Chết thì dừng.',
};

// Shows a phó bản session (runner/dungeon-session.mjs) and passes the player's actions to it.
// The player ticks phó bản in the session's saved list, orders them, and sets Một chiêu một quái for each; every change
// is saved to the session at once. Bắt đầu runs the ticked ones in that order.
// `loot` gives the Tự Đánh pickup filter, null with Nhặt đồ off, or undefined while it can't start.
// `lootLabel` says in a few words what that filter picks up.
// `show(session)` shows another account's session in the same controls, with its own saved list.
export function mountDungeonPanel({ document, session, loot, lootLabel, otherBusy, holder, onChange }) {
  const byId = id => document.getElementById(id);
  const listNode = byId('dungeon-list');
  const queueLine = byId('dungeon-queue');
  const results = byId('dungeon-results');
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
  const lootText = byId('dungeon-loot');
  const lootLink = lootText.nextElementSibling;
  const busy = () => session.busy();
  let shownFacts = null;
  let detach = () => {};
  // The list as shown: the session's saved one, or the player's latest change while it is being saved.
  let list = [];
  let running = null;

  // One row per phó bản, made once and reordered as the list changes.
  const rows = new Map(DUNGEONS.map(dungeon => {
    const make = (tag, className, text) => {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text) node.textContent = text;
      return node;
    };
    const tick = (className, label, small) => {
      const wrap = make('label', `check ${className}`);
      const input = make('input');
      input.type = 'checkbox';
      const name = make('span', '', label);
      if (small) name.append(make('small', '', small));
      wrap.append(input, name);
      return { wrap, input };
    };
    const row = make('li', 'dlist-item');
    row.dataset.id = dungeon.id;
    const on = tick('dlist-on', dungeon.name, `cấp ${dungeon.level}`);
    const help = make('button', 'q', '?');
    help.type = 'button';
    help.setAttribute('aria-expanded', 'false');
    help.setAttribute('aria-controls', `dungeon-about-${dungeon.id}`);
    help.setAttribute('aria-label', `Giải thích ${dungeon.name}`);
    const up = make('button', 'dlist-move', '↑');
    const down = make('button', 'dlist-move', '↓');
    up.type = down.type = 'button';
    up.setAttribute('aria-label', `Đưa ${dungeon.name} lên`);
    down.setAttribute('aria-label', `Đưa ${dungeon.name} xuống`);
    const moves = make('span', 'dlist-moves');
    moves.append(up, down);
    const one = tick('dlist-one', 'Một chiêu một quái');
    // Mê Cung fights nothing.
    one.wrap.hidden = dungeon.maze === true;
    const about = make('p', 'hint', ABOUT[dungeon.id]);
    about.id = `dungeon-about-${dungeon.id}`;
    about.hidden = true;
    row.append(on.wrap, help, moves, one.wrap, about);
    const edit = change => save(list.map(entry => (entry.id === dungeon.id ? { ...entry, ...change } : entry)));
    on.input.addEventListener('change', () => edit({ on: on.input.checked }));
    one.input.addEventListener('change', () => edit({ oneShot: one.input.checked }));
    const move = step => () => {
      const from = list.findIndex(entry => entry.id === dungeon.id);
      const to = from + step;
      if (from < 0 || to < 0 || to >= list.length) return;
      const next = [...list];
      [next[from], next[to]] = [next[to], next[from]];
      save(next);
    };
    up.addEventListener('click', move(-1));
    down.addEventListener('click', move(1));
    return [dungeon.id, { row, on: on.input, one: one.input, up, down }];
  }));

  function drawList() {
    const focused = document.activeElement;
    const order = list.map(({ id }) => id);
    if ([...listNode.children].map(row => row.dataset.id).join() !== order.join()) listNode.append(...order.map(id => rows.get(id).row));
    for (const { id, on, oneShot } of list) {
      const row = rows.get(id);
      row.on.checked = on;
      row.one.checked = oneShot;
      if (id === running) row.row.setAttribute('aria-current', 'step');
      else row.row.removeAttribute('aria-current');
    }
    // Moving a row takes the focus from its button, so give it back.
    if (focused && focused !== document.activeElement && listNode.contains(focused)) focused.focus();
  }
  function save(next) {
    list = next;
    drawList();
    sync();
    Promise.resolve(session.saveList(list)).catch(() => {});
  }

  function sync() {
    const locked = busy() || otherBusy();
    revive.disabled = bossSpacing.disabled = check.disabled = start.disabled = locked;
    list.forEach(({ id }, index) => {
      const row = rows.get(id);
      row.on.disabled = row.one.disabled = locked;
      row.up.disabled = locked || index === 0;
      row.down.disabled = locked || index === list.length - 1;
    });
    lootLink.disabled = busy();
    lootText.textContent = lootLabel();
    showHolder(lockNote, busy() ? null : holder());
  }
  const nameOf = id => dungeonById(id)?.name ?? id;
  function render({
    phase, message, progress: counts, dungeonId, queue = [], index = 0, results: ended = [], list: savedList,
    bossSpacing: runningSpacing, revive: runningRevive, facts: found,
  }) {
    const focused = document.activeElement;
    if (savedList && JSON.stringify(savedList) !== JSON.stringify(list)) list = savedList;
    running = phase !== 'off' ? dungeonId : null;
    // The settings shown are the ones the run started with.
    if (phase !== 'off' && dungeonId) {
      bossSpacing.checked = runningSpacing === true;
      revive.checked = runningRevive !== false;
    }
    drawList();
    queueLine.textContent = running ? `Phó bản ${index + 1}/${queue.length}: ${nameOf(running)}` : '';
    results.hidden = queue.length < 2 || !ended.length;
    results.replaceChildren(...(results.hidden ? [] : ended.map(({ message: line }) => {
      const item = document.createElement('li');
      item.textContent = line;
      return item;
    })));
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
    const { sceneId, sceneName, size, at, monsters, bosses = [], guardVariants = [], nextGateOpen, gates = [], hud } = found;
    const lines = [
      `${sceneName || 'Unknown map'} · ${sceneId ?? '?'}${size ? ` · ${size[0]}×${size[1]} tiles` : ''} · you at (${at[0]}, ${at[1]})`,
      ...monsters.map(group => `${group.name || 'Unnamed'} · mobType ${group.mobType ?? '?'} · ${group.alive} alive${group.dead ? `, ${group.dead} dead` : ''} · farthest ${group.farthest} tiles`),
      monsters.length ? '' : 'No monsters in sight.',
      ...guardVariants.map(guardLine),
      nextGateOpen !== undefined && `Next gate (16, 15): ${nextGateOpen === null ? 'not reported' : nextGateOpen ? 'open' : 'closed'}`,
      ...gates.map(({ tx, ty, target, targetName, open }) =>
        `Gate (${tx}, ${ty}) → ${targetName || 'unnamed'} · ${target ?? '?'} · ${open ? 'open' : 'closed'}`),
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
    if (start.disabled || start.hidden || event.detail >= 2) return;
    const entries = list.filter(entry => entry.on).map(({ id, oneShot }) => ({ dungeon: dungeonById(id), oneShot }));
    void session.startList(entries, loot(), bossSpacing.checked, revive.checked);
  });
  stop.addEventListener('click', () => session.stop());
  function show(next) {
    detach();
    session = next;
    list = [];
    bossSpacing.checked = false;
    revive.checked = true;
    shownFacts = undefined;
    detach = session.subscribe(render);
    render(session.snapshot());
  }
  show(session);
  // The list-wide switches, which Hàng ngày runs the list with.
  const settings = () => ({ bossSpacing: bossSpacing.checked, revive: revive.checked });
  return { sync, show, settings };
}
