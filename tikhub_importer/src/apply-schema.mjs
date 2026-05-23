import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Client } = pg;
const __dirname = dirname(fileURLToPath(import.meta.url));
const databaseUrl = process.env.DATABASE_URL || 'postgres://leadshunter:leadshunter@localhost:55432/leadshunter';
const schemaPath = join(__dirname, '..', 'schema.sql');

const client = new Client({ connectionString: databaseUrl });
await client.connect();
try {
  const sql = await readFile(schemaPath, 'utf8');
  await client.query(sql);
  console.log(`Applied schema from ${schemaPath}`);
} finally {
  await client.end();
}
