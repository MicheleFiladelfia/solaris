// Verifies that the committed index.html matches the current sources.
// Rebuilds in place, compares, and restores the previous file on mismatch.
import { readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'index.html');
const before = readFileSync(out, 'utf8');
const r = spawnSync(process.execPath, [path.join(root, 'source', 'build.mjs')], {
  cwd: path.join(root, 'source'), encoding: 'utf8', stdio: 'inherit',
});
if (r.status !== 0) process.exit(r.status ?? 1);
const after = readFileSync(out, 'utf8');
if (after !== before) {
  writeFileSync(out, before);
  console.error('index.html is stale: run "cd source && npm run build" and commit the result.');
  process.exit(1);
}
console.log('index.html is up to date.');
