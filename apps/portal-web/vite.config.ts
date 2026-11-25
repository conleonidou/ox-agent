import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/**
 * Dev server on WEB_PORT (default 5173) proxying /api to the portal API (API_URL), so the browser
 * sees one origin, as in production where the API serves the built files (WEB_DIST).
 */
export default defineConfig({
  plugins: [react()],
  server: {
    port: Number(process.env.WEB_PORT ?? 5173),
    strictPort: true,
    host: 'localhost',
    proxy: { '/api': { target: process.env.API_URL ?? 'http://127.0.0.1:4000' } },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // The production CSP allows only same-origin files: no inlined scripts, styles or data-URI modules.
    assetsInlineLimit: 0,
    sourcemap: false,
    // Libraries change less often than the app, so they get their own cacheable files.
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'react', test: /node_modules[\/](react|react-dom|react-router|scheduler|cookie-es|@remix-run)[\/]/ },
            { name: 'crypto', test: /node_modules[\/](@noble|@hpke|@simplewebauthn)[\/]/ },
          ],
        },
      },
    },
  },
});
