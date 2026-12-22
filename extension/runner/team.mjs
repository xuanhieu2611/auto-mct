// Teammates for routines that need several accounts, such as Arena 3v3. The desktop app gives each account's `api` a
// `host.team` (see app/team.mjs), which isn't part of Chrome. The extension runs one account, so it gets this
// stand-in, with the methods routines use, where no teammate is ever available. Shared code checks `teamOf(api).available`.
const NOBODY = Object.freeze([]);

// As the app's waits: resolves { [key]: value } if test(value) holds, else { [key]: value, timedOut: true } or
// { [key]: value, stopped: true }, since nothing here ever changes.
function waitFor(key, value, test, { timeoutMs, signal } = {}) {
  if (signal?.aborted) return Promise.resolve({ [key]: value, stopped: true });
  if (test(value)) return Promise.resolve({ [key]: value });
  return new Promise((resolve) => {
    let timer = null;
    const onAbort = () => {
      clearTimeout(timer);
      resolve({ [key]: value, stopped: true });
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    if (timeoutMs !== undefined) {
      timer = setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        resolve({ [key]: value, timedOut: true });
      }, timeoutMs);
    }
  });
}

export const NO_TEAM = Object.freeze({
  available: false,
  publish() {},
  read: () => null,
  others: () => NOBODY,
  subscribe: () => () => {},
  subscribeOthers: () => () => {},
  wait: (name, test, options) => waitFor('state', null, test, options),
  waitOthers: (test, options) => waitFor('others', NOBODY, test, options),
});

export const teamOf = api => api.host?.team ?? NO_TEAM;
