import { MISSIONS, missionById } from '../routines/mission.mjs';
import { showHolder } from './ui.mjs';

// What each run does, for the player choosing one.
const ABOUT = {
  daily: 'Nhận ở Trưởng Lão, đánh quái của nhiệm vụ, rồi trả, tới hết 20 lần hôm nay.',
  weekly: 'Nhận ở Trưởng Lão ở mức thưởng hiện có, đánh quái của nhiệm vụ, rồi trả, tới hết 200 lần tuần này.',
};

// What each Tăng phần thưởng choice spends, for a daily. Each press costs one Thưởng Phạt Lệnh.
const RAISE_ABOUT = {
  off: 'Nhận ở mức thưởng game cho, không tốn Thưởng Phạt Lệnh.',
  prize: 'Chỉ ở lần 10 và 20, khi phần thưởng có vật phẩm: bấm Tăng phần thưởng tới khi có Chân Long Đồng Nhân hoặc mức 10. Mỗi lần bấm tốn 1 Thưởng Phạt Lệnh.',
  top: 'Mỗi lần nhận, bấm Tăng phần thưởng tới mức 10 hoặc hết Thưởng Phạt Lệnh. Mỗi lần bấm tốn 1 cái, thường khoảng 5 cái một lần.',
};

// Shows a Nhiệm vụ session (runner/mission-session.mjs) and passes the player's actions to it. Tăng phần thưởng and
// Chỉ làm lần 10, 20 show the session's saved choices, and every change is saved to the session at once.
// `loot` gives the Tự Đánh pickup filter, null with Nhặt đồ off, or undefined while it can't start.
// `lootLabel` says in a few words what that filter picks up.
// `show(session)` shows another account's session in the same controls.
export function mountMissionPanel({ document, session, loot, lootLabel, otherBusy, holder, onChange }) {
  const byId = id => document.getElementById(id);
  const choice = byId('mission-choice');
  const raise = byId('mission-raise');
  const skip = byId('mission-skip');
  const start = byId('start-mission');
  const stop = byId('stop-mission');
  const progress = byId('mission-progress');
  const status = byId('mission-status');
  const badge = byId('mission-state');
  const lockNote = byId('mission-lock');
  const about = byId('mission-about');
  const raiseAbout = byId('mission-raise-about');
  const lootText = byId('mission-loot');
  const lootLink = lootText.nextElementSibling;
  const busy = () => session.busy();
  let detach = () => {};
  // The choices as shown: the session's saved ones, or the player's latest change while it is being saved.
  let settings = { raise: 'off', skip: false };

  for (const mission of MISSIONS) {
    const option = document.createElement('option');
    option.value = mission.id;
    option.textContent = mission.label;
    choice.append(option);
  }

  function sync() {
    const locked = busy() || otherBusy();
    choice.disabled = start.disabled = locked;
    // Only a daily's reward level can be raised.
    const raises = missionById(choice.value)?.raises === true;
    raise.disabled = locked || !raises;
    // Only a daily has the 10th and 20th rounds to keep.
    skip.disabled = locked || !missionById(choice.value)?.milestones;
    lootLink.disabled = busy();
    about.textContent = ABOUT[choice.value] ?? '';
    raiseAbout.textContent = raises ? RAISE_ABOUT[raise.value] ?? '' : 'Nhiệm vụ tuần giữ mức thưởng đang có.';
    lootText.textContent = lootLabel();
    showHolder(lockNote, busy() ? null : holder());
  }
  function render({ phase, message, progress: shown, missionId, raise: raising, skip: skipping, settings: saved }) {
    const focused = document.activeElement;
    if (saved && JSON.stringify(saved) !== JSON.stringify(settings)) settings = saved;
    // The mission running is the one chosen, with the choices it started with.
    if (phase !== 'off' && missionId) {
      choice.value = missionId;
      raise.value = raising ?? 'off';
      skip.checked = skipping === true;
    } else {
      raise.value = settings.raise;
      skip.checked = settings.skip === true;
    }
    badge.textContent = {
      starting: 'Đang khởi động', walk: 'Đang đi', talk: 'Nói chuyện NPC', reward: 'Tăng thưởng', buy: 'Đang mua', hunt: 'Đang đánh', catch: 'Đang bắt', abandon: 'Đang hủy', stopping: 'Đang dừng', off: 'Tắt',
    }[phase];
    badge.dataset.mode = phase === 'off' ? 'off' : 'on';
    badge.hidden = phase === 'off';
    if (message !== status.textContent) status.textContent = message;
    progress.textContent = shown;
    start.hidden = phase !== 'off';
    stop.hidden = phase === 'off';
    stop.disabled = phase === 'stopping';
    sync();
    if ((focused === start && start.hidden) || (focused === stop && (stop.hidden || stop.disabled))) status.focus();
    onChange();
  }

  start.addEventListener('click', event => {
    const mission = missionById(choice.value);
    if (start.disabled || start.hidden || event.detail >= 2 || !mission) return;
    void session.start(mission, loot(), mission.raises ? settings.raise : 'off', !!mission.milestones && settings.skip === true);
  });
  function save(next) {
    settings = next;
    raise.value = settings.raise;
    skip.checked = settings.skip;
    sync();
    Promise.resolve(session.saveSettings(settings)).catch(() => {});
  }
  choice.addEventListener('change', sync);
  raise.addEventListener('change', () => save({ ...settings, raise: raise.value }));
  skip.addEventListener('change', () => save({ ...settings, skip: skip.checked }));
  stop.addEventListener('click', () => session.stop());
  function show(next) {
    detach();
    session = next;
    choice.selectedIndex = 0;
    settings = { raise: 'off', skip: false };
    detach = session.subscribe(render);
    render(session.snapshot());
  }
  show(session);
  return { sync, show };
}
