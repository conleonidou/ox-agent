import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { defineConfig } from '@playwright/test';

/** Screenshot runs for docs/ux-review/redesign (not part of the e2e suite). Fresh relay + API on their own ports. */
process.env.OXP_SHOTS_DIR ??= mkdtempSync(join(tmpdir(), 'oxp-shots-'));
const dir = process.env.OXP_SHOTS_DIR;
const root = resolve(import.meta.dirname, '../../..');
const ports = { relay: 4131, api: 4031 };
const admin = 'shots-relay-admin-token-0001';
const node = 'node --disable-warning=ExperimentalWarning --import tsx src/main.ts';

export default defineConfig({
  testDir: '.',
  workers: 1,
  timeout: 300_000,
  expect: { timeout: 30_000 },
  reporter: [['list']],
  outputDir: join(dir, 'results'),
  use: { channel: 'chrome', baseURL: `http://localhost:${ports.api}` },
  webServer: [
    { command: node, cwd: join(root, 'apps/relay'), env: { RELAY_PORT: String(ports.relay), RELAY_ADMIN_TOKEN: admin, RELAY_DB: join(dir, 'relay.sqlite') }, port: ports.relay, reuseExistingServer: false },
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
        WEB_DIST: resolve(import.meta.dirname, '../dist'),
        RELAY_POLL_SECONDS: '2',
        OX_NEXT_UPDATE_DATE: '2026-12-15',
      },
      url: `http://127.0.0.1:${ports.api}/api/auth/state`,
      reuseExistingServer: false,
    },
  ],
});
