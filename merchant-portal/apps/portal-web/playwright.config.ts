import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { defineConfig } from '@playwright/test';

/**
 * End-to-end tests in the installed Chrome (no browser download). They start their own relay and
 * portal API with fresh databases; the API serves the production build (`npm run build` first, which
 * `npm run e2e` does), so every flow runs under the real Content Security Policy. A Vite dev server is
 * started too, to check its /api proxy. Worker processes inherit the run directory via the environment.
 */
process.env.OXP_E2E_DIR ??= mkdtempSync(join(tmpdir(), 'oxp-web-e2e-'));
const dir = process.env.OXP_E2E_DIR;
const root = resolve(import.meta.dirname, '../..');
const ports = { relay: 4121, api: 4021, dev: 5185 };
const admin = 'e2e-relay-admin-token-0001';
const node = 'node --disable-warning=ExperimentalWarning --import tsx src/main.ts';

export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  fullyParallel: false,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  outputDir: join(dir, 'results'),
  use: { channel: 'chrome', baseURL: `http://localhost:${ports.api}`, trace: 'retain-on-failure' },
  webServer: [
    {
      command: node,
      cwd: join(root, 'apps/relay'),
      env: { RELAY_PORT: String(ports.relay), RELAY_ADMIN_TOKEN: admin, RELAY_DB: join(dir, 'relay.sqlite') },
      port: ports.relay,
      reuseExistingServer: false,
    },
    {
      command: node,
      cwd: join(root, 'apps/portal-api'),
      env: {
        API_PORT: String(ports.api),
        PORTAL_ORIGIN: `http://localhost:${ports.api}`,
        RELAY_URL: `http://127.0.0.1:${ports.relay}`,
        RELAY_ADMIN_TOKEN: admin,
        DEV_LOGIN: '1',
        PORTAL_DB: join(dir, 'portal.sqlite'),
        WEB_DIST: resolve(import.meta.dirname, 'dist'),
        // Push instead of pull: the API fetches from the relay by itself; fast for the tests.
        RELAY_POLL_SECONDS: '1',
        OX_NEXT_UPDATE_DATE: '2026-12-15',
      },
      url: `http://127.0.0.1:${ports.api}/api/auth/state`,
      reuseExistingServer: false,
    },
    {
      command: 'npx vite',
      cwd: import.meta.dirname,
      env: { WEB_PORT: String(ports.dev), API_URL: `http://127.0.0.1:${ports.api}` },
      url: `http://localhost:${ports.dev}/`,
      reuseExistingServer: false,
    },
  ],
});
