import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { Plugin } from 'vite';
import { resolveDataDir } from './data-dir.ts';
import { buildManifest } from './manifest.ts';

/** Dev server only: serves content/ of the private data repository under /local-content/. */
export function localContent(): Plugin {
  return {
    name: 'local-content',
    apply: 'serve',
    configureServer(server) {
      const prefix = `${server.config.base}local-content/`;
      server.middlewares.use((request, response, next) => {
        const url = (request.url ?? '').split('?')[0]!;
        if (!url.startsWith(prefix)) return next();
        let wanted = '';
        try {
          wanted = decodeURI(url.slice(prefix.length));
        } catch {
          // A malformed address matches no file.
        }
        const dataDir = resolveDataDir();
        const manifest = buildManifest(dataDir);
        // Only files from the manifest can be read, so no path can leave content/.
        const body =
          wanted === 'manifest.json'
            ? JSON.stringify(manifest)
            : manifest.files.some((file) => file.path === wanted)
              ? readFileSync(path.join(dataDir, 'content', wanted))
              : undefined;
        response.statusCode = body === undefined ? 404 : 200;
        response.setHeader('Content-Type', 'application/json; charset=utf-8');
        response.end(body ?? '{}');
      });
    },
  };
}
