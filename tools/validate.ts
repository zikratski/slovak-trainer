import { validateContent } from '../src/core/validate';
import { resolveDataDir } from './lib/data-dir';
import { loadContent } from './lib/load-content';
import { isManifestFresh } from './lib/manifest';

const dataDir = resolveDataDir();
const { files, issues: unreadable } = loadContent(dataDir);
const issues = [...unreadable, ...validateContent(files)];
if (!isManifestFresh(dataDir))
  issues.push({
    severity: 'error',
    path: 'manifest.json',
    message: 'не совпадает с файлами, запусти npm run build-manifest',
  });
const errors = issues.filter((issue) => issue.severity === 'error');
const warnings = issues.filter((issue) => issue.severity === 'warning');

const print = ({ path, id, message }: (typeof issues)[number]) =>
  `  ${path}${id ? ` [${id}]` : ''}: ${message}`;

if (errors.length > 0) console.error(`Ошибки:\n${errors.map(print).join('\n')}`);
if (warnings.length > 0) {
  const shown = process.argv.includes('--all') ? warnings : warnings.slice(0, 10);
  console.warn(`Предупреждения:\n${shown.map(print).join('\n')}`);
  if (shown.length < warnings.length)
    console.warn(`  …и ещё ${warnings.length - shown.length} (все: npm run validate -- --all)`);
}
console.log(`Файлов: ${files.length}, ошибок: ${errors.length}, предупреждений: ${warnings.length}`);
if (errors.length > 0) process.exitCode = 1;
