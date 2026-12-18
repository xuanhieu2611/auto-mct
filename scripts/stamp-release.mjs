// Marks extension/build.mjs as a release, so the shipped panel shows only the user view.
// The release workflow runs it before zipping the extension and before packaging the app.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const file = fileURLToPath(new URL('../extension/build.mjs', import.meta.url));
const source = readFileSync(file, 'utf8');
const stamped = source.replace(/^export const RELEASE = false;$/m, 'export const RELEASE = true;');
if (stamped === source) throw new Error('extension/build.mjs has no `export const RELEASE = false;` line to stamp');
writeFileSync(file, stamped);
console.log('Stamped extension/build.mjs as a release.');
