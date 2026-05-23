import { readFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import pool from './pool.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCHEMA_PATH = resolve(__dirname, '../../shared/schema.sql');

export async function applySchema() {
  const sql = await readFile(SCHEMA_PATH, 'utf8');
  await pool.query(sql);
  console.log('[schema] applied successfully');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  applySchema().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
}
