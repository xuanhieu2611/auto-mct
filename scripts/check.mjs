import { spawnSync } from 'node:child_process';
import { accessSync, readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
const app = join(root, 'extension');
const manifest = JSON.parse(readFileSync(join(app, 'manifest.json'), 'utf8'));
if (manifest.manifest_version !== 3) throw new Error('Expected a Manifest V3 extension');
for (const entry of [manifest.background?.service_worker, manifest.side_panel?.default_path]) {
  if (!entry) throw new Error('Missing service worker or side panel in the extension manifest');
  accessSync(join(app, entry));
}
// One version number for both shells, so a release tag names one build of each.
const appVersion = JSON.parse(readFileSync(join(root, 'app', 'package.json'), 'utf8')).version;
if (appVersion !== manifest.version) {
  throw new Error(`The app's version ${appVersion} differs from the extension's ${manifest.version}`);
}

function* sources(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'node_modules') yield* sources(path);
    }
    else if (entry.isFile() && /\.[cm]?js$/.test(entry.name)) yield path;
  }
}

let checked = 0;
for (const dir of ['app', 'extension', 'scripts', 'tests', 'tools']) {
  for (const file of sources(join(root, dir))) {
    const result = spawnSync(process.execPath, ['--check', file], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) process.exit(result.status ?? 1);
    checked++;
  }
}
console.log(`Checked ${checked} JavaScript files and the extension manifest entry points.`);
