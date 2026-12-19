// Pure helpers for the desktop benchmark: grouping, parsing OS readings, and the Markdown report.
// No electron import, so tests load it directly. See docs/development.md#desktop-benchmark.

// The fixture page's heartbeat step, the same as Tự Đánh's game-side step.
export const TICK_MS = 80;

const MB = 1024 * 1024;
const round = value => Math.round(value * 10) / 10;

// Adds a value per process into { total, game, panel, other }. `owners` maps a pid to 'game' or 'panel'.
// `valueOf(entry)` returns bytes, or null when the process has no reading.
export function groupByRole(entries, owners, valueOf) {
  const sums = { total: 0, game: 0, panel: 0, other: 0 };
  let read = false;
  for (const entry of entries) {
    const bytes = valueOf(entry);
    if (bytes == null) continue;
    read = true;
    const role = owners.get(entry.pid) ?? 'other';
    sums[role] += bytes;
    sums.total += bytes;
  }
  if (!read) return null;
  return Object.fromEntries(Object.entries(sums).map(([key, bytes]) => [key, round(bytes / MB)]));
}

// `footprint -j` output: { processes: [{ pid, footprint }] } in bytes. The total is the sum of each process's
// phys_footprint, the figure Activity Monitor shows as Memory.
export function footprintByRole(json, owners) {
  const processes = Array.isArray(json?.processes) ? json.processes : [];
  return groupByRole(processes, owners, entry => (Number.isFinite(entry.footprint) ? entry.footprint : null));
}

// `sysctl -n vm.swapusage`: "total = 2048.00M  used = 1024.50M  free = 1023.50M  (encrypted)".
export function parseSwapUsage(text) {
  const read = (name) => {
    const match = new RegExp(`${name} = ([\\d.]+)([MG])`).exec(String(text));
    if (!match) return null;
    return round(Number(match[1]) * (match[2] === 'G' ? 1024 : 1));
  };
  const totalMB = read('total');
  const usedMB = read('used');
  return totalMB == null || usedMB == null ? null : { totalMB, usedMB };
}

// `sysctl -n kern.memorystatus_vm_pressure_level`.
export function pressureLevel(text) {
  return { 1: 'normal', 2: 'warning', 4: 'critical' }[Number(String(text).trim())] ?? null;
}

export function percentile(sorted, fraction) {
  if (!sorted.length) return null;
  return sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)];
}

export function latencyStats(values) {
  const sorted = [...values].sort((a, b) => a - b);
  if (!sorted.length) return null;
  return { count: sorted.length, median: round(percentile(sorted, 0.5)), p95: round(percentile(sorted, 0.95)), max: round(sorted.at(-1)) };
}

// Heartbeat progress between two reads of one page: { doc, ticks, at } with `at` in milliseconds.
export function heartbeatProgress(start, end) {
  const elapsedMs = end.at - start.at;
  const ticks = start.doc === end.doc ? end.ticks - start.ticks : null;
  const expected = Math.floor(elapsedMs / TICK_MS);
  return {
    ticks,
    expected,
    ratio: ticks == null || !expected ? null : round(ticks / expected),
    progressed: ticks != null && ticks > 0,
  };
}

// Gaps between a page's Tự Đánh steps, from their times in ms: steps counted, steps missed (a gap of two or
// more step lengths misses all but one), and the longest gap.
export function stepGaps(times, stepMs = TICK_MS) {
  let missed = 0;
  let longest = 0;
  for (let index = 1; index < times.length; index++) {
    const gap = times[index] - times[index - 1];
    longest = Math.max(longest, gap);
    missed += Math.max(0, Math.floor(gap / stepMs) - 1);
  }
  return { steps: Math.max(0, times.length - 1), missed, maxGapMs: round(longest) };
}

// CPU seconds by role between two readings over `seconds`, as a percentage of one core.
export function cpuShare(before, after, seconds) {
  return Object.fromEntries(Object.keys(after).map(role => [role, round((after[role] - (before[role] ?? 0)) / seconds * 100)]));
}

// One combat phase over a group of accounts: status checks and their sizes and round trips, casts with their
// eligible-to-cast times, and missed steps.
export function combatSummary(phase, ids) {
  const entries = ids.map(id => phase.accounts[id]);
  const sum = pick => entries.reduce((total, entry) => total + pick(entry), 0);
  const count = sum(entry => entry.status.count);
  const kb = bytes => (count ? round(bytes / count / 1024) : null);
  const casts = entries.flatMap(entry => entry.casts);
  const after = by => latencyStats(casts.filter(cast => cast.by === by).map(cast => cast.ms));
  return {
    checksPerSecond: round(count / phase.seconds),
    receivedKB: kb(sum(entry => entry.status.receivedBytes)),
    sentKB: kb(sum(entry => entry.status.sentBytes)),
    replyKB: kb(sum(entry => entry.status.replyBytes)),
    roundTrip: latencyStats(entries.flatMap(entry => entry.status.roundTripsMs)),
    casts: casts.length,
    castLatency: latencyStats(casts.map(cast => cast.ms)),
    afterTarget: after('target'),
    afterSkill: after('skill'),
    steps: sum(entry => entry.steps.steps),
    missed: sum(entry => entry.steps.missed),
    maxGapMs: Math.max(0, ...entries.map(entry => entry.steps.maxGapMs)),
  };
}

const show = value => (value == null ? 'n/a' : String(value));
const table = (header, rows) => [
  `| ${header.join(' | ')} |`,
  `| ${header.map(() => '---').join(' | ')} |`,
  ...rows.map(row => `| ${row.map(show).join(' | ')} |`),
].join('\n');

// Reports before shownMs have only the drawn figures.
function describeLatency(switching) {
  const latency = latencyStats(switching.latenciesMs);
  const shown = latencyStats(switching.shownMs ?? []);
  const shownText = shown ? `; data shown ${shown.median} / ${shown.p95} / ${shown.max}` : '';
  return latency && `${latency.median} / ${latency.p95} / ${latency.max} (n=${latency.count}, wrong ${switching.wrong}, timed out ${switching.timedOut}${shownText})`;
}

function capacityRow({ accounts, loadAverage, result }) {
  if (result.error) return [accounts, `failed: ${result.error}`, ...Array(11).fill(null)];
  const { documents, startup, settled, cpu, switching } = result;
  return [
    accounts,
    `${documents.game.count} (${documents.game.pids} PIDs)`,
    `${documents.panel.count} (${documents.panel.pids} PIDs)`,
    result.startupSeconds,
    startup.workingSetMB?.total,
    startup.footprintMB?.total,
    settled.workingSetMB?.total,
    settled.footprintMB ? `${settled.footprintMB.total} (game ${settled.footprintMB.game}, panel ${settled.footprintMB.panel}, other ${settled.footprintMB.other})` : null,
    settled.privateMB?.total,
    cpu ? `${cpu.percentOfOneCore} / ${cpu.percentOfAllCores}` : null,
    describeLatency(switching),
    `${settled.system.freeMB} free, swap ${show(settled.system.swapUsedMB)}, ${show(settled.system.pressure)}`,
    loadAverage.map(value => value.toFixed(2)).join(' '),
  ];
}

// The settled reading, then one after each round of selections, so growth across rounds shows accumulation.
function repeatedSwitchingRows({ accounts, result }) {
  if (result.error || !result.afterSwitching?.length) return [];
  const row = (label, documents, reading) => [
    accounts,
    label,
    `${documents.game.count}, ${documents.panel.count}`,
    reading.footprintMB ? `${reading.footprintMB.total} (game ${reading.footprintMB.game}, panel ${reading.footprintMB.panel}, other ${reading.footprintMB.other})` : null,
    reading.workingSetMB?.total,
    reading.privateMB?.total,
  ];
  return [
    row('settled, before switching', result.documents, result.settled),
    ...result.afterSwitching.map(entry => row(`after ${entry.switches} selections`, entry.documents, entry)),
  ];
}

function continuitySection({ accounts, result }) {
  if (result.error) return `Continuity fixture at ${accounts} accounts failed: ${result.error}`;
  const { phases, pages, panelLoads, trainingAfter, panelLoss } = result.continuity;
  const progress = table(
    ['Phase', 'Seconds', ...pages.map(page => page.id)],
    phases.map(phase => [
      phase.name,
      round(phase.durationMs / 1000),
      ...pages.map(({ id }) => {
        const entry = phase.accounts[id];
        const checks = entry.statusChecks === undefined ? '' : `, ${entry.statusChecks > 0 ? '' : 'STALLED '}${entry.statusChecks} status checks`;
        return `${entry.progressed ? 'progressed' : 'STALLED'} ${show(entry.ticks)}/${entry.expected} (${show(entry.ratio)})${checks}`;
      }),
    ]),
  );
  const identity = table(
    ['Account', 'Game document (before, after)', 'Page token kept', 'Connection opens, closes', 'Replaced'],
    pages.map(page => [
      page.id,
      `${page.documentBefore}, ${page.documentAfter}`,
      page.pageTokenKept ? 'yes' : 'no',
      `${page.connections.opens}, ${page.connections.closes}`,
      page.replaced ? 'YES' : 'no',
    ]),
  );
  return [
    `Selection latency while switching, median / p95 / max ms: ${show(describeLatency(result.switching))}.`,
    '',
    `Heartbeat ticks seen / expected at ${TICK_MS} ms (ratio), and the Tự Đánh status checks the session host sent each page:`,
    '',
    progress,
    '',
    `Game documents and test connections from the start of the first phase to the end of the last. Panel documents loaded in that time: ${panelLoads}.`,
    '',
    identity,
    ...(trainingAfter ? [
      '',
      `Tự Đánh still running on every account after the last phase: ${pages.every(({ id }) => trainingAfter[id]) ? 'yes' : `NO (${JSON.stringify(trainingAfter)})`}.`,
      `After the panel's renderer was crashed, Tự Đánh stopped on every account: ${panelLoss.stoppedAll ? `yes, within ${panelLoss.ms} ms` : `NO (${JSON.stringify(panelLoss.active)})`}.`,
    ] : []),
  ].join('\n');
}

const stats = latency => latency && `${latency.median} / ${latency.p95} / ${latency.max}`;
const median = latency => latency && `${latency.median} (n=${latency.count})`;
const combatLabel = run => [run.targetMode, run.statusPath, run.repeat];

function combatOverheadRows(run) {
  if (run.result.error) return [[...combatLabel(run), `failed: ${run.result.error}`, ...Array(6).fill(null)]];
  return run.result.combat.phases.map((phase) => {
    const all = combatSummary(phase, Object.keys(phase.accounts));
    const { cpu, memory } = phase;
    return [
      ...combatLabel(run),
      phase.name,
      `${cpu.total} (game ${cpu.game}, host ${cpu.host}, main ${cpu.main}, GPU ${cpu.gpu}, panel ${cpu.panel}, other ${cpu.other})`,
      all.checksPerSecond,
      `${show(all.receivedKB)}, ${show(all.sentKB)}`,
      all.replyKB,
      stats(all.roundTrip),
      memory.footprintMB ? `${memory.footprintMB.total} (game ${memory.footprintMB.game}, panel ${memory.footprintMB.panel}, other ${memory.footprintMB.other})` : null,
    ];
  });
}

function combatTimingRows(run) {
  if (run.result.error) return [];
  return run.result.combat.phases.flatMap((phase) => {
    const [first, ...rest] = Object.keys(phase.accounts);
    return [[first, [first]], [`other ${rest.length}`, rest]].map(([label, ids]) => {
      const group = combatSummary(phase, ids);
      return [
        ...combatLabel(run), phase.name, label, group.casts, stats(group.castLatency), median(group.afterTarget), median(group.afterSkill),
        `${group.missed} / ${group.steps}`, group.maxGapMs,
      ];
    });
  });
}

function combatSection(runs, phaseSeconds) {
  if (!runs.length) return [];
  const stillRunning = runs.filter(run => !run.result.error)
    .every(run => Object.values(run.result.combat.trainingAfter).every(Boolean));
  return [
    '## Combat load',
    '',
    `Tự Đánh on every account against the same deterministic sequence: whenever no target is alive, one appears next to the character every 1,537 ms and falls to three casts of one skill with a 440 ms cooldown. A player target opens with an attack on the character, as in PK. The first account is shown and the others hidden, then the benchmark switches tabs every 500 ms, then minimizes the window, ${phaseSeconds} s each. Status path full is what the session host sends today; small is the benchmark's stand-in, swapped in by main, that sends only a status call to the running routine.`,
    '',
    'Overhead, all accounts. CPU is the share of one core over the phase. Request KB is per status check, as main got it from the host and as it sent it to the page. The round trip is main to the page and back, in ms. Memory is the OS footprint at the end of the phase.',
    '',
    table(
      ['Target', 'Status path', 'Run', 'Phase', 'CPU % of one core', 'Status checks /s', 'Request KB (from host, to page)', 'Reply KB', 'Round trip ms (median / p95 / max)', 'OS footprint MB'],
      runs.flatMap(combatOverheadRows),
    ),
    '',
    'Combat timing in each page. Eligible to cast is from the later of the target appearing and the skill being ready until the cast call, in ms; it is split by which came last. A missed step is an 80 ms Tự Đánh step that did not run on time.',
    '',
    table(
      ['Target', 'Status path', 'Run', 'Phase', 'Accounts', 'Casts', 'Eligible to cast ms (median / p95 / max)', 'After target appeared, median ms', 'After skill ready, median ms', 'Missed steps / steps', 'Longest step gap ms'],
      runs.flatMap(combatTimingRows),
    ),
    '',
    `Tự Đánh still running on every account at the end: ${stillRunning ? 'yes' : 'NO'}.`,
    '',
  ];
}

export function renderReport(report) {
  const { revision, environment, runs } = report;
  const versions = runs.find(run => run.result.versions)?.result.versions;
  const capacity = runs.filter(run => run.scenario === 'capacity');
  const continuity = runs.filter(run => run.scenario === 'continuity');
  const combat = runs.filter(run => run.scenario === 'combat');
  return [
    '# Auto MCT desktop benchmark',
    '',
    `Created ${report.createdAt}. Local placeholder game pages only: no live game or login, and the only routine is Tự Đánh on a stand-in client with an empty map, so this measures the app's own overhead, not live capacity.`,
    '',
    '## Environment',
    '',
    `- Revision: ${revision.commit}${revision.dirty ? ' with uncommitted changes' : ''}`,
    `- OS: ${environment.os}, ${environment.arch}`,
    `- Hardware: ${environment.hardware}, ${environment.cpu} x${environment.cores}, ${environment.memoryMB} MB RAM`,
    `- App ${show(versions?.app)}, Electron ${show(versions?.electron)}, Chromium ${show(versions?.chrome)}`,
    `- Settle time ${report.settings.settleSeconds} s, ${report.settings.switches} selections per round, ${report.settings.rounds ?? 1} round${report.settings.rounds > 1 ? 's' : ''} per capacity run`,
    '',
    '## Method',
    '',
    '- Each run starts a fresh app process with a disposable profile and the configured accounts. The real side panel loads, and every account loads a local placeholder game page served in place of the game URL; any other request from a game view fails.',
    '- Documents: web contents loaded on the game page or the panel, and their distinct renderer PIDs.',
    '- Startup: main process start until every game and panel document has loaded and every placeholder page has opened its test connection. Settled: after the settle time.',
    '- Working-set sum: `app.getAppMetrics()` working sets added up, the same figure as the metrics CSV `Total` row. Pages shared between processes are counted in each, so it is not unique physical RAM.',
    '- OS footprint: macOS `footprint` phys_footprint per app process, added up. Private bytes: Windows `privateBytes` added up. Each is reported only on its own OS.',
    '- System: free memory from the OS, macOS swap used and memory pressure level.',
    '- CPU: cumulative CPU time of every app process over the settle window, as a percentage of one core / of all cores.',
    "- Selection latency: from selecting an account until the panel shows that account's data and has drawn a frame (median / p95 / max ms). Data shown is the part until that data was on the page, before the panel's next frame. Wrong counts selections where the panel was not visible or another account's game was.",
    `- Continuity: each placeholder page counts a ${TICK_MS} ms heartbeat, holds a WebSocket test connection to a local server, and has a stand-in client with an empty map on which every account runs Tự Đánh, while the benchmark switches tabs and minimizes and restores the window. At the end it crashes the panel's renderer, which must stop Tự Đánh on every account.`,
    '',
    '## Capacity',
    '',
    table(
      ['Accounts', 'Game docs', 'Panel docs', 'Startup s', 'Startup working-set sum MB', 'Startup OS footprint MB', 'Settled working-set sum MB', 'Settled OS footprint MB', 'Settled private bytes MB', 'Settled CPU % one core / all cores', 'Selection latency ms', 'System memory MB', 'Load average before'],
      capacity.map(capacityRow),
    ),
    '',
    '## Repeated switching',
    '',
    'Documents and memory after the settle time, then after each round of selections. Documents or memory that keep growing from round to round would mean switching accumulates.',
    '',
    table(
      ['Accounts', 'Reading', 'Game, panel docs', 'OS footprint MB', 'Working-set sum MB', 'Private bytes MB'],
      capacity.flatMap(repeatedSwitchingRows),
    ),
    '',
    '## Continuity',
    '',
    ...continuity.map(run => `### ${run.accounts} accounts\n\n${continuitySection(run)}\n`),
    ...combatSection(combat, report.settings.combatPhaseSeconds),
  ].join('\n');
}
