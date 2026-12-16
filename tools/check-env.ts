import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { resolveDataDir } from './lib/data-dir';

const dataDir = resolveDataDir();
const missing = ['content', 'logs', 'state', 'reports'].filter(
  (dir) => !existsSync(path.join(dataDir, dir)),
);
const sourceDir = path.join(dataDir, 'source');
const pdfs = existsSync(sourceDir) ? readdirSync(sourceDir).filter((f) => /\.pdf$/i.test(f)) : [];

console.log(`Node: ${process.version}`);
console.log(`Данные: ${dataDir}`);
console.log(`PDF в source/: ${pdfs.length}`);

if (missing.length > 0) {
  console.error(`Не хватает папок: ${missing.join(', ')}`);
  process.exitCode = 1;
}
