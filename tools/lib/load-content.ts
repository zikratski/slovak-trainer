import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { ContentFile, Issue } from '../../src/core/validate';

/** Reads every JSON file under content/. Unreadable JSON comes back as an issue. */
export function loadContent(dataDir: string): { files: ContentFile[]; issues: Issue[] } {
  const root = path.join(dataDir, 'content');
  if (!existsSync(root)) throw new Error(`Нет папки ${root}`);
  const files: ContentFile[] = [];
  const issues: Issue[] = [];
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
    const fullPath = path.join(entry.parentPath, entry.name);
    const relative = path.relative(root, fullPath).replaceAll('\\', '/');
    const raw = readFileSync(fullPath);
    try {
      files.push({ path: relative, bytes: raw.length, json: JSON.parse(raw.toString('utf8')) });
    } catch (cause) {
      issues.push({ severity: 'error', path: relative, message: `не читается JSON: ${cause}` });
    }
  }
  return { files, issues };
}
