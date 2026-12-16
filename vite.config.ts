import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { defineConfig } from 'vitest/config';
import { localContent } from './tools/lib/local-content-plugin.ts';

/**
 * The page holds a GitHub token, so the published app may run only its own code
 * and talk only to its own site and the GitHub API.
 */
function contentSecurityPolicy(): Plugin {
  const policy = [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    "manifest-src 'self'",
    "worker-src 'self'",
    "connect-src 'self' https://api.github.com",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ');
  return {
    name: 'content-security-policy',
    apply: 'build',
    transformIndexHtml: () => [
      {
        tag: 'meta',
        attrs: { 'http-equiv': 'Content-Security-Policy', content: policy },
        injectTo: 'head-prepend',
      },
    ],
  };
}

export default defineConfig({
  // GitHub Pages serves the app from /<repository>/.
  base: '/slovak-trainer/',
  plugins: [
    react(),
    localContent(),
    contentSecurityPolicy(),
    VitePWA({
      // A new version is downloaded in the background and used from the next start,
      // so it never reloads the page under a half-written answer.
      registerType: 'autoUpdate',
      includeAssets: ['icon-192.png'],
      manifest: {
        id: '/slovak-trainer/',
        name: 'Slovenčina – tréner gramatiky',
        short_name: 'Slovenčina',
        description: 'Tréner slovenskej gramatiky',
        lang: 'sk',
        display: 'standalone',
        background_color: '#f4f6fb',
        theme_color: '#24408e',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
    }),
  ],
  test: { include: ['tests/**/*.test.ts'] },
});
