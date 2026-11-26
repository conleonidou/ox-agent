import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { buildRelay } from './server';

const port = Number(process.env.RELAY_PORT ?? 4100);
const adminToken = process.env.RELAY_ADMIN_TOKEN;
if (!adminToken || adminToken.length < 16) {
  console.error('Set RELAY_ADMIN_TOKEN (16+ characters) to start the local relay.');
  process.exit(1);
}
const dbPath = process.env.RELAY_DB ?? '.data/relay.sqlite';
mkdirSync(dirname(dbPath), { recursive: true });
const app = await buildRelay({ dbPath, adminToken });
await app.listen({ host: '127.0.0.1', port });
console.log(`Local OX relay listening on http://127.0.0.1:${port} (ciphertext only, no IP logging).`);
