import { queueLabel } from '../routines/dungeon-queue.mjs';
import { missionById } from '../routines/mission.mjs';
import { spotLabel } from '../routines/travel.mjs';
import { setText, summaryParts } from './combat-view.mjs';
import { arenaSummary, assassinSummary, escortSummary, missionSummary } from './settings-list.mjs';
import { showHolder } from './ui.mjs';

// What each Tăng phần thưởng choice spends, for Nhiệm vụ ngày. Each press costs one Thưởng Phạt Lệnh.
const RAISE_ABOUT = {
  off: 'Nhận ở mức thưởng game cho, không tốn Thưởng Phạt Lệnh.',
  prize: 'Chỉ ở lần 10 và 20, khi phần thưởng có vật phẩm: bấm Tăng phần thưởng tới khi có Chân Long Đồng Nhân hoặc mức 10. Mỗi lần bấm tốn 1 Thưởng Phạt Lệnh.',
  top: 'Mỗi lần nhận, bấm Tăng phần thưởng tới mức 10 hoặc hết Thưởng Phạt Lệnh. Mỗi lần bấm tốn 1 cái, thường khoảng 5 cái một lần.',
};

// Runs one Nhiệm vụ with its saved choices, as the chain does: only a daily raises its reward and skips rounds.
const runMission = id => ({ mission }, loot) => {
  const chosen = missionById(id);
  const { raise, skip } = mission.snapshot().settings;
  return mission.start(chosen, loot, chosen.raises ? raise : 'off', !!chosen.milestones && skip === true);
};

// Each Hàng ngày row by step id. `routine` names the account's session the row runs alone, as panel.mjs names it for
// who holds the character; `run(sessions, loot)` starts that session as its own button used to; `summary(sessions)`
// gives the row's line, as summary parts or a text; `goto` and `focus` say where that line leads, the tab and the
// element (data-goto, wired by ui.mjs); `stop` and `live` are the ids of the row's Dừng, which the running bar stands in
// for, and of its status line. Nhận quà moves nothing, so it is `free`: no routine holds it and it holds none. Về chỗ
// luyện rồi Tự Đánh runs only in the chain, so it has no Chạy.
const ROWS = {
  daily: {
    routine: 'mission', run: runMission('daily'), stop: 'stop-mission', live: 'mission-status', goto: 'settings', focus: 'set-mission-head',
    summary: ({ mission }) => {
      const parts = missionSummary(mission.snapshot().settings);
      return parts.length ? parts : 'Tới hết lượt hôm nay';
    },
  },
  weekly: {
    routine: 'mission', run: runMission('weekly'), stop: 'stop-mission-weekly', live: 'mission-weekly-status', goto: 'settings', focus: 'set-mission-head',
    summary: () => 'Tới hết lượt tuần này',
  },
  dungeons: {
    // The saved queue, with the saved Giữ khoảng cách với boss and Hồi sinh tại chỗ, as the Phó bản tab's Bắt đầu runs it.
    routine: 'dungeon', stop: 'stop-dungeon-row', live: 'dungeon-row-status', goto: 'dungeon', focus: 'dungeon-list-label',
    run: ({ dungeon }, loot) => {
      const { bossSpacing, revive } = dungeon.snapshot().settings;
      return dungeon.startQueue(loot, bossSpacing, revive);
    },
    summary: ({ dungeon }) => queueLabel(dungeon.snapshot().list) || 'Hàng chờ trống',
    empty: ({ dungeon }) => !dungeon.snapshot().list.length,
  },
  escort: {
    routine: 'escort', run: ({ escort }) => escort.start(), stop: 'stop-escort', live: 'escort-status', goto: 'settings', focus: 'set-escort-head',
    summary: ({ escort }) => escortSummary(escort.snapshot().settings),
  },
  assassin: {
    routine: 'assassin', run: ({ assassin }) => assassin.start(), stop: 'stop-assassin', live: 'assassin-status', goto: 'settings', focus: 'set-assassin-head',
    summary: ({ assassin }) => {
      const parts = assassinSummary(assassin.snapshot().settings);
      return parts.length ? parts : 'Lượt miễn phí, không tốn TPoint';
    },
  },
  arena: {
    routine: 'arena', run: ({ arena }) => arena.start(), stop: 'stop-arena', live: 'arena-status', goto: 'settings', focus: 'set-arena-head',
    summary: ({ arena }) => arenaSummary(arena.snapshot().settings),
  },
  gifts: {
    routine: 'gift', free: true, run: ({ gift }) => gift.start(), stop: 'stop-gifts', live: 'gifts-status',
    summary: () => 'Điểm danh, Hoạt động, rương Năng động',
  },
  train: {
    goto: 'train',
    summary: ({ training }) => {
      const spot = training.snapshot()?.spot;
      return spot ? `Chỗ luyện: ${spotLabel(spot)}` : 'Chưa có. Bắt đầu Tự Đánh ở chỗ luyện một lần.';
    },
  },
};

// Shows a Hàng ngày session (runner/daily-session.mjs) as one row per step, in the chain's order, and passes the
// player's actions to it and to each step's own session. A row's tick box puts the step in the chain, saved to the
// session at once, and the dock's Bắt đầu runs the ticked ones in turn. A row's Chạy runs only that step's session now,
// ticked or not, with its saved choices; while it runs, the row shows its status and Dừng stops it. A row's line under
// the name sums up its choices and opens where they are changed. This module also shows and saves Cài đặt › Nhiệm vụ,
// the Nhiệm vụ session's saved Tăng phần thưởng and Chỉ làm lần 10, 20, which both a row and the chain use.
// `sessions()` gives the account's sessions shown (runner/account-sessions.mjs). `loot` gives the Tự Đánh pickup
// filter, null with Nhặt đồ off, or undefined while it can't start. `otherBusy(routine)` says a routine other than
// `routine` controls the character, and `holder(routine)` names it. `show(session)` shows another account's sessions
// in the same controls.
export function mountDailyPanel({ document, session, sessions, loot, otherBusy, holder, onChange }) {
  const byId = id => document.getElementById(id);
  const listNode = byId('daily-steps');
  const start = byId('start-daily');
  const startLabel = byId('daily-start-label');
  const stop = byId('stop-daily');
  const dockNote = byId('daily-dock-note');
  const progress = byId('daily-progress');
  const status = byId('daily-status');
  const results = byId('daily-results');
  const badge = byId('daily-state');
  const raise = byId('mission-raise');
  const raiseAbout = byId('mission-raise-about');
  const skip = byId('mission-skip');
  const busy = () => session.busy();
  let detach = () => {};
  // The choices as shown: the sessions' saved ones, or the player's latest change while it is being saved.
  let settings = { on: {} };
  let missionSettings = { raise: 'off', skip: false };
  let steps = [];
  let running = null;

  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const button = (className, ...content) => {
    const node = make('button', className);
    node.type = 'button';
    node.append(...content);
    return node;
  };
  const icon = name => {
    const node = make('span', name);
    node.setAttribute('aria-hidden', 'true');
    return node;
  };

  // Every row is made once, so the running bar and the links find their buttons; a row whose step the account's chain
  // doesn't have, such as Liên Đấu 3vs3 in the extension, stays hidden.
  const rows = new Map(Object.entries(ROWS).map(([id, spec]) => {
    const row = make('li', 'job');
    row.dataset.id = id;
    row.hidden = true;
    const input = make('input');
    input.type = 'checkbox';
    input.name = `daily-on-${id}`;
    const name = make('span', 'job-name');
    const sum = spec.goto ? button('job-sum') : make('span', 'job-sum');
    if (spec.goto) sum.dataset.goto = spec.goto;
    if (spec.focus) sum.dataset.focus = spec.focus;
    row.append(input, name, sum);
    input.addEventListener('change', () => save({ ...settings, on: { ...settings.on, [id]: input.checked } }));
    const parts = { spec, row, input, name, sum, shownSum: null };
    if (spec.run) {
      parts.run = button('job-run', icon('i-play'), 'Chạy');
      parts.stop = button('job-run is-stop', icon('i-stop'), 'Dừng');
      parts.stop.id = spec.stop;
      parts.stop.hidden = true;
      parts.live = make('p', 'job-live');
      parts.live.id = spec.live;
      parts.live.setAttribute('role', 'status');
      parts.live.tabIndex = -1;
      parts.live.hidden = true;
      row.append(parts.run, parts.stop, parts.live);
      parts.run.addEventListener('click', event => {
        if (parts.run.disabled || parts.run.hidden || event.detail >= 2) return;
        void spec.run(sessions(), loot());
      });
      parts.stop.addEventListener('click', () => sessions()[spec.routine].stop());
    }
    return [id, parts];
  }));

  // The rows in the chain's order, moved only when its steps differ.
  function orderRows(next) {
    if (next.map(({ id }) => id).join() === steps.map(({ id }) => id).join()) return;
    steps = next;
    const shown = steps.filter(({ id }) => rows.has(id));
    for (const [id, { row }] of rows) row.hidden = !shown.some(step => step.id === id);
    for (const { id, label } of shown) {
      const { input, name } = rows.get(id);
      name.textContent = label;
      input.setAttribute('aria-label', label);
    }
    listNode.replaceChildren(...shown.map(({ id }) => rows.get(id).row), ...[...rows.values()].filter(({ row }) => row.hidden).map(({ row }) => row));
  }
  const labelOf = id => steps.find(step => step.id === id)?.label ?? id;

  function save(next) {
    settings = next;
    sync();
    Promise.resolve(session.saveSettings(settings)).catch(() => {});
  }
  function saveMission(next) {
    missionSettings = next;
    sync();
    Promise.resolve(sessions().mission.saveSettings(missionSettings)).catch(() => {});
  }

  // A row's run: whether it runs now, and the status its session last gave for it. A Nhiệm vụ row shows the run of its
  // own mission, with its progress.
  function rowRun({ routine }, id, all) {
    const snap = all[routine].snapshot();
    const own = routine !== 'mission' || snap.missionId === id;
    const message = !own ? '' : routine === 'mission' ? [snap.progress, snap.message].filter(Boolean).join(' · ') : snap.message ?? '';
    return { live: own && snap.phase !== 'off', stopping: snap.phase === 'stopping', message, snap };
  }
  function drawRow(id, parts, all) {
    const { spec, row, input, sum, run, stop: rowStop, live: line } = parts;
    input.checked = settings.on[id] === true;
    input.disabled = busy() || otherBusy('daily');
    if (id === running) row.setAttribute('aria-current', 'step');
    else row.removeAttribute('aria-current');
    let waiting = null;
    if (run) {
      const focused = document.activeElement;
      const { live, stopping, message, snap } = rowRun(spec, id, all);
      // A step waits on a routine that holds the character, or on the other Nhiệm vụ. Within a running chain it isn't
      // waiting: the chain runs it in turn.
      const sharing = !live && all[spec.routine].busy();
      if (!spec.free && !live && !busy()) waiting = sharing ? labelOf(snap.missionId) : holder(spec.routine);
      row.toggleAttribute('data-live', live);
      run.hidden = live;
      run.disabled = (!spec.free && (otherBusy(spec.routine) || sharing)) || !!spec.empty?.(all);
      rowStop.hidden = !live;
      rowStop.disabled = stopping;
      setText(line, message);
      line.hidden = !message;
      if ((focused === run && run.hidden) || (focused === rowStop && (rowStop.hidden || rowStop.disabled))) (line.hidden ? input : line).focus();
    }
    const shown = waiting ? `Chờ ${waiting} dừng` : spec.summary(all);
    const key = JSON.stringify(shown);
    if (parts.shownSum === key) return;
    parts.shownSum = key;
    sum.replaceChildren(typeof shown === 'string' ? shown : summaryParts(document, shown));
  }

  // Cài đặt › Nhiệm vụ shows the saved choices, or while a daily runs, the ones it started with.
  function drawMission(all) {
    const { phase, missionId, raise: raising, skip: skipping } = all.mission.snapshot();
    const daily = phase !== 'off' && missionById(missionId)?.raises;
    raise.value = daily ? raising ?? 'off' : missionSettings.raise;
    skip.checked = daily ? skipping === true : missionSettings.skip === true;
    raise.disabled = skip.disabled = all.mission.busy() || otherBusy('mission');
    setText(raiseAbout, RAISE_ABOUT[raise.value] ?? '');
  }

  function sync() {
    const all = sessions();
    const ticked = steps.filter(({ id }) => settings.on[id] === true).length;
    start.disabled = busy() || otherBusy('daily') || !ticked;
    setText(startLabel, `Bắt đầu ${ticked} việc`);
    showHolder(dockNote, busy() ? null : holder('daily'));
    for (const [id, parts] of rows) drawRow(id, parts, all);
    drawMission(all);
  }
  function render({ phase, message, steps: shownSteps = [], settings: savedSettings, queue = [], index = 0, stepId, results: ended = [] }) {
    const focused = document.activeElement;
    orderRows(shownSteps);
    if (savedSettings && JSON.stringify(savedSettings) !== JSON.stringify(settings)) settings = savedSettings;
    running = phase !== 'off' ? stepId : null;
    progress.textContent = running ? `Bước ${index + 1}/${queue.length}: ${labelOf(running)}` : '';
    results.hidden = !ended.length;
    results.replaceChildren(...ended.map(({ id, message: line }) => make('li', '', `${labelOf(id)}: ${line}`)));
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
  // The Nhiệm vụ and Nhận quà sessions have no panel of their own, so their rows hear of them here. A Nhiệm vụ run
  // controls the character, so the other panels hear of it too.
  const renderMission = ({ settings: saved }) => {
    if (saved && JSON.stringify(saved) !== JSON.stringify(missionSettings)) missionSettings = saved;
    sync();
    onChange();
  };

  start.addEventListener('click', event => {
    if (start.disabled || start.hidden || event.detail >= 2) return;
    const { bossSpacing, revive } = sessions().dungeon.snapshot().settings;
    void session.start(loot(), bossSpacing, revive);
  });
  stop.addEventListener('click', () => session.stop());
  raise.addEventListener('change', () => saveMission({ ...missionSettings, raise: raise.value }));
  skip.addEventListener('change', () => saveMission({ ...missionSettings, skip: skip.checked }));
  function show(next) {
    detach();
    session = next;
    settings = { on: {} };
    const { mission, gift } = sessions();
    missionSettings = mission.snapshot().settings ?? { raise: 'off', skip: false };
    const detachers = [mission.subscribe(renderMission), gift.subscribe(sync), session.subscribe(render)];
    detach = () => detachers.forEach(off => off());
    render(session.snapshot());
  }
  show(session);
  return { sync, show };
}
