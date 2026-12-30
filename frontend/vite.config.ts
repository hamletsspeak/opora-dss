import { readFileSync } from 'node:fs';
import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Bundle the fallback with the worker so it needs neither a network request nor a page cache.
const offlineWorker: Plugin = {
  name: 'klar-offline-worker',
  apply: 'build',
  generateBundle() {
    const icon = readFileSync('public/favicon.svg').toString('base64');
    const page = readFileSync('src/offline.html', 'utf8').replaceAll('{{icon}}', `data:image/svg+xml;base64,${icon}`);
    const worker = readFileSync('src/sw.js', 'utf8');
    this.emitFile({
      type: 'asset',
      fileName: 'sw.js',
      source: `const offlinePage = ${JSON.stringify(page)};\n${worker}`,
    });
  },
};

export default defineConfig(({ mode }) => {
  const { API_PROXY_TARGET, VITE_SITE_URL } = loadEnv(mode, process.cwd(), ['API_PROXY_TARGET', 'VITE_SITE_URL']);
  const host = process.env.VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_URL || 'opora-dss.vercel.app';
  const site = new URL(VITE_SITE_URL || `https://${host}`);
  if (!['http:', 'https:'].includes(site.protocol)) throw new Error('VITE_SITE_URL must be an HTTP(S) URL');
  const proxy = {
    '/api': {
      target: API_PROXY_TARGET || 'http://127.0.0.1:8787',
      changeOrigin: true,
    },
  };
  return {
    plugins: [react(), offlineWorker],
    define: { 'import.meta.env.VITE_SITE_URL': JSON.stringify(site.origin) },
    server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
    preview: { host: '127.0.0.1', port: 5173, proxy },
  };
});
