import { spawnSync } from 'node:child_process';
import { readdir } from 'node:fs/promises';
import { extname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
// Third-party and generated trees are ignored wherever they nest (`extension/vendor`,
// `spike/node_modules`); only `tests/fixtures` is anchored to the project root.
const ignoredNames = new Set(['node_modules', '.git', 'vendor']);
const ignoredPaths = new Set(['tests/fixtures']);

async function collect(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    const rel = relative(root, path);
    if (entry.isDirectory()) {
      if (ignoredNames.has(entry.name)) continue;
      if (![...ignoredPaths].some((prefix) => rel === prefix || rel.startsWith(`${prefix}/`))) files.push(...await collect(path));
    } else if (['.js', '.mjs'].includes(extname(entry.name))) {
      files.push(path);
    }
  }
  return files;
}

const files = await collect(root);
for (const file of files) {
  const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout);
    process.exit(result.status || 1);
  }
}
console.log(`Syntax checked ${files.length} first-party JavaScript files.`);

