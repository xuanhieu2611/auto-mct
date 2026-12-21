// Teammates for routines that need several accounts, such as Arena 3v3. The desktop app gives each account's `api` a
// `host.team` (see app/team.mjs), which isn't part of Chrome. The extension runs one account, so it gets this
// stand-in, with the methods routines use, where no teammate is ever available. Shared code checks `teamOf(api).available`.
export const NO_TEAM = Object.freeze({
  available: false,
  publish() {},
  read: () => null,
  subscribe: () => () => {},
  // As the app's: resolves { state } if test(null) holds, else { state: null, timedOut: true } or { state: null, stopped: true }.
  wait(name, test, { timeoutMs, signal } = {}) {
    if (signal?.aborted) return Promise.resolve({ state: null, stopped: true });
    if (test(null)) return Promise.resolve({ state: null });
    return new Promise((resolve) => {
      let timer = null;
      const onAbort = () => {
        clearTimeout(timer);
        resolve({ state: null, stopped: true });
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      if (timeoutMs !== undefined) {
        timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve({ state: null, timedOut: true });
        }, timeoutMs);
      }
    });
  },
});

export const teamOf = api => api.host?.team ?? NO_TEAM;
