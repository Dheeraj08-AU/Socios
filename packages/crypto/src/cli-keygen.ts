// Prints fresh development keys in .env format: npm run crypto:keygen
// The output is secret. Paste it into .env (never .env.example) and do not share it.
import { generateKey } from './config.ts';

const now = new Date();
const keyId = `local-${String(now.getUTCFullYear())}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;

process.stdout.write(`HIAB_KEK_ACTIVE=${keyId}\nHIAB_KEKS=${keyId}:${generateKey()}\nHIAB_HASH_KEY=${generateKey()}\n`);
