import { GIFT_PANELS, giftKey, giftSummary, nextGift } from '../routines/gift.mjs';

const POLL_MS = 300;
const PAGE_LEASE_MS = 2000;

// One account's Nhận quà, apart from any panel. A run opens the game's gift windows in GIFT_PANELS order, claims each
// gift the window offers, one at a time with each confirmed by the gift page, and closes the windows. It spends
// nothing and confirms no dialog. A panel renders `snapshot()` and hears of changes through `subscribe`; with none
// attached, the run goes on all the same.
// The snapshot's `outcome` says how the last run ended, for Hàng ngày: `done` once it claimed a gift, `skipped` with
// nothing to claim, else `stopped`, such as on another dialog or a claim it couldn't confirm. It is null while running.
// `gifter` runs the gift page. Claiming moves nothing, so it doesn't hold the character from other routines.
export function createGiftSession({ gifter }) {
  const listeners = new Set();
  let snap = { phase: 'off', message: '', outcome: null, claimed: [] };
  const notify = patch => {
    snap = { ...snap, ...patch };
    for (const listener of listeners) listener(snap);
  };
  let session = null;
  const busy = () => session !== null;
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

  function finish(s, message, outcome = 'stopped') {
    if (session !== s) return;
    session = null;
    notify({ phase: 'off', message, outcome });
  }

  // One gift page step to its end. Stop halts it; a page the game can't reach stops on its own once its lease runs out.
  async function step(s, settings) {
    let result = await gifter.command(s.target, s.id, 'start', settings);
    while (result.active) {
      notify({ message: result.message });
      await pause(POLL_MS);
      if (s.stopping) {
        try {
          return { ...(await gifter.command(s.target, s.id, 'stop')), stopped: true };
        } catch {
          await pause(PAGE_LEASE_MS);
          return { active: false, message: 'Đã dừng.', stopped: true };
        }
      }
      result = await gifter.command(s.target, s.id, 'status');
    }
    return result;
  }

  async function run(s) {
    const { target, message } = await gifter.prepare();
    if (s.stopping) return finish(s, 'Đã hủy.');
    if (!target) return finish(s, message);
    s.target = target;
    const claimed = new Set();
    const labels = [];
    let boxLeft = -1;
    for (const panel of GIFT_PANELS) {
      const opened = await step(s, { op: 'open', panel });
      if (opened.stopped) return finish(s, opened.message);
      if (s.stopping) return finish(s, 'Đã dừng.');
      if (!opened.done) return finish(s, opened.message);
      let facts = opened.facts;
      for (let gift = nextGift(panel, facts, claimed); gift; gift = nextGift(panel, facts, claimed)) {
        const { kind, day, index, label, items } = gift;
        const result = await step(s, { op: 'claim', gift: { kind, day, index }, label, items: items.map(item => item.id) });
        if (result.done) {
          claimed.add(giftKey(gift));
          labels.push(label);
          notify({ claimed: [...labels] });
        }
        if (result.stopped) return finish(s, result.message);
        if (s.stopping) return finish(s, 'Đã dừng.');
        if (!result.done) return finish(s, labels.length ? `Đã nhận ${labels.join(', ')}. ${result.message}` : result.message);
        facts = result.facts;
      }
      if (panel === 'online') boxLeft = facts?.box ?? -1;
      // Mỗi ngày tích lũy covers Hoạt động's tabs, so it closes before they open; Hoạt động closes at the end.
      if (panel === 'sign' || panel === 'online') await gifter.command(s.target, '', 'close');
    }
    finish(s, giftSummary(labels, boxLeft), labels.length ? 'done' : 'skipped');
  }

  return {
    snapshot: () => snap,
    // Returns a function that detaches the listener. Detaching never stops anything.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    busy,
    async start() {
      if (busy()) return;
      const s = { id: crypto.randomUUID(), stopping: false, target: null };
      session = s;
      notify({ phase: 'on', message: 'Đang kiểm tra game…', outcome: null, claimed: [] });
      try {
        await run(s);
      } catch {
        if (s.target) await gifter.command(s.target, s.id, 'stop').catch(() => {});
        finish(s, 'Tab game đã thay đổi. Đã dừng.');
      }
    },
    // Stops the step running. A claim already sent can still go through.
    stop() {
      const s = session;
      if (!s || s.stopping) return;
      s.stopping = true;
      notify({ phase: 'stopping', message: 'Đang dừng…' });
    },
  };
}
