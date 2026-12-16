import { type Manifest, ManifestSchema, parseContent } from '../core/content';
import type { StoredFile, TrainerDb } from './db';

/** Where content comes from: the dev server now, GitHub later. */
export type ContentSource = {
  manifest(): Promise<unknown>;
  file(path: string): Promise<unknown>;
};

/**
 * Downloads only changed files and swaps them in with one transaction.
 * Content that does not fit the schema is rejected as a whole, so the old one stays usable.
 */
export async function pullContent(db: TrainerDb, source: ContentSource): Promise<number> {
  const manifest: Manifest = ManifestSchema.parse(await source.manifest());
  const local = new Map((await db.files.toArray()).map((file) => [file.path, file]));
  const changed = manifest.files.filter((file) => local.get(file.path)?.sha256 !== file.sha256);
  const wanted = new Set(manifest.files.map((file) => file.path));
  const removed = [...local.keys()].filter((path) => !wanted.has(path));
  if (changed.length === 0 && removed.length === 0) return 0;

  const downloaded: StoredFile[] = await Promise.all(
    changed.map(async ({ path, sha256 }) => ({ path, sha256, json: await source.file(path) })),
  );
  const next = new Map(local);
  for (const path of removed) next.delete(path);
  for (const file of downloaded) next.set(file.path, file);
  parseContent([...next.values()]);

  await db.transaction('rw', db.files, async () => {
    await db.files.bulkDelete(removed);
    await db.files.bulkPut(downloaded);
  });
  return changed.length + removed.length;
}

async function getJson(url: string): Promise<unknown> {
  const response = await fetch(url, { cache: 'no-store' });
  if (!response.ok) throw new Error(`${response.status} ${url}`);
  return response.json();
}

/** Served by the dev server from ../slovak-trainer-data; never part of a build. */
export const devServerSource: ContentSource = {
  manifest: () => getJson(`${import.meta.env.BASE_URL}local-content/manifest.json`),
  file: (path) => getJson(`${import.meta.env.BASE_URL}local-content/${encodeURI(path)}`),
};
