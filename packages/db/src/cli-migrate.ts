import { createDb } from './client.ts';
import { migrate } from './migrate.ts';

const url = process.env['DATABASE_URL'];
if (!url) {
  console.error('DATABASE_URL is not set (see .env.example)');
  process.exit(1);
}

const database = createDb(url);
try {
  const ran = await migrate(database.pool);
  console.log(ran.length > 0 ? `Applied: ${ran.join(', ')}` : 'Already up to date');
} finally {
  await database.close();
}
