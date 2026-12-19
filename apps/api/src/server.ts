// Starts the API: npm run api:start (reads .env through node --env-file-if-exists).
import { createDb } from '#db';
import { configureCryptoFromEnv } from '#crypto';
import { configureEvidenceFromEnv } from '#evidence';
import { relyingPartyFromEnv } from '#identity';
import { buildApi } from './app.ts';

const url = process.env['DATABASE_URL'];
if (!url) throw new Error('DATABASE_URL is not set; see .env.example');
configureCryptoFromEnv();
configureEvidenceFromEnv();

const database = createDb(url);
const { app } = await buildApi({
  db: database.db,
  rp: relyingPartyFromEnv(),
  logger: true,
  trustProxy: process.env['HIAB_TRUST_PROXY'] === 'true',
});

const port = Number(process.env['HIAB_API_PORT'] ?? 4000);
const host = process.env['HIAB_API_HOST'] ?? '127.0.0.1';
await app.listen({ port, host });

let closing = false;
const shutdown = async () => {
  if (closing) return;
  closing = true;
  await app.close();
  await database.close();
};
process.once('SIGTERM', () => void shutdown());
process.once('SIGINT', () => void shutdown());
