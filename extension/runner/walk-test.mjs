// TEMPORARY, for choosing one Cách đi giữa các chiêu: delete with everything else named walkTest or walk-test.
// Adds up what Tự Đánh measured under each choice, over every run until Reset, and saves it for the account.
const KEY = 'walkTest';
export const WALK_MODES = ['loop', 'nearest', 'nearestArea'];
const FIELDS = ['ms', 'exp', 'kills', 'casts', 'tiles', 'activeMs', 'stillMs'];
const SAVE_EVERY_MS = 15_000;

const empty = () => Object.fromEntries(FIELDS.map(field => [field, 0]));
// EXP that couldn't be read in any run leaves the whole total unknown, not too low.
const add = (a, b) => Object.fromEntries(FIELDS.map(field => [field, a[field] === null || b[field] === null ? null : a[field] + b[field]]));
const subtract = (a, b) => Object.fromEntries(FIELDS.map(field => [field, a[field] === null || b[field] === null ? null : a[field] - b[field]]));
function clean(saved) {
  const totals = {};
  for (const mode of WALK_MODES) {
    const row = saved?.[mode];
    if (row && FIELDS.every(field => Number.isFinite(row[field]) || (field === 'exp' && row.exp === null))) totals[mode] = row;
  }
  return totals;
}
function merge(a, b) {
  const totals = { ...a };
  for (const [mode, row] of Object.entries(b)) totals[mode] = add(totals[mode] ?? empty(), row);
  return totals;
}

export function createWalkTest(storage, onLoaded) {
  let done = {}; // finished runs
  let current = {}; // the run in progress, as { [mode]: row }
  let latest = null; // that run's own numbers since its start, as { mode, row }
  let from = null; // the numbers it had at Reset, which no longer count
  let cleared = false;
  let savedMs = 0;
  const totals = () => merge(done, current);
  const save = () => void Promise.resolve().then(() => storage.set({ [KEY]: totals() })).catch(() => {});

  void Promise.resolve().then(() => storage.get(KEY)).then(({ [KEY]: saved }) => {
    if (cleared) return;
    done = merge(clean(saved), done);
    onLoaded(totals());
  }, () => {});

  return {
    // Takes every state of the combat run, and returns the totals so far.
    observe({ phase, casts, stats }) {
      const walk = stats?.walkTest;
      if (walk) {
        const { mode, ...measured } = walk;
        const row = { ...measured, ms: stats.ms, exp: stats.exp, casts };
        latest = { mode, row };
        current = { [mode]: from ? subtract(row, from) : row };
        if (stats.ms - savedMs >= SAVE_EVERY_MS) {
          savedMs = stats.ms;
          save();
        }
      }
      if (phase === 'off' && Object.keys(current).length) {
        done = totals();
        current = {};
        latest = from = null;
        savedMs = 0;
        save();
      }
      return totals();
    },
    // A run in progress goes on counting from here.
    reset() {
      cleared = true;
      done = {};
      from = latest?.row ?? null;
      current = latest ? { [latest.mode]: empty() } : {};
      save();
      return totals();
    },
  };
}
