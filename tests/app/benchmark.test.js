const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../app/benchmark/report.mjs');

const MB = 1024 * 1024;

test('per-process readings add up by role, and none at all reads as null', async () => {
  const { groupByRole } = await load;
  const owners = new Map([[11, 'game'], [12, 'panel']]);
  const entries = [{ pid: 1, bytes: 100 * MB }, { pid: 11, bytes: 40 * MB }, { pid: 12, bytes: 10 * MB }, { pid: 3, bytes: null }];
  assert.deepEqual(groupByRole(entries, owners, entry => entry.bytes), { total: 150, game: 40, panel: 10, other: 100 });
  assert.equal(groupByRole(entries, owners, () => null), null);
});

test('footprint json is grouped by role from each process footprint', async () => {
  const { footprintByRole } = await load;
  const json = { 'total footprint': 999, processes: [{ pid: 11, footprint: 2 * MB }, { pid: 2, footprint: MB }, { pid: 3 }] };
  assert.deepEqual(footprintByRole(json, new Map([[11, 'game']])), { total: 3, game: 2, panel: 0, other: 1 });
  assert.equal(footprintByRole({}, new Map()), null);
});

test('macOS swap usage and pressure level are parsed', async () => {
  const { parseSwapUsage, pressureLevel } = await load;
  assert.deepEqual(parseSwapUsage('total = 2048.00M  used = 1024.50M  free = 1023.50M  (encrypted)'), { totalMB: 2048, usedMB: 1024.5 });
  assert.deepEqual(parseSwapUsage('total = 2.00G  used = 0.00M  free = 2.00G'), { totalMB: 2048, usedMB: 0 });
  assert.equal(parseSwapUsage('nonsense'), null);
  assert.equal(pressureLevel('1\n'), 'normal');
  assert.equal(pressureLevel('4'), 'critical');
  assert.equal(pressureLevel(''), null);
});

test('latency stats give median, p95, and max', async () => {
  const { latencyStats } = await load;
  assert.deepEqual(latencyStats([5, 1, 3, 2, 4]), { count: 5, median: 3, p95: 5, max: 5 });
  assert.equal(latencyStats([]), null);
});

test('heartbeat progress counts ticks in one document and flags a replaced one', async () => {
  const { heartbeatProgress } = await load;
  assert.deepEqual(heartbeatProgress({ doc: 'a', ticks: 10, at: 0 }, { doc: 'a', ticks: 72, at: 5000 }), { ticks: 62, expected: 62, ratio: 1, progressed: true });
  assert.deepEqual(heartbeatProgress({ doc: 'a', ticks: 10, at: 0 }, { doc: 'a', ticks: 10, at: 5000 }), { ticks: 0, expected: 62, ratio: 0, progressed: false });
  assert.deepEqual(heartbeatProgress({ doc: 'a', ticks: 10, at: 0 }, { doc: 'b', ticks: 30, at: 5000 }), { ticks: null, expected: 62, ratio: null, progressed: false });
});

test('the report names its revision and separates working-set sum from OS footprint', async () => {
  const { renderReport } = await load;
  const sample = {
    workingSetMB: { total: 600, game: 200, panel: 300, other: 100 },
    footprintMB: { total: 300, game: 50, panel: 120, other: 130 },
    privateMB: null,
    system: { totalMB: 4096, freeMB: 500, swapUsedMB: 0, pressure: 'normal' },
  };
  const capacity = {
    versions: { app: '0.6.0', electron: '45.6.0', chrome: '140.0' },
    startupSeconds: 1.2,
    documents: { game: { count: 2, pids: 2 }, panel: { count: 2, pids: 2 } },
    startup: sample,
    settled: sample,
    cpu: { percentOfOneCore: 3, percentOfAllCores: 0.4 },
    switching: { latenciesMs: [10, 20], shownMs: [2, 4], wrong: 0, timedOut: 0 },
    afterSwitching: [{ switches: 20, documents: { game: { count: 2, pids: 2 }, panel: { count: 1, pids: 1 } }, ...sample }],
  };
  const progress = { ticks: 62, expected: 62, ratio: 1, progressed: true };
  const continuity = {
    ...capacity,
    continuity: {
      phases: [{ name: 'Minimized', durationMs: 5000, accounts: { a: progress, b: { ...progress, ticks: 0, ratio: 0, progressed: false } } }],
      pages: ['a', 'b'].map(id => ({ id, documentBefore: `${id}:1`, documentAfter: `${id}:1`, pageTokenKept: true, connections: { opens: 0, closes: 0 }, replaced: false })),
      panelLoads: 0,
    },
  };
  const text = renderReport({
    createdAt: '2026-12-18T00:00:00.000Z',
    revision: { commit: 'abc1234', dirty: false },
    environment: { os: 'Darwin', arch: 'arm64', hardware: 'Mac', cpu: 'M4', cores: 12, memoryMB: 4096 },
    settings: { settleSeconds: 30, switches: 20 },
    runs: [
      { scenario: 'capacity', accounts: 2, loadAverage: [1, 1, 1], result: capacity },
      { scenario: 'capacity', accounts: 40, loadAverage: [1, 1, 1], result: { error: 'boom' } },
      { scenario: 'continuity', accounts: 2, loadAverage: [1, 1, 1], result: continuity },
    ],
  });
  assert.match(text, /Revision: abc1234\n/);
  assert.match(text, /Electron 45\.6\.0/);
  assert.match(text, /not unique physical RAM/);
  assert.match(text, /\| 2 \| 2 \(2 PIDs\) \| 2 \(2 PIDs\) \| 1\.2 \| 600 \| 300 \| 600 \| 300 \(game 50, panel 120, other 130\) \| n\/a \|/);
  assert.match(text, /\| 10 \/ 20 \/ 20 \(n=2, wrong 0, timed out 0; data shown 2 \/ 4 \/ 4\) \|/);
  assert.match(text, /\| 40 \| failed: boom \|/);
  assert.match(text, /\| 2 \| settled, before switching \| 2, 2 \| 300 \(game 50, panel 120, other 130\) \| 600 \| n\/a \|/);
  assert.match(text, /\| 2 \| after 20 selections \| 2, 1 \| 300 \(game 50, panel 120, other 130\) \| 600 \| n\/a \|/);
  assert.match(text, /\| Minimized \| 5 \| progressed 62\/62 \(1\) \| STALLED 0\/62 \(0\) \|/);
  assert.match(text, /\| a \| a:1, a:1 \| yes \| 0, 0 \| no \|/);
});

test('step gaps count a gap of two or more steps as missed ones', async () => {
  const { stepGaps } = await load;
  assert.deepEqual(stepGaps([0, 80, 241, 500]), { steps: 3, missed: 3, maxGapMs: 259 });
  assert.deepEqual(stepGaps([0, 80, 159]), { steps: 2, missed: 0, maxGapMs: 80 });
  assert.deepEqual(stepGaps([]), { steps: 0, missed: 0, maxGapMs: 0 });
});

test('cpu share turns cumulative seconds by role into a percentage of one core', async () => {
  const { cpuShare } = await load;
  assert.deepEqual(cpuShare({ total: 1, game: 0.5 }, { total: 1.2, game: 0.55 }, 10), { total: 2, game: 0.5 });
});

test('the combat section reports status overhead and eligible-to-cast times per group of accounts', async () => {
  const { combatSummary, renderReport } = await load;
  const account = (casts, roundTripsMs) => ({
    status: { count: 2, receivedBytes: 2 * 81_920, sentBytes: 2 * 512, replyBytes: 2 * 205, roundTripsMs },
    steps: { steps: 125, missed: 1, maxGapMs: 170 },
    casts,
  });
  const phase = {
    name: 'Minimized', seconds: 10,
    cpu: { total: 3.6, game: 1.3, panel: 0.3, host: 0.4, main: 0.6, gpu: 1.1, other: 0 },
    accounts: {
      a: account([{ by: 'target', ms: 10 }, { by: 'skill', ms: 40 }], [1, 2]),
      b: account([{ by: 'skill', ms: 60 }], [3, 4]),
    },
    memory: { footprintMB: { total: 400, game: 130, panel: 70, other: 200 } },
  };
  const all = combatSummary(phase, ['a', 'b']);
  assert.equal(all.checksPerSecond, 0.4);
  assert.deepEqual([all.receivedKB, all.sentKB, all.replyKB], [80, 0.5, 0.2]);
  assert.deepEqual(all.roundTrip, { count: 4, median: 2, p95: 4, max: 4 });
  assert.deepEqual([all.casts, all.afterTarget.median, all.afterSkill.median, all.missed, all.steps], [3, 10, 40, 2, 250]);
  const text = renderReport({
    createdAt: '2026-12-18T00:00:00.000Z',
    revision: { commit: 'abc1234', dirty: false },
    environment: { os: 'Darwin', arch: 'arm64', hardware: 'Mac', cpu: 'M4', cores: 12, memoryMB: 4096 },
    settings: { settleSeconds: 5, switches: 20, combatPhaseSeconds: 10 },
    runs: [
      { scenario: 'combat', accounts: 2, targetMode: 'players', statusPath: 'full', repeat: 1, loadAverage: [1, 1, 1], result: { combat: { phases: [phase], trainingAfter: { a: true, b: true } } } },
      { scenario: 'combat', accounts: 2, targetMode: 'players', statusPath: 'small', repeat: 1, loadAverage: [1, 1, 1], result: { error: 'boom' } },
    ],
  });
  assert.match(text, /\| players \| full \| 1 \| Minimized \| 3\.6 \(game 1\.3, host 0\.4, main 0\.6, GPU 1\.1, panel 0\.3, other 0\) \| 0\.4 \| 80, 0\.5 \| 0\.2 \| 2 \/ 4 \/ 4 \| 400 \(game 130, panel 70, other 200\) \|/);
  assert.match(text, /\| players \| full \| 1 \| Minimized \| a \| 2 \| 10 \/ 40 \/ 40 \| 10 \(n=1\) \| 40 \(n=1\) \| 1 \/ 125 \| 170 \|/);
  assert.match(text, /\| players \| full \| 1 \| Minimized \| other 1 \| 1 \|/);
  assert.match(text, /\| players \| small \| 1 \| failed: boom \|/);
  assert.match(text, /still running on every account at the end: yes/);
});
