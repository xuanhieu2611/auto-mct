import { entryFor, npcStop, quoteProblem, spotLabel } from '../routines/travel.mjs';
import { createWalkRetry } from './walk-retry.mjs';

export const APPROVAL_MS = 30000;
// A patient trip, like the walk back after a death sends the character to town, starts while the map may
// still be loading. A command the page says is worth another try is sent again this often, this many times.
const PATIENT_TRIES = 30;
const PATIENT_RETRY_MS = 1000;

// Walks back to a saved spot. A spot on a map with no portal in first walks to the NPC that sends
// players there, reads that floor's exact cost, and, for a floor that asks, waits for a one-time approval before the teleport.
// `walker` runs the leased travel page; `teleport` runs the one-shot NPC page.
// `start` resolves with whether the character arrived, and the trip's last message. The spot is always a training spot,
// so the last walk hands over to Tự Đánh once near it (see travelPage's `handOver`).
export function createReturnTrip({ walker, teleport, onState }) {
  let session = null;
  let state = { phase: 'off', message: '', quote: null };
  const update = patch => { state = { ...state, ...patch }; onState(state); };
  function finish(s, message, arrived = false) {
    if (session !== s) return;
    clearTimeout(s.timer);
    session = null;
    s.arrived = arrived;
    update({ phase: 'off', message, quote: null });
  }
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  // Sends a walker command, and when patient sends it again while the page asks for another try.
  async function patiently(s, name, settings, patient = s.patient) {
    for (let tries = 1; ; tries++) {
      const result = await walker.command(s.target, s.id, name, settings);
      if (!patient || !result.retry || tries >= PATIENT_TRIES || s.stopping) return result;
      update({ message: `${result.message} Đang chờ game…` });
      await pause(PATIENT_RETRY_MS);
    }
  }

  // One leg of the trip, walked again after the game or server halts the character. A walk started again
  // waits out the halt's last step. Resolves with the page's final result, or null if stopped.
  async function walk(s, destination) {
    const retry = createWalkRetry();
    for (let first = true; ; first = false) {
      const result = await leasedWalk(s, destination, s.patient || !first);
      if (!result || !await retry.wait(result, message => update({ message }), () => s.stopping)) return result;
      if (s.stopping) return null;
    }
  }

  // One leased walk. Resolves with the page's final result, or null if stopped or disconnected.
  async function leasedWalk(s, destination, patient) {
    let result = await patiently(s, 'start', destination, patient);
    s.vipPending = result.vipPending === true;
    if (s.stopping) {
      if (result.active) await walker.command(s.target, s.id, 'stop').catch(() => null);
      return null;
    }
    if (!result.active) return result;
    s.walking = true;
    try {
      for (;;) {
        await pause(500);
        if (s.stopping) {
          result = await walker.command(s.target, s.id, 'stop').catch(() => null);
          return null;
        }
        result = await walker.command(s.target, s.id, 'status');
        s.vipPending = result.vipPending === true;
        if (!result.active) return result;
        update({ message: result.message });
      }
    } finally {
      s.walking = false;
    }
  }

  function approval(s) {
    return new Promise(resolve => {
      s.decide = resolve;
      s.timer = setTimeout(() => resolve(false), APPROVAL_MS);
    });
  }

  async function run(s, spot) {
    const { target, message } = await walker.prepare();
    if (s.stopping) return finish(s, 'Đã hủy.');
    if (!target) return finish(s, message);
    if (target.characterId !== spot.characterId || target.origin !== spot.origin) {
      return finish(s, 'Điểm này được lưu cho nhân vật hoặc máy chủ khác.');
    }
    s.target = target;
    const entry = entryFor(spot.sceneId);
    if (entry) {
      const here = await patiently(s, 'here');
      if (s.stopping) return finish(s, 'Đã hủy.');
      if (!here.spot) return finish(s, here.message);
      if (here.spot.sceneId !== spot.sceneId) {
        update({ phase: 'on', message: `Đang đi tới ${entry.npcName} ở ${entry.npcSceneName}…` });
        const atNpc = await walk(s, npcStop(spot, entry));
        if (!atNpc) return finish(s, 'Đã dừng. Nhân vật đứng lại ở ô hiện tại.');
        if (!atNpc.arrived) return finish(s, atNpc.message);

        update({ phase: 'reading', message: `Đang hỏi giá ${entry.npcName}…` });
        const read = await teleport.command(target, s.id, 'quote', entry);
        if (s.stopping) return finish(s, 'Đã hủy. Chưa gửi gì.');
        const problem = read.quote ? quoteProblem(read.quote, entry) : read.message;
        if (problem) return finish(s, problem);
        const { quote } = read;
        // Only a floor the user hasn't let go unattended asks first, whatever its cost.
        // The enter step still re-reads the menu and sends nothing unless the cost is unchanged.
        if (entry.approval) {
          update({ phase: 'approval', quote, message: `Duyệt dịch chuyển tới ${quote.name} trong ${APPROVAL_MS / 1000} giây.` });
          const approved = await approval(s);
          clearTimeout(s.timer);
          s.decide = null;
          if (s.stopping || !approved) return finish(s, approved === false && !s.stopping ? 'Hết thời gian duyệt. Chưa gửi gì.' : 'Đã hủy. Chưa gửi gì.');
        }

        update({ phase: 'entering', quote: null, message: `Đang dịch chuyển tới ${quote.name}…` });
        const entered = await teleport.command(target, s.id, 'enter', { ...entry, cost: quote.cost });
        if (!entered.entered) return finish(s, entered.message);
        if (s.stopping) return finish(s, `${entered.message} Đã dừng trước khi đi tới điểm.`);
        s.teleported = entered.message;
      }
    }
    update({ phase: 'on', message: `Đang đi tới ${spotLabel(spot)}…` });
    const result = await walk(s, { ...spot, vipFlight: true, handOver: true });
    const walked = result ? result.message : s.vipPending
      ? 'Đã dừng. Yêu cầu dịch chuyển đã gửi vẫn có thể hoàn tất.' : 'Đã dừng. Nhân vật đứng lại ở ô hiện tại.';
    finish(s, s.teleported ? `${s.teleported} ${walked}` : walked, result?.arrived === true);
  }

  return {
    getState: () => state,
    // A patient trip waits out a loading map; see PATIENT_TRIES.
    async start(spot, { patient = false } = {}) {
      if (session) return { arrived: false, message: 'Đang có một chuyến đi khác.' };
      const s = {
        id: crypto.randomUUID(), stopping: false, walking: false, decide: null, timer: 0, target: null, teleported: '', patient, arrived: false,
      };
      session = s;
      update({ phase: 'starting', message: 'Đang kiểm tra game…', quote: null });
      try {
        await run(s, spot);
      } catch {
        if (s.walking || s.target) await walker.command(s.target, s.id, 'stop').catch(() => {});
        finish(s, state.phase === 'entering'
          ? 'Mất liên lạc trong lúc dịch chuyển. Hãy xem lại game trước khi thử lại.'
          : 'Tab game đã thay đổi. Đã dừng chuyến đi.');
      }
      return { arrived: s.arrived, message: state.message };
    },
    approve() {
      if (state.phase === 'approval' && session?.decide) session.decide(true);
    },
    stop() {
      const s = session;
      if (!s || s.stopping) return;
      // A teleport already sent can't be taken back; the run ends once its result arrives.
      s.stopping = true;
      if (state.phase !== 'entering') update({ phase: 'stopping', message: 'Đang dừng…', quote: null });
      if (s.decide) s.decide(false);
    },
  };
}
