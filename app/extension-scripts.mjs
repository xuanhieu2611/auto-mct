// Extension files injected into a game page, as chrome.scripting.executeScript({ files }) does.
// Pure: no electron import, so tests load it directly. Like content scripts, they run in their own isolated world,
// apart from the game's scripts and from the game preload's, which exposes their API there.
import { readFile } from 'node:fs/promises';
import { inside } from './panel-files.mjs';

// Shared with game/preload.cjs, which is sandboxed and can't import this module.
export const EXTENSION_WORLD = 1001;
// Chromium already defines `chrome` in every world and contextBridge can't bind over it, so the preload
// exposes the content-script API under this name and each injected file sees it as `chrome`.
export const EXTENSION_API_KEY = 'mctExtensionApi';

// The scripts for executeJavaScriptInIsolatedWorld, in order. Only .js files under the extension's root load,
// and a file that can't be read rejects them all, so nothing runs.
export async function loadExtensionScripts(root, files) {
  if (!Array.isArray(files) || !files.length) throw new Error('No files to inject.');
  return Promise.all(files.map(async (file) => {
    const path = typeof file === 'string' && file.endsWith('.js') ? inside(root, file) : null;
    let code;
    try {
      if (!path) throw new Error('Not an extension script');
      code = await readFile(path, 'utf8');
    } catch {
      throw new Error(`Could not load file: '${file}'.`);
    }
    return { code: `((chrome) => {\n${code}\n})(globalThis.${EXTENSION_API_KEY});`, url: `mct://panel/${file}` };
  }));
}
