import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createPool } from '../src/connection.mjs';
const pool = createPool(process.env.DATABASE_ADMIN_URL);
const client = await pool.connect();
try {
  await client.query('BEGIN');
  await client.query("SELECT pg_advisory_xact_lock(672491)");
  await client.query('CREATE SCHEMA IF NOT EXISTS private');
  await client.query('REVOKE ALL ON SCHEMA private FROM PUBLIC');
  await client.query('CREATE TABLE IF NOT EXISTS private.schema_migrations (name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())');
  const dir = new URL('../sql/', import.meta.url);
  for (const name of readdirSync(dir).filter(n => n.endsWith('.sql')).sort()) {
    const sql = readFileSync(new URL(name, dir), 'utf8');
    const checksum = createHash('sha256').update(sql).digest('hex');
    const prior = await client.query('SELECT checksum FROM private.schema_migrations WHERE name=$1', [name]);
    if (prior.rows.length) {
      if (prior.rows[0].checksum !== checksum) throw new Error('An applied migration changed; create a new migration.');
      continue;
    }
    await client.query(sql);
    await client.query('INSERT INTO private.schema_migrations(name,checksum) VALUES($1,$2)',[name,checksum]);
    console.log('Applied', name);
  }
  await client.query('COMMIT');
} catch {
  await client.query('ROLLBACK');
  console.error('Migration failed. Check database permissions, migration history and existing data constraints.');
  process.exitCode = 1;
} finally { client.release(); await pool.end(); }
