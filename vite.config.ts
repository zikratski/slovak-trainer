import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  // GitHub Pages serves the app from /<repository>/.
  base: '/slovak-trainer/',
  plugins: [react()],
  test: { include: ['tests/**/*.test.ts'] },
});
