const test = require('node:test');
const assert = require('node:assert/strict');

const load = import('../../app/metrics.mjs');

const metric = (pid, type, kilobytes, cpu) => ({ pid, type, memory: { workingSetSize: kilobytes }, cpu: { percentCPUUsage: cpu } });

test('account views are named by account and role, other processes by type', async () => {
  const { summarize } = await load;
  const owners = new Map([[11, { accountId: 'a1', role: 'game' }], [12, { accountId: 'a1', role: 'panel' }]]);
  const { rows } = summarize([metric(1, 'Browser', 102400, 2), metric(11, 'Tab', 409600, 12.34), metric(12, 'Tab', 51200, 0.5), metric(3, 'GPU', 20480, 1)], owners);
  assert.deepEqual(rows, [
    { name: 'Browser', pid: 1, memoryMB: 100, cpuPercent: 2 },
    { name: 'a1 game', pid: 11, memoryMB: 400, cpuPercent: 12.3 },
    { name: 'a1 panel', pid: 12, memoryMB: 50, cpuPercent: 0.5 },
    { name: 'GPU', pid: 3, memoryMB: 20, cpuPercent: 1 },
  ]);
});

test('the total adds every process, and missing readings count as zero', async () => {
  const { summarize } = await load;
  const { total } = summarize([metric(1, 'Browser', 1536, 1.25), metric(2, 'Utility', 512, 0.25), { pid: 3, type: 'Zygote' }], new Map());
  assert.deepEqual(total, { memoryMB: 2, cpuPercent: 1.6 });
  assert.deepEqual(summarize([], new Map()).total, { memoryMB: 0, cpuPercent: 0 });
});

test('csv lines share one time and end with a Total line', async () => {
  const { CSV_HEADER, csvLines, summarize } = await load;
  const owners = new Map([[11, { accountId: 'a1', role: 'game' }]]);
  const summary = summarize([metric(1, 'Browser', 1024, 0), metric(11, 'Tab', 2048, 3)], owners);
  assert.equal(CSV_HEADER, 'time,name,pid,memoryMB,cpuPercent\n');
  assert.equal(csvLines(new Date('2026-12-16T09:05:00.250Z'), summary), [
    '2026-12-16T09:05:00.250Z,Browser,1,1,0\n',
    '2026-12-16T09:05:00.250Z,a1 game,11,2,3\n',
    '2026-12-16T09:05:00.250Z,Total,,3,3\n',
  ].join(''));
});

test('a name with a comma or quote is quoted', async () => {
  const { csvLines } = await load;
  const line = csvLines(new Date(0), { rows: [{ name: 'Odd, "x"', pid: 5, memoryMB: 1, cpuPercent: 0 }], total: { memoryMB: 1, cpuPercent: 0 } });
  assert.match(line, /^1970-01-01T00:00:00\.000Z,"Odd, ""x""",5,1,0\n/);
});

test('the file name is the start time without characters Windows rejects', async () => {
  const { metricsFileName } = await load;
  assert.equal(metricsFileName(new Date('2026-12-16T09:05:00.250Z')), '2026-12-16T09-05-00Z.csv');
});
