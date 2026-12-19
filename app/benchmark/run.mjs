// Runs the desktop benchmark: a fresh app process per run with a disposable profile and local placeholder
// game pages, then a JSON and a Markdown report. Never contacts the live game. See docs/development.md#desktop-benchmark.
//   npm run benchmark -- [--accounts 1,10,40] [--continuity 3] [--combat <accounts>] [--targets monsters,players]
//     [--status full,small] [--phase 10] [--repeat 1] [--settle 30] [--switches 20] [--rounds 1] [--out <dir>]
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { arch, cpus, loadavg, release, tmpdir, totalmem, type, version } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { renderReport } from './report.mjs';

const RUN_TIMEOUT_MS = 15 * 60_000;
const appDir = fileURLToPath(new URL('..', import.meta.url));
const electron = createRequire(import.meta.url)('electron');

const { values: options } = parseArgs({
  options: {
    accounts: { type: 'string', default: '1,10,40' },
    continuity: { type: 'string', default: '3' },
    combat: { type: 'string', default: '' },
    targets: { type: 'string', default: 'monsters,players' },
    status: { type: 'string', default: 'full,small' },
    repeat: { type: 'string', default: '1' },
    phase: { type: 'string', default: '10' },
    settle: { type: 'string', default: '30' },
    switches: { type: 'string', default: '20' },
    rounds: { type: 'string', default: '1' },
    out: { type: 'string', default: join(appDir, 'benchmark-results') },
  },
});
const counts = list => list.split(',').filter(Boolean).map(Number);
const settings = { settleSeconds: Number(options.settle), switches: Number(options.switches), rounds: Number(options.rounds), repeat: Number(options.repeat), combatPhaseSeconds: Number(options.phase) };

function command(file, args) {
  try {
    return execFileSync(file, args, { cwd: appDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return null;
  }
}

function environment() {
  const hardware = process.platform === 'darwin' ? command('sysctl', ['-n', 'hw.model']) : null;
  return {
    os: `${type()} ${release()} (${version()})`,
    arch: arch(),
    hardware: hardware ?? 'unknown model',
    cpu: cpus()[0]?.model ?? 'unknown CPU',
    cores: cpus().length,
    memoryMB: Math.round(totalmem() / 1024 / 1024),
  };
}

async function runOnce(scenario, accounts, extra = {}) {
  const profile = await mkdtemp(join(tmpdir(), 'auto-mct-benchmark-'));
  const config = {
    scenario,
    userData: join(profile, 'user-data'),
    resultPath: join(profile, 'result.json'),
    accounts: Array.from({ length: accounts }, (_, index) => ({ id: `bench-${index + 1}`, label: `Benchmark ${index + 1}` })),
    settleSeconds: settings.settleSeconds,
    switches: settings.switches,
    rounds: settings.rounds,
    phases: { steadyMs: 5_000, switchingMs: 10_000, minimizedMs: 5_000, restoredMs: 5_000 },
    combatPhaseMs: settings.combatPhaseSeconds * 1000,
    ...extra,
  };
  const configPath = join(profile, 'config.json');
  await writeFile(configPath, JSON.stringify(config));
  const loadAverage = loadavg();
  console.log(`Running ${scenario} at ${accounts} account${accounts === 1 ? '' : 's'}${Object.keys(extra).length ? ` (${Object.values(extra).join(', ')})` : ''}...`);
  try {
    const output = [];
    const child = spawn(electron, [appDir, `--mct-benchmark=${configPath}`], { stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout.on('data', chunk => output.push(chunk));
    child.stderr.on('data', chunk => output.push(chunk));
    const timer = setTimeout(() => child.kill(), RUN_TIMEOUT_MS);
    await new Promise(resolve => child.on('close', resolve));
    clearTimeout(timer);
    let result;
    try {
      result = JSON.parse(await readFile(config.resultPath, 'utf8'));
    } catch {
      result = { error: `no result; app output: ${Buffer.concat(output).toString().trim().slice(-500)}` };
    }
    if (result.error) console.error(`  failed: ${result.error}`);
    return { scenario, accounts, ...extra, loadAverage, result };
  } finally {
    await rm(profile, { recursive: true, force: true });
  }
}

const runs = [];
const names = list => list.split(',').filter(Boolean);
// Repeats go round every scenario in turn, so matched runs alternate rather than run back to back.
for (let repeat = 1; repeat <= Number(options.repeat); repeat++) {
  for (const accounts of counts(options.accounts)) runs.push(await runOnce('capacity', accounts));
  for (const accounts of counts(options.continuity)) runs.push(await runOnce('continuity', accounts));
  for (const accounts of counts(options.combat)) {
    for (const targetMode of names(options.targets)) {
      for (const statusPath of names(options.status)) runs.push(await runOnce('combat', accounts, { targetMode, statusPath, repeat }));
    }
  }
}

const report = {
  createdAt: new Date().toISOString(),
  revision: {
    commit: command('git', ['rev-parse', '--short', 'HEAD']) ?? 'unknown',
    dirty: Boolean(command('git', ['status', '--porcelain'])),
  },
  environment: environment(),
  settings,
  runs,
};
await mkdir(options.out, { recursive: true });
const name = `benchmark-${report.createdAt.replace(/\.\d+Z$/, 'Z').replaceAll(':', '-')}`;
await writeFile(join(options.out, `${name}.json`), `${JSON.stringify(report, null, 2)}\n`);
await writeFile(join(options.out, `${name}.md`), renderReport(report));
console.log(`Report: ${join(options.out, `${name}.md`)}`);
if (runs.some(entry => entry.result.error)) process.exitCode = 1;
