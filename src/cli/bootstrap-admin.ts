import { parse } from '../common/utils/http.js';
import { createDatabase } from '../config/database.js';
import { loadEnv } from '../config/env.js';
import {
  accountIdentity,
  bootstrapAdmin,
} from '../modules/auth/auth.service.js';

try {
  const env = loadEnv();
  const database = createDatabase(env.databaseUrl);
  try {
    if (!database.client) throw new Error('Database is unavailable');
    const input = parse(accountIdentity, {
      email: process.env.BOOTSTRAP_ADMIN_EMAIL,
      displayName: process.env.BOOTSTRAP_ADMIN_NAME,
      password: process.env.BOOTSTRAP_ADMIN_PASSWORD,
    });
    await bootstrapAdmin(database.client, input);
    console.info('Initial administrator created.');
  } finally {
    await database.disconnect();
  }
} catch {
  console.error(
    'Bootstrap failed. Check the database, initialization status, and administrator inputs.',
  );
  process.exitCode = 1;
}
