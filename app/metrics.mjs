// Process memory and CPU for the go/no-go run. Pure: no electron import, so tests load it directly.
// `processMetrics` is `app.getAppMetrics()`, and `owners` maps a pid to `{ accountId, role: 'game' }` for an account's
// game or `{ role: 'panel' }` for the window's one panel, which shows whichever account is selected.
// CPU is Electron's average share of all cores since the previous call, so the first call reads 0.
// The total adds each process's working set. Pages shared between processes count in each, so it is not unique
// physical RAM; the benchmark (app/benchmark/) reports OS footprint and system pressure beside it.
// To tell where a process grows, a row also has its private bytes, which only Windows reports, and `pages` maps a
// game's pid to what its page reported (PAGE_MEMORY): the JS heap and the number of DOM elements. Any of these is
// blank when not known.
const round = value => Math.round(value * 10) / 10;

export const CSV_HEADER = 'time,name,pid,memoryMB,cpuPercent,privateMB,jsHeapMB,domNodes\n';

// Run in each game page's extension world: the page's JS heap, which every world of the page shares, and its DOM.
export const PAGE_MEMORY = "({ jsHeapBytes: performance.memory.usedJSHeapSize, domNodes: document.getElementsByTagName('*').length })";

const blank = value => (Number.isFinite(value) ? value : '');

export function summarize(processMetrics, owners, pages = new Map()) {
  const rows = processMetrics.map((entry) => {
    const owner = owners.get(entry.pid);
    const page = pages.get(entry.pid);
    return {
      // Electron reports memory in kilobytes. Other processes are named by type, such as Browser or GPU.
      name: owner ? (owner.accountId ? `${owner.accountId} ${owner.role}` : owner.role) : entry.type,
      pid: entry.pid,
      memoryMB: round((entry.memory?.workingSetSize ?? 0) / 1024),
      cpuPercent: round(entry.cpu?.percentCPUUsage ?? 0),
      privateMB: blank(round(entry.memory?.privateBytes / 1024)),
      jsHeapMB: blank(round(page?.jsHeapBytes / 1048576)),
      domNodes: blank(page?.domNodes),
    };
  });
  const total = {
    memoryMB: round(rows.reduce((sum, row) => sum + row.memoryMB, 0)),
    cpuPercent: round(rows.reduce((sum, row) => sum + row.cpuPercent, 0)),
    // Private bytes aren't shared, so unlike working sets their sum doesn't count a page twice.
    privateMB: rows.some(row => row.privateMB !== '') ? round(rows.reduce((sum, row) => sum + (row.privateMB || 0), 0)) : '',
  };
  return { rows, total };
}

const field = value => (/[",\n]/.test(String(value)) ? `"${String(value).replaceAll('"', '""')}"` : String(value));

// One CSV line per process, then a Total line with no pid, all stamped with the same time.
export function csvLines(time, { rows, total }) {
  const stamp = time.toISOString();
  return [...rows, { name: 'Total', pid: '', ...total }]
    .map(row => [stamp, row.name, row.pid, row.memoryMB, row.cpuPercent, row.privateMB ?? '', row.jsHeapMB ?? '', row.domNodes ?? ''].map(field).join(',') + '\n')
    .join('');
}

// A file name for a run started at `time`, safe on Windows: 2026-12-16T09-05-00Z.csv.
export function metricsFileName(time) {
  return `${time.toISOString().replace(/\.\d+Z$/, 'Z').replaceAll(':', '-')}.csv`;
}

// How many runs' files the metrics folder keeps.
export const METRICS_KEPT = 30;
const METRICS_FILE = /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z\.csv$/;

// The files to delete from the metrics folder's `names` so that the newest `kept` runs remain. Only files named as
// metricsFileName names them are ever chosen, and never `current`, this run's file, even if the clock went back.
// The names sort by start time.
export function staleMetricsFiles(names, current, kept = METRICS_KEPT) {
  const runs = names.filter(name => METRICS_FILE.test(name) && name !== current).sort();
  return runs.slice(0, Math.max(0, runs.length - (kept - 1)));
}
