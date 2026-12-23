const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../app/metrics.mjs');

const metric = (pid, type, kilobytes, cpu) => ({ pid, type, memory: { workingSetSize: kilobytes }, cpu: { percentCPUUsage: cpu } });

test('games are named by account, the one shared panel once, and other processes by type', async () => {
  const { summarize } = await load;
  const owners = new Map([[11, { accountId: 'a1', role: 'game' }], [12, { role: 'panel' }]]);
  const { rows } = summarize([metric(1, 'Browser', 102400, 2), metric(11, 'Tab', 409600, 12.34), metric(12, 'Tab', 51200, 0.5), metric(3, 'GPU', 20480, 1)], owners);
  const none = { privateMB: '', jsHeapMB: '', domNodes: '' };
  assert.deepEqual(rows, [
    { name: 'Browser', pid: 1, memoryMB: 100, cpuPercent: 2, ...none },
    { name: 'a1 game', pid: 11, memoryMB: 400, cpuPercent: 12.3, ...none },
    { name: 'panel', pid: 12, memoryMB: 50, cpuPercent: 0.5, ...none },
    { name: 'GPU', pid: 3, memoryMB: 20, cpuPercent: 1, ...none },
  ]);
});

test('the total adds every process, and missing readings count as zero', async () => {
  const { summarize } = await load;
  const { total } = summarize([metric(1, 'Browser', 1536, 1.25), metric(2, 'Utility', 512, 0.25), { pid: 3, type: 'Zygote' }], new Map());
  assert.deepEqual(total, { memoryMB: 2, cpuPercent: 1.6, privateMB: '' });
  assert.deepEqual(summarize([], new Map()).total, { memoryMB: 0, cpuPercent: 0, privateMB: '' });
});

test('private bytes where reported, and a game page\'s JS heap and DOM size, go in their own columns', async () => {
  const { csvLines, summarize } = await load;
  const owners = new Map([[11, { accountId: 'a1', role: 'game' }]]);
  const withPrivate = (entry, kilobytes) => ({ ...entry, memory: { ...entry.memory, privateBytes: kilobytes } });
  const pages = new Map([[11, { jsHeapBytes: 300 * 1048576, domNodes: 1234 }]]);
  const summary = summarize([withPrivate(metric(1, 'Browser', 2048, 0), 1024), withPrivate(metric(11, 'Tab', 4096, 1), 3584), metric(3, 'GPU', 1024, 0)], owners, pages);
  assert.deepEqual(summary.rows.map(({ privateMB, jsHeapMB, domNodes }) => [privateMB, jsHeapMB, domNodes]), [[1, '', ''], [3.5, 300, 1234], ['', '', '']]);
  assert.equal(summary.total.privateMB, 4.5);
  assert.equal(csvLines(new Date(0), summary), [
    '1970-01-01T00:00:00.000Z,Browser,1,2,0,1,,\n',
    '1970-01-01T00:00:00.000Z,a1 game,11,4,1,3.5,300,1234\n',
    '1970-01-01T00:00:00.000Z,GPU,3,1,0,,,\n',
    '1970-01-01T00:00:00.000Z,Total,,7,1,4.5,,\n',
  ].join(''));
});

test('csv lines share one time and end with a Total line', async () => {
  const { CSV_HEADER, csvLines, summarize } = await load;
  const owners = new Map([[11, { accountId: 'a1', role: 'game' }]]);
  const summary = summarize([metric(1, 'Browser', 1024, 0), metric(11, 'Tab', 2048, 3)], owners);
  assert.equal(CSV_HEADER, 'time,name,pid,memoryMB,cpuPercent,privateMB,jsHeapMB,domNodes\n');
  assert.equal(csvLines(new Date('2026-12-16T09:05:00.250Z'), summary), [
    '2026-12-16T09:05:00.250Z,Browser,1,1,0,,,\n',
    '2026-12-16T09:05:00.250Z,a1 game,11,2,3,,,\n',
    '2026-12-16T09:05:00.250Z,Total,,3,3,,,\n',
  ].join(''));
});

test('a name with a comma or quote is quoted', async () => {
  const { csvLines } = await load;
  const line = csvLines(new Date(0), { rows: [{ name: 'Odd, "x"', pid: 5, memoryMB: 1, cpuPercent: 0 }], total: { memoryMB: 1, cpuPercent: 0 } });
  assert.match(line, /^1970-01-01T00:00:00\.000Z,"Odd, ""x""",5,1,0,,,\n/);
});

test('the file name is the start time without characters Windows rejects', async () => {
  const { metricsFileName } = await load;
  assert.equal(metricsFileName(new Date('2026-12-16T09:05:00.250Z')), '2026-12-16T09-05-00Z.csv');
});

test('old runs\' files are chosen for deletion so the newest runs remain', async () => {
  const { METRICS_KEPT, staleMetricsFiles } = await load;
  assert.equal(METRICS_KEPT, 30);
  const runs = ['2026-12-16T09-05-00Z.csv', '2026-12-17T07-26-44Z.csv', '2026-12-18T00-28-01Z.csv', '2026-12-19T04-30-43Z.csv'];
  // Out of order, as a folder may list them; with this run, three are kept.
  assert.deepEqual(staleMetricsFiles([runs[2], runs[0], runs[3], runs[1]], runs[3], 3), [runs[0]]);
  assert.deepEqual(staleMetricsFiles(runs, runs[3], 2), [runs[0], runs[1]]);
  assert.deepEqual(staleMetricsFiles(runs, runs[3], 4), []);
  assert.deepEqual(staleMetricsFiles([], runs[3], 3), []);
});

test('only metrics files are ever deleted, and never this run\'s, even after the clock went back', async () => {
  const { staleMetricsFiles } = await load;
  const others = ['notes.csv', 'accounts.json', '2026-12-16T09-05-00Z.csv.bak', '2026-12-16T09-05-00Z.txt', 'x2026-12-16T09-05-00Z.csv'];
  const runs = ['2026-12-17T07-26-44Z.csv', '2026-12-18T00-28-01Z.csv'];
  assert.deepEqual(staleMetricsFiles([...others, ...runs], '2026-12-19T04-30-43Z.csv', 1), runs);
  // This run's file sorts first, but it stays and the older runs go.
  assert.deepEqual(staleMetricsFiles([...runs, '2026-12-01T00-00-00Z.csv'], '2026-12-01T00-00-00Z.csv', 2), [runs[0]]);
});
