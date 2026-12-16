import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';
import { localContent } from './tools/lib/local-content-plugin.ts';

export default defineConfig({
  // GitHub Pages serves the app from /<repository>/.
  base: '/slovak-trainer/',
  plugins: [react(), localContent()],
  test: { include: ['tests/**/*.test.ts'] },
});
