import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Manifest } from '../../src/core/content';

/** Lists every JSON file under content/ with its hash, in a stable order. */
export function buildManifest(dataDir: string): Manifest {
  const root = path.join(dataDir, 'content');
  if (!existsSync(root)) throw new Error(`Нет папки ${root}`);
  const files = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.json'))
    .map((entry) => path.join(entry.parentPath, entry.name))
    .map((fullPath) => {
      const raw = readFileSync(fullPath);
      return {
        path: path.relative(root, fullPath).replaceAll('\\', '/'),
        sha256: createHash('sha256').update(raw).digest('hex'),
        bytes: raw.length,
      };
    })
    .filter((file) => file.path !== 'manifest.json')
    .sort((a, b) => (a.path < b.path ? -1 : 1));
  return { version: 1, files };
}
