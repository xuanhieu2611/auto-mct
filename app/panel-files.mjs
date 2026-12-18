// What the mct: protocol serves to panel views. Pure: no electron import, so tests load it directly.
// mct://panel/side-panel/host.mjs is the app's host module, mct://panel/app-host/<file> is under app/host/,
// and everything else under mct://panel/ is the extension's own file, read-only.
import { readFile } from 'node:fs/promises';
import { extname, isAbsolute, relative, resolve, sep } from 'node:path';

export const PANEL_URL = 'mct://panel/side-panel/index.html';

const HOST_PATH = '/side-panel/host.mjs';
const APP_HOST_PREFIX = '/app-host/';

// The panel runs under the same script rules as an extension page.
const CSP = "script-src 'self'; object-src 'none'";

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

export function mimeType(path) {
  return MIME_TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
}

// A file under root, or null when any segment could step outside it or name it in another way.
export function inside(root, path) {
  const segments = path.split('/');
  if (segments.some(segment => ['', '.', '..'].includes(segment) || /[\\:\0]/.test(segment))) return null;
  const file = resolve(root, ...segments);
  const rest = relative(root, file);
  if (!rest || rest === '..' || rest.startsWith(`..${sep}`) || isAbsolute(rest)) return null;
  return file;
}

// roots: { extension, appHost, panelHost }, where panelHost is the app's host.mjs file itself.
export function resolvePanelFile(url, roots) {
  let parsed;
  let path;
  try {
    parsed = new URL(url);
    path = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'mct:' || parsed.host !== 'panel') return null;
  if (path === HOST_PATH) return roots.panelHost;
  if (path.startsWith(APP_HOST_PREFIX)) return inside(roots.appHost, path.slice(APP_HOST_PREFIX.length));
  return inside(roots.extension, path.slice(1));
}

// The protocol handler's response. Only reads, and only the files resolvePanelFile allows.
export async function panelResponse(request, roots) {
  if (request.method !== 'GET') return new Response(null, { status: 405 });
  const file = resolvePanelFile(request.url, roots);
  if (!file) return new Response(null, { status: 404 });
  try {
    const body = await readFile(file);
    return new Response(body, { headers: { 'content-type': mimeType(file), 'content-security-policy': CSP } });
  } catch (error) {
    if (['ENOENT', 'EISDIR', 'ENOTDIR'].includes(error.code)) return new Response(null, { status: 404 });
    throw error;
  }
}
