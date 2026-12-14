import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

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
    plugins: [react()],
    define: { 'import.meta.env.VITE_SITE_URL': JSON.stringify(site.origin) },
    server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy },
    preview: { host: '127.0.0.1', port: 5173, proxy },
  };
});
