import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import postgres from 'postgres';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ensureCanonicalGames } from './matches.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export async function runMigrations(databaseUrl?: string): Promise<void> {
  const url = databaseUrl || process.env.DATABASE_URL;
  if (!url) {
    throw new Error('DATABASE_URL must be set to run migrations');
  }

  const sql = postgres(url, { max: 1 });
  const db = drizzle(sql);

  // In source (src/db) or dist (dist/db), resolve to packages/shared/drizzle
  const migrationsFolder = path.resolve(__dirname, '../../drizzle');
  console.log(`Applying migrations from ${migrationsFolder}...`);
  await migrate(db, { migrationsFolder });
  console.log('Migrations applied successfully.');

  // Seed / ensure canonical games immediately after migrations
  console.log('Ensuring canonical game records exist in database...');
  await ensureCanonicalGames(sql);
  console.log('Canonical games verified successfully.');

  await sql.end();
}

// Allow direct CLI execution: node/tsx migrate.ts
const isCliEntry =
  process.argv[1] &&
  (process.argv[1].endsWith('migrate.ts') ||
    process.argv[1].endsWith('migrate.js') ||
    path.resolve(process.argv[1]) === __filename);

if (isCliEntry) {
  runMigrations().catch((err) => {
    console.error('Migration execution failed:', err);
    process.exit(1);
  });
}
