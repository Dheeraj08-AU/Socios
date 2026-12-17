// Prints fresh development keys in .env format: npm run crypto:keygen
// The output is secret. Paste it into .env (never .env.example) and do not share it.
import { generateKeyPairSync } from 'node:crypto';
import { generateKey } from './config.ts';

const now = new Date();
const keyId = `local-${String(now.getUTCFullYear())}${String(now.getUTCMonth() + 1).padStart(2, '0')}`;

// Ed25519 evidence signing key (packages/evidence), PKCS#8 in base64.
const signingKey = generateKeyPairSync('ed25519').privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64');

process.stdout.write(
  `HIAB_KEK_ACTIVE=${keyId}\nHIAB_KEKS=${keyId}:${generateKey()}\nHIAB_HASH_KEY=${generateKey()}\n` +
    `HIAB_SIGNING_KEY_ACTIVE=${keyId}\nHIAB_SIGNING_KEYS=${keyId}:${signingKey}\n`,
);
