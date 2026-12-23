import { showHolder } from './ui.mjs';

// What each step does, for the player choosing them. A step without a line here shows none.
const ABOUT = {
  daily: 'Như tab Nhiệm vụ: làm Nhiệm vụ ngày tới hết lượt hôm nay.',
  weekly: 'Như tab Nhiệm vụ: làm Nhiệm vụ tuần tới hết lượt tuần này.',
  dungeons: 'Chạy hàng chờ của tab Phó bản, theo thứ tự và cài đặt ở đó, kể cả các dòng Hết lượt.',
  escort: 'Như Vận tiêu trong tab Khác: đi tiêu cá nhân tới hết lượt hôm nay, hoặc chờ lời mời vận tiêu bang hội 2 phút, với lựa chọn đã lưu ở đó.',
  assassin: 'Như Thích Khách trong tab Khác: nhận và làm Thích Khách tới hết lượt miễn phí hôm nay, với lựa chọn đã lưu ở đó.',
  arena: 'Như Liên Đấu 3vs3 trong tab Khác: cùng hai tài khoản kia lập nhóm và đánh tới hết giờ mở hoặc đủ chân khí hôm nay, với lựa chọn đã lưu ở đó. Hai tài khoản kia cũng phải chạy Liên Đấu 3vs3.',
  gifts: 'Như nút Nhận quà trong tab Khác: nhận mọi quà miễn phí trong Điểm danh và Hoạt động, cả rương Năng động các bước trước vừa đạt.',
  train: 'Đi về chỗ luyện đã lưu rồi bắt đầu Tự Đánh với cài đặt của tab Tự Đánh.',
};

// What each Tăng phần thưởng choice spends, for Nhiệm vụ ngày. Each press costs one Thưởng Phạt Lệnh.
const RAISE_ABOUT = {
  off: 'Nhận ở mức thưởng game cho, không tốn Thưởng Phạt Lệnh.',
  prize: 'Chỉ ở lần 10 và 20, khi phần thưởng có vật phẩm: bấm Tăng phần thưởng tới khi có Chân Long Đồng Nhân hoặc mức 10. Mỗi lần bấm tốn 1 Thưởng Phạt Lệnh.',
  top: 'Mỗi lần nhận, bấm Tăng phần thưởng tới mức 10 hoặc hết Thưởng Phạt Lệnh. Mỗi lần bấm tốn 1 cái, thường khoảng 5 cái một lần.',
};

// Shows a Hàng ngày session (runner/daily-session.mjs) and passes the player's actions to it. The player turns steps
// on, saved to the session, and picks Nhiệm vụ ngày's Tăng phần thưởng and Chỉ làm lần 10, 20, which are the Nhiệm vụ
// session's saved choices, so the Nhiệm vụ tab shows the same; every change is saved at once.
// `missionSession` gives the Nhiệm vụ session (runner/mission-session.mjs) of the account shown.
// `loot` gives the Tự Đánh pickup filter, null with Nhặt đồ off, or undefined while it can't start, and `lootLabel` says
// in a few words what it picks up. `dungeonSettings` gives the Phó bản session's saved { bossSpacing, revive },
// `dungeonLabel` names the entries of the Phó bản queue, and `spotLabel` the saved training spot.
// `show(session)` shows another account's session in the same controls, with its own saved choices.
export function mountDailyPanel({
  document, session, missionSession, loot, lootLabel, dungeonSettings, dungeonLabel, spotLabel, otherBusy, holder, onChange,
}) {
  const byId = id => document.getElementById(id);
  const listNode = byId('daily-steps');
  const raise = byId('daily-raise');
  const raiseAbout = byId('daily-raise-about');
  const skip = byId('daily-skip');
  const start = byId('start-daily');
  const stop = byId('stop-daily');
  const progress = byId('daily-progress');
  const status = byId('daily-status');
  const results = byId('daily-results');
  const badge = byId('daily-state');
  const lockNote = byId('daily-lock');
  const lootText = byId('daily-loot');
  const dungeonText = byId('daily-dungeons');
  const spotText = byId('daily-spot');
  const links = [lootText, dungeonText, spotText].map(node => node.nextElementSibling);
  const busy = () => session.busy();
  let detach = () => {};
  let detachMission = () => {};
  // The choices as shown: the sessions' saved ones, or the player's latest change while it is being saved.
  let settings = { on: {} };
  let missionSettings = { raise: 'off', skip: false };
  let steps = [];
  let rows = new Map();
  let running = null;

  // One row per step, made again only when the session's steps differ.
  function buildRows(next) {
    if (next.map(({ id }) => id).join() === steps.map(({ id }) => id).join()) return;
    steps = next;
    rows = new Map(steps.map(({ id, label }) => {
      const row = document.createElement('li');
      row.className = 'dlist-item';
      row.dataset.id = id;
      const wrap = document.createElement('label');
      wrap.className = 'check dlist-on';
      const input = document.createElement('input');
      input.type = 'checkbox';
      const name = document.createElement('span');
      name.textContent = label;
      wrap.append(input, name);
      row.append(wrap);
      if (ABOUT[id]) {
        const about = document.createElement('p');
        about.className = 'about dlist-about';
        about.textContent = ABOUT[id];
        row.append(about);
      }
      input.addEventListener('change', () => save({ ...settings, on: { ...settings.on, [id]: input.checked } }));
      return [id, { row, input }];
    }));
    listNode.replaceChildren(...[...rows.values()].map(({ row }) => row));
  }
  function drawSettings() {
    for (const [id, { row, input }] of rows) {
      input.checked = settings.on[id] === true;
      if (id === running) row.setAttribute('aria-current', 'step');
      else row.removeAttribute('aria-current');
    }
    raise.value = missionSettings.raise;
    skip.checked = missionSettings.skip === true;
  }
  function save(next) {
    settings = next;
    drawSettings();
    sync();
    Promise.resolve(session.saveSettings(settings)).catch(() => {});
  }
  function saveMission(next) {
    missionSettings = next;
    drawSettings();
    sync();
    Promise.resolve(missionSession().saveSettings(missionSettings)).catch(() => {});
  }
  function renderMission({ settings: saved } = {}) {
    if (!saved || JSON.stringify(saved) === JSON.stringify(missionSettings)) return;
    missionSettings = saved;
    drawSettings();
    sync();
  }

  function sync() {
    const locked = busy() || otherBusy();
    for (const { input } of rows.values()) input.disabled = locked;
    // Only Nhiệm vụ ngày's reward level can be raised.
    raise.disabled = skip.disabled = locked || settings.on.daily !== true;
    start.disabled = locked;
    for (const link of links) link.disabled = busy();
    raiseAbout.textContent = RAISE_ABOUT[raise.value] ?? '';
    lootText.textContent = lootLabel();
    dungeonText.textContent = dungeonLabel();
    spotText.textContent = spotLabel();
    showHolder(lockNote, busy() ? null : holder());
  }
  const labelOf = id => steps.find(step => step.id === id)?.label ?? id;
  function render({ phase, message, steps: shownSteps = [], settings: savedSettings, queue = [], index = 0, stepId, results: ended = [] }) {
    const focused = document.activeElement;
    buildRows(shownSteps);
    if (savedSettings && JSON.stringify(savedSettings) !== JSON.stringify(settings)) settings = savedSettings;
    running = phase !== 'off' ? stepId : null;
    drawSettings();
    progress.textContent = running ? `Bước ${index + 1}/${queue.length}: ${labelOf(running)}` : '';
    results.hidden = !ended.length;
    results.replaceChildren(...ended.map(({ id, message: line }) => {
      const item = document.createElement('li');
      item.textContent = `${labelOf(id)}: ${line}`;
      return item;
    }));
    badge.textContent = { on: 'Đang chạy', stopping: 'Đang dừng', off: 'Tắt' }[phase];
    badge.dataset.mode = phase === 'off' ? 'off' : 'on';
    badge.hidden = phase === 'off';
    if (message !== status.textContent) status.textContent = message;
    start.hidden = phase !== 'off';
    stop.hidden = phase === 'off';
    stop.disabled = phase === 'stopping';
    sync();
    if ((focused === start && start.hidden) || (focused === stop && (stop.hidden || stop.disabled))) status.focus();
    onChange();
  }

  start.addEventListener('click', event => {
    if (start.disabled || start.hidden || event.detail >= 2) return;
    const { bossSpacing, revive } = dungeonSettings();
    void session.start(loot(), bossSpacing, revive);
  });
  raise.addEventListener('change', () => saveMission({ ...missionSettings, raise: raise.value }));
  skip.addEventListener('change', () => saveMission({ ...missionSettings, skip: skip.checked }));
  stop.addEventListener('click', () => session.stop());
  function show(next) {
    detach();
    detachMission();
    session = next;
    settings = { on: {} };
    missionSettings = missionSession().snapshot()?.settings ?? { raise: 'off', skip: false };
    detachMission = missionSession().subscribe(renderMission);
    detach = session.subscribe(render);
    render(session.snapshot());
  }
  show(session);
  return { sync, show };
}
