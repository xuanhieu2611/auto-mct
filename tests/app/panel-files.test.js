const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdir, mkdtemp, rm, writeFile } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const load = import('../../app/panel-files.mjs');

const roots = { extension: '/repo/extension', appHost: '/repo/app/host', panelHost: '/repo/app/panel/host.mjs' };

test('the panel page and its modules come from the extension', async () => {
  const { PANEL_URL, resolvePanelFile } = await load;
  assert.equal(resolvePanelFile(PANEL_URL, roots), join('/repo/extension', 'side-panel', 'index.html'));
  assert.equal(resolvePanelFile('mct://panel/game/page-adapter.mjs', roots), join('/repo/extension', 'game', 'page-adapter.mjs'));
  assert.equal(resolvePanelFile('mct://panel/side-panel/panel.css?v=1#top', roots), join('/repo/extension', 'side-panel', 'panel.css'));
});

test('host.mjs is swapped for the app version and app-host serves app/host', async () => {
  const { resolvePanelFile } = await load;
  assert.equal(resolvePanelFile('mct://panel/side-panel/host.mjs', roots), '/repo/app/panel/host.mjs');
  assert.equal(resolvePanelFile('mct://panel/app-host/chrome-api.mjs', roots), join('/repo/app/host', 'chrome-api.mjs'));
});

test('no request reaches outside its root', async () => {
  const { resolvePanelFile } = await load;
  // Plain dot segments are folded by the URL parser before the path is read, so they stay in the extension.
  assert.equal(resolvePanelFile('mct://panel/../../package.json', roots), join('/repo/extension', 'package.json'));
  assert.equal(resolvePanelFile('mct://panel/%2e%2e/app/main.mjs', roots), join('/repo/extension', 'app', 'main.mjs'));
  for (const url of [
    'mct://panel/',
    'mct://panel/side-panel/',
    'mct://panel//etc/passwd',
    'mct://panel/%2fetc%2fpasswd',
    'mct://panel/side-panel/..%2f..%2fpackage.json',
    'mct://panel/side-panel/%2e%2e%2f%2e%2e%2fapp/main.mjs',
    'mct://panel/side-panel/..%5c..%5cpackage.json',
    'mct://panel/C:%5cWindows%5cwin.ini',
    'mct://panel/side-panel/index.html%00.css',
    'mct://panel/app-host/',
    'mct://panel/app-host/..%2fmain.mjs',
    'mct://panel/%E0%A4%A',
    'mct://other/side-panel/index.html',
    'https://panel/side-panel/index.html',
    'not a url',
  ]) assert.equal(resolvePanelFile(url, roots), null, url);
});

test('files get the MIME type a module script and stylesheet need', async () => {
  const { mimeType } = await load;
  assert.equal(mimeType('panel.mjs'), 'text/javascript; charset=utf-8');
  assert.equal(mimeType('background.js'), 'text/javascript; charset=utf-8');
  assert.equal(mimeType('index.html'), 'text/html; charset=utf-8');
  assert.equal(mimeType('panel.css'), 'text/css; charset=utf-8');
  assert.equal(mimeType('manifest.json'), 'application/json; charset=utf-8');
  assert.equal(mimeType('ICON.PNG'), 'image/png');
  assert.equal(mimeType('README'), 'application/octet-stream');
});

test('responses read files, refuse anything but GET, and 404 what is missing', async (t) => {
  const { panelResponse } = await load;
  const dir = await mkdtemp(join(tmpdir(), 'auto-mct-panel-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const fileRoots = { extension: join(dir, 'extension'), appHost: join(dir, 'host'), panelHost: join(dir, 'host.mjs') };
  await mkdir(join(dir, 'extension', 'side-panel'), { recursive: true });
  await writeFile(join(dir, 'extension', 'side-panel', 'panel.mjs'), 'export {};\n');
  await writeFile(join(dir, 'secret.txt'), 'outside');

  const ok = await panelResponse(new Request('mct://panel/side-panel/panel.mjs'), fileRoots);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('content-type'), 'text/javascript; charset=utf-8');
  assert.match(ok.headers.get('content-security-policy'), /script-src 'self'/);
  assert.equal(await ok.text(), 'export {};\n');

  assert.equal((await panelResponse(new Request('mct://panel/side-panel/panel.mjs', { method: 'POST', body: 'x' }), fileRoots)).status, 405);
  assert.equal((await panelResponse(new Request('mct://panel/side-panel/missing.mjs'), fileRoots)).status, 404);
  assert.equal((await panelResponse(new Request('mct://panel/side-panel'), fileRoots)).status, 404);
  assert.equal((await panelResponse(new Request('mct://panel/side-panel/panel.mjs/x'), fileRoots)).status, 404);
  assert.equal((await panelResponse(new Request('mct://panel/..%2fsecret.txt'), fileRoots)).status, 404);
});
