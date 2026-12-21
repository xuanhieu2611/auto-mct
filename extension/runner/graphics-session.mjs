// Where the player's Đồ họa nhẹ switch is saved, in the account's own `storage.local`.
const KEY = 'lowGraphics';
const KEEP_MS = 5000;

// One account's Đồ họa nhẹ, apart from any panel. It is off by default. While on, it asks the graphics page to apply
// the low values every few seconds, which does nothing once they hold, so a game that just loaded, logged in, or came
// back after a reload gets them too. Switching off restores the originals in every game page it applied them to; a
// page reloaded since already has them back. It moves nothing and confirms nothing, so it never waits for or holds
// the routines that control the character. A panel renders `snapshot()`, { on, message }, and hears of changes
// through `subscribe`. `end()` stops for good without restoring, for an account that closes with its page.
export function createGraphicsSession({ page, storage, keepMs = KEEP_MS }) {
  const listeners = new Set();
  let snap = { on: false, message: '' };
  const notify = (patch) => {
    snap = { ...snap, ...patch };
    for (const listener of listeners) listener(snap);
  };
  let saved = false;
  let ended = false;
  // The keeping loop's token, the round it is in, and how to cut its pause short.
  let keeping = null;
  let round = Promise.resolve();
  let wake = () => {};
  // The game pages it applied to, by document, so switching off restores each.
  const targets = new Map();
  // Switching on and off one after another, so a restore never crosses an apply.
  let chain = Promise.resolve();
  const queue = step => (chain = chain.then(step, step));

  async function applyOnce(token) {
    try {
      const { target } = await page.prepare();
      if (keeping !== token) return;
      if (!target) {
        notify({ message: 'Đồ họa nhẹ đang bật. Sẽ áp dụng khi nhân vật vào game.' });
        return;
      }
      const result = await page.command(target, '', 'apply');
      if (keeping !== token) return;
      targets.set(target.documentId, target);
      notify({ message: result.message });
    } catch {
      // The page changed under the call; the next round finds the new one.
    }
  }

  async function keep(token) {
    while (keeping === token) {
      round = applyOnce(token);
      await round;
      if (keeping !== token) return;
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, keepMs);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  }

  function begin() {
    if (keeping || ended) return;
    const token = {};
    keeping = token;
    void keep(token);
  }

  async function halt() {
    keeping = null;
    wake();
    await round;
  }

  async function restore() {
    await halt();
    for (const target of targets.values()) await page.command(target, '', 'restore').catch(() => {});
    targets.clear();
    if (!ended) notify({ message: 'Đã tắt Đồ họa nhẹ và trả lại cài đặt đồ họa cũ.' });
  }

  void Promise.resolve().then(() => storage.get(KEY)).then(({ [KEY]: on }) => {
    if (saved || on !== true) return;
    notify({ on: true });
    queue(begin);
  }, () => {});

  return {
    snapshot: () => snap,
    // Returns a function that detaches the listener. Detaching never stops anything.
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    busy: () => false,
    // Saves the switch and applies or restores at once.
    setOn(on) {
      saved = true;
      const next = on === true;
      notify({ on: next, message: next ? 'Đang áp dụng Đồ họa nhẹ…' : snap.message });
      void storage.set({ [KEY]: next }).catch(() => {});
      return queue(next ? begin : restore);
    },
    end() {
      ended = true;
      return halt();
    },
  };
}
