import { DUNGEONS, dungeonById } from '../routines/dungeon.mjs';
import { QUEUE_MAX, queueEntry, queueProgress } from '../routines/dungeon-queue.mjs';
import { showHolder } from './ui.mjs';

// What each run does, for the player choosing one.
const ABOUT = {
  'lien-tram': 'Từ Tương Dương, tự vào Liên Trảm độ khó Sơ (lượt Thường). Dọn quái, đánh từng boss, rồi ra cổng.',
  'thien-quan': 'Từ Tương Dương, tự tới Truyền Tống và vào Thiên Quan độ khó Sơ (lượt Thường). Nếu đã ở trong, dọn tiếp từ ải hiện tại. Ở cổng mỗi ải, Auto MCT bấm Xác nhận một lần để dùng 1 Hoa Hồng, rồi đánh tiếp khi ải sau tải xong.',
  'doanh-trai': 'Từ Tương Dương, tự tới Truyền Tống và vào Doanh Trại độ khó Sơ (lượt Thường). Nếu đã ở trong, dọn tiếp từ tầng hiện tại. Tầng 5 và 15 dùng Tự Đánh của game, chỉ nhặt tiền, phạm vi 99.',
  'luong-nghi': 'Từ Tương Dương, đội trưởng có thể tự mở lượt Thường độ khó Sơ. Tổ đội tự xác nhận trong game. Dọn 5 lượt Thủ Vệ, đánh Chủ Lưỡng Nghi, rồi ra cổng.',
  'me-cung': 'Từ Tương Dương, tự vào Mê Cung độ khó Sơ (lượt Thường). Nếu đã ở trong, đi tiếp từ tầng hiện tại. Không đánh quái: mỗi tầng thử một trong hai cổng và nhớ cổng nào dẫn lên. Cổng không chuyển bản đồ thì thử cổng còn lại. Tới tầng 16 thì nhận phần thưởng từ NPC rồi về Tương Dương. Chết thì dừng.',
  'van-thu': 'Chỉ vào lượt Thường độ khó Sơ nếu không tốn phí, không cần tổ đội. Đi tới (54, 54) rồi quét đánh mọi quái. Ra cổng khi có báo thưởng, bảng báo đã hạ hết quái, hoặc 4 phút không thấy quái sống.',
};

// How an entry of the running queue stands, as its row shows it.
const MARKS = { running: 'Đang chạy', done: 'Xong', skipped: 'Bỏ qua', stopped: 'Đã dừng' };

// Shows a phó bản session (runner/dungeon-session.mjs) and passes the player's actions to it.
// The player adds phó bản to the session's saved queue with one + button each, as often as wanted, orders the entries,
// removes them, and sets each one's Một chiêu một quái and Hết lượt; every change is saved to the session at once.
// Bắt đầu runs the queue in that order. Giữ khoảng cách với boss and Hồi sinh tại chỗ show the session's saved
// switches, and each change is saved too. While it runs, the queue can't change and each entry shows how it stands.
// `loot` gives the Tự Đánh pickup filter, null with Nhặt đồ off, or undefined while it can't start.
// `lootLabel` says in a few words what that filter picks up.
// `show(session)` shows another account's session in the same controls, with its own saved queue.
export function mountDungeonPanel({ document, session, loot, lootLabel, otherBusy, holder, onChange }) {
  const byId = id => document.getElementById(id);
  const addList = byId('dungeon-add');
  const aboutBox = byId('dungeon-about');
  const listNode = byId('dungeon-list');
  const countNode = byId('dungeon-count');
  const emptyNote = byId('dungeon-empty');
  const clear = byId('dungeon-clear');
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
  const locked = () => busy() || otherBusy();
  let shownFacts = null;
  let detach = () => {};
  // The queue and switches as saved: the session's, or the player's latest change while it is being saved.
  let list = [];
  let settings = { bossSpacing: false, revive: true };
  // While a queue runs, the entries it runs, the one running, and how each before it ended.
  let run = null;
  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const button = (className, text) => {
    const node = make('button', className, text);
    node.type = 'button';
    return node;
  };
  const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

  // One + button per phó bản, made once, each with its help.
  const adds = DUNGEONS.map(dungeon => {
    const item = make('li', 'dadd-item');
    const add = button('dadd');
    add.setAttribute('aria-label', `Thêm ${dungeon.name} (cấp ${dungeon.level}) vào hàng chờ`);
    add.append(make('span', 'dadd-plus', '+'), dungeon.name, make('small', '', String(dungeon.level)));
    const help = button('q', '?');
    help.setAttribute('aria-expanded', 'false');
    help.setAttribute('aria-controls', `dungeon-about-${dungeon.id}`);
    help.setAttribute('aria-label', `Giải thích ${dungeon.name}`);
    const about = make('p', 'hint', ABOUT[dungeon.id]);
    about.id = `dungeon-about-${dungeon.id}`;
    about.hidden = true;
    item.append(add, help);
    addList.append(item);
    aboutBox.append(about);
    add.addEventListener('click', () => {
      if (!add.disabled && !locked() && list.length < QUEUE_MAX) save([...list, queueEntry(dungeon)]);
    });
    return add;
  });

  // One row per entry, by place: rows are added or removed at the end and filled from the entry at their place.
  const rows = [];
  function makeRow() {
    const row = make('li', 'dlist-item dq-item');
    const number = make('span', 'dq-num');
    const name = make('span', 'dq-name');
    const mark = make('span', 'dq-mark');
    mark.hidden = true;
    const up = button('dlist-move', '↑');
    const down = button('dlist-move', '↓');
    const remove = button('dlist-move dq-remove', '×');
    const moves = make('span', 'dlist-moves');
    moves.append(up, down, remove);
    const options = make('span', 'dq-opts');
    const oneWrap = make('label', 'check dq-one');
    const one = make('input');
    one.type = 'checkbox';
    oneWrap.append(one, make('span', '', 'Một chiêu một quái'));
    const repeatWrap = make('label', 'chip dq-repeat');
    const repeat = make('input');
    repeat.type = 'checkbox';
    repeatWrap.append(repeat, make('span', '', 'Hết lượt'));
    options.append(oneWrap, repeatWrap);
    row.append(number, name, mark, moves, options);
    const entry = { row, number, name, mark, up, down, remove, oneWrap, one, repeat };
    const at = () => rows.indexOf(entry);
    const edit = change => {
      const index = at();
      if (index >= 0 && !locked()) save(list.map((item, place) => (place === index ? { ...item, ...change } : item)));
    };
    one.addEventListener('change', () => edit({ oneShot: one.checked }));
    repeat.addEventListener('change', () => edit({ untilUsedUp: repeat.checked }));
    // The moved entry keeps the focus at its new place.
    const move = (step, key) => () => {
      const from = at();
      const to = from + step;
      if (from < 0 || to < 0 || to >= list.length || locked()) return;
      const next = [...list];
      [next[from], next[to]] = [next[to], next[from]];
      save(next);
      const target = rows[to][key].disabled ? rows[to][key === 'up' ? 'down' : 'up'] : rows[to][key];
      target.focus();
    };
    up.addEventListener('click', move(-1, 'up'));
    down.addEventListener('click', move(1, 'down'));
    // The focus goes to the entry that takes its place, else the one before, else the first + button.
    remove.addEventListener('click', () => {
      const index = at();
      if (index < 0 || locked()) return;
      save(list.filter((_, place) => place !== index));
      const after = rows[index] ?? rows[index - 1];
      if (after) after.remove.focus();
      else adds[0].focus();
    });
    return entry;
  }

  function markOf(index) {
    if (!run) return null;
    const ended = run.results[index];
    if (ended) return ended.outcome;
    return index === run.index ? 'running' : null;
  }
  function drawList() {
    const shown = run ? run.queue : list;
    while (rows.length < shown.length) {
      const row = makeRow();
      rows.push(row);
      listNode.append(row.row);
    }
    while (rows.length > shown.length) rows.pop().row.remove();
    shown.forEach(({ id, oneShot, untilUsedUp }, index) => {
      const row = rows[index];
      const dungeon = dungeonById(id);
      const name = dungeon?.name ?? id;
      const place = `${name} (số ${index + 1})`;
      setText(row.number, `${index + 1}.`);
      setText(row.name, name);
      row.one.checked = oneShot === true;
      // Mê Cung fights nothing.
      row.oneWrap.hidden = dungeon?.maze === true || dungeon?.ordered === true;
      row.repeat.checked = untilUsedUp === true;
      row.up.setAttribute('aria-label', `Đưa ${place} lên`);
      row.down.setAttribute('aria-label', `Đưa ${place} xuống`);
      row.remove.setAttribute('aria-label', `Bỏ ${place} khỏi hàng chờ`);
      const mark = markOf(index);
      row.mark.hidden = !mark;
      if (mark) {
        row.mark.dataset.state = mark;
        const passes = run.results[index]?.passes;
        setText(row.mark, mark === 'done' && untilUsedUp && passes ? `${MARKS.done} ${passes} lần` : MARKS[mark]);
      }
      if (mark === 'running') row.row.setAttribute('aria-current', 'step');
      else row.row.removeAttribute('aria-current');
    });
    setText(countNode, shown.length ? `(${shown.length})` : '');
    emptyNote.hidden = shown.length > 0;
  }
  function save(next) {
    list = next;
    drawList();
    sync();
    Promise.resolve(session.saveList(list)).catch(() => {});
  }

  function sync() {
    const held = locked();
    revive.disabled = bossSpacing.disabled = check.disabled = start.disabled = held;
    for (const add of adds) add.disabled = held || list.length >= QUEUE_MAX;
    clear.disabled = held || !list.length;
    rows.forEach((row, index) => {
      row.one.disabled = row.repeat.disabled = row.remove.disabled = held;
      row.up.disabled = held || index === 0;
      row.down.disabled = held || index === rows.length - 1;
    });
    lootLink.disabled = busy();
    lootText.textContent = lootLabel();
    showHolder(lockNote, busy() ? null : holder());
  }
  function render({
    phase, message, progress: counts, queue = [], index = 0, pass = 1, count = null, results: ended = [], list: savedList,
    bossSpacing: runningSpacing, revive: runningRevive, settings: savedSettings, facts: found,
  }) {
    const focused = document.activeElement;
    if (savedList && JSON.stringify(savedList) !== JSON.stringify(list)) list = savedList;
    if (savedSettings && JSON.stringify(savedSettings) !== JSON.stringify(settings)) settings = savedSettings;
    run = phase !== 'off' && queue.length ? { queue, index, results: ended } : null;
    // While a queue runs, the switches shown are the ones it started with.
    bossSpacing.checked = run ? runningSpacing === true : settings.bossSpacing === true;
    revive.checked = run ? runningRevive !== false : settings.revive !== false;
    drawList();
    queueLine.textContent = run ? queueProgress(queue, index, pass, count) : '';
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
    void session.startQueue(loot(), settings.bossSpacing, settings.revive);
  });
  function saveSettings(next) {
    settings = next;
    bossSpacing.checked = settings.bossSpacing;
    revive.checked = settings.revive;
    Promise.resolve(session.saveSettings(settings)).catch(() => {});
  }
  bossSpacing.addEventListener('change', () => {
    if (!locked()) saveSettings({ ...settings, bossSpacing: bossSpacing.checked });
  });
  revive.addEventListener('change', () => {
    if (!locked()) saveSettings({ ...settings, revive: revive.checked });
  });
  stop.addEventListener('click', () => session.stop());
  // Empties the queue; the first + button keeps the focus.
  clear.addEventListener('click', () => {
    if (clear.disabled || locked() || !list.length) return;
    save([]);
    adds[0].focus();
  });
  function show(next) {
    detach();
    session = next;
    list = [];
    settings = { bossSpacing: false, revive: true };
    run = null;
    shownFacts = undefined;
    detach = session.subscribe(render);
    render(session.snapshot());
  }
  show(session);
  return { sync, show };
}
