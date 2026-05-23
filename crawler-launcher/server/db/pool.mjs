import pg from 'pg';

const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL || 'postgres://leadshunter:leadshunter@localhost:55432/leadshunter',
  max: 10,
  idleTimeoutMillis: 30_000,
});

pool.on('error', (err) => {
  console.error('[db] unexpected pool error', err.message);
});

export async function query(sql, params) {
  const { rows } = await pool.query(sql, params);
  return rows;
}

export async function one(sql, params) {
  const rows = await query(sql, params);
  if (rows.length !== 1) throw new Error(`expected 1 row, got ${rows.length}`);
  return rows[0];
}

export async function oneOrNull(sql, params) {
  const rows = await query(sql, params);
  return rows[0] || null;
}

export function getClient() {
  return pool.connect();
}

export default pool;
