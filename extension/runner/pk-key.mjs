// Bật tắt bằng phím Tab: while that Tự PK setting is on, a press of Tab in the game does what Bắt đầu Tự PK and Dừng Tự PK do,
// whatever the panel shows. It keeps one watch on the game page, and takes a new one after a reload or in another tab.
// - pk: the player's Tự PK session, whose start and stop also settle Kết nối lại.
// - recovery: Kết nối lại, which may be waiting to go on with a routine.
// - attach({ onPress, onStop, signal }): watch-pk-key.mjs's watch, or null while no game page is there.
export function createPkKey({ pk, recovery, attach, retryMs = 2000 }) {
  // The watch being kept, as its AbortController, or null with the setting off.
  let own = null;

  async function press(say, hush) {
    const waiting = recovery.busy() ? recovery.snapshot().routine : null;
    hush();
    if (pk.busy() || waiting === 'Tự PK') return pk.stop();
    if (waiting) return say(`${waiting} đang chờ chạy tiếp. Hãy dừng nó trước.`);
    await pk.start();
    // The line Tự PK shows over the game says the rest. One that didn't start has only this.
    if (!pk.busy()) say(pk.snapshot().message);
  }

  async function keep(controller) {
    const { signal } = controller;
    let watch = null;
    while (!signal.aborted) {
      try {
        if (watch && !await watch.current()) {
          watch.close();
          watch = null;
        }
        if (!watch) {
          let ended = false;
          const taken = await attach({
            signal,
            onPress: () => void press(text => watch?.say(text), () => watch?.hush()).catch(() => {}),
            onStop: () => { ended = true; watch = null; },
          });
          watch = ended ? null : taken;
        }
      } catch {
        // No access to the page yet, or it is loading. The next look tries again.
      }
      if (signal.aborted) break;
      await new Promise(resolve => {
        const timer = setTimeout(done, retryMs);
        function done() {
          clearTimeout(timer);
          signal.removeEventListener('abort', done);
          resolve();
        }
        signal.addEventListener('abort', done, { once: true });
      });
    }
    watch?.close();
  }

  function sync() {
    const on = pk.snapshot().settings?.tabKey === true;
    if (on === (own !== null)) return;
    if (!on) {
      own.abort();
      own = null;
      return;
    }
    own = new AbortController();
    void keep(own);
  }
  const detach = pk.subscribe(sync);
  sync();

  return {
    close() {
      detach();
      own?.abort();
      own = null;
    },
  };
}
