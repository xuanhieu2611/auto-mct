// Process memory and CPU for the go/no-go run. Pure: no electron import, so tests load it directly.
// `processMetrics` is `app.getAppMetrics()`, and `owners` maps a pid to `{ accountId, role: 'game' }` for an account's
// game or `{ role: 'panel' }` for the window's one panel, which shows whichever account is selected.
// CPU is Electron's average share of all cores since the previous call, so the first call reads 0.
// The total adds each process's working set. Pages shared between processes count in each, so it is not unique
// physical RAM; the benchmark (app/benchmark/) reports OS footprint and system pressure beside it.
const round = value => Math.round(value * 10) / 10;

export const CSV_HEADER = 'time,name,pid,memoryMB,cpuPercent\n';

export function summarize(processMetrics, owners) {
  const rows = processMetrics.map((entry) => {
    const owner = owners.get(entry.pid);
    return {
      // Electron reports working set in kilobytes. Other processes are named by type, such as Browser or GPU.
      name: owner ? (owner.accountId ? `${owner.accountId} ${owner.role}` : owner.role) : entry.type,
      pid: entry.pid,
      memoryMB: round((entry.memory?.workingSetSize ?? 0) / 1024),
      cpuPercent: round(entry.cpu?.percentCPUUsage ?? 0),
    };
  });
  const total = {
    memoryMB: round(rows.reduce((sum, row) => sum + row.memoryMB, 0)),
    cpuPercent: round(rows.reduce((sum, row) => sum + row.cpuPercent, 0)),
  };
  return { rows, total };
}

const field = value => (/[",\n]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value));

// One CSV line per process, then a Total line with no pid, all stamped with the same time.
export function csvLines(time, { rows, total }) {
  const stamp = time.toISOString();
  return [...rows, { name: 'Total', pid: '', ...total }]
    .map(row => [stamp, row.name, row.pid, row.memoryMB, row.cpuPercent].map(field).join(',') + '\n')
    .join('');
}

// A file name for a run started at `time`, safe on Windows: 2026-12-16T09-05-00Z.csv.
export function metricsFileName(time) {
  return `${time.toISOString().replace(/\.\d+Z$/, 'Z').replaceAll(':', '-')}.csv`;
}
