import path from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Data repository location: SLOVAK_DATA_DIR, or ../slovak-trainer-data next to this repository. */
export function resolveDataDir(env: Record<string, string | undefined> = process.env): string {
  const configured = env.SLOVAK_DATA_DIR?.trim();
  return configured
    ? path.resolve(repoRoot, configured)
    : path.resolve(repoRoot, '../slovak-trainer-data');
}
